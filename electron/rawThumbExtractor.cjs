'use strict';

/**
 * Main-process embedded JPEG thumbnail & EXIF extractor for RAW camera files.
 *
 * Reads ONLY targeted byte ranges (header/IFDs and the chosen embedded JPEG slice)
 * via fs.promises.open + fileHandle.read(), NEVER loading full 25-60MB RAW files
 * into memory. Also enforces a bounded concurrency semaphore so importing thousands
 * of RAWs cannot trigger OOM crashes.
 */

const fs = require('node:fs');

const DEFAULT_MAX_CONCURRENCY = 4;
const HEADER_READ_BYTES = 512 * 1024; // 512 KB covers TIFF IFDs, SubIFDs, MakerNote preview pointers
const FALLBACK_SCAN_CHUNK_BYTES = 256 * 1024;
const FALLBACK_SCAN_MAX_BYTES = 12 * 1024 * 1024; // Cap header scan at 12 MB
const MIN_THUMB_JPEG_BYTES = 8 * 1024;
const MAX_THUMB_JPEG_BYTES = 8 * 1024 * 1024;

function createSemaphore(limit = DEFAULT_MAX_CONCURRENCY) {
  const safeLimit = Math.max(1, Math.min(8, Math.floor(limit) || DEFAULT_MAX_CONCURRENCY));
  let active = 0;
  const queue = [];

  const next = () => {
    while (active < safeLimit && queue.length > 0) {
      const item = queue.shift();
      active += 1;
      Promise.resolve()
        .then(item.fn)
        .then(
          (val) => {
            active -= 1;
            item.resolve(val);
            next();
          },
          (err) => {
            active -= 1;
            item.reject(err);
            next();
          }
        );
    }
  };

  return {
    run(fn) {
      return new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
      });
    },
    getStats() {
      return { active, queued: queue.length, limit: safeLimit };
    },
  };
}

const rawThumbSemaphore = createSemaphore(DEFAULT_MAX_CONCURRENCY);

function orientationToDegrees(orientation) {
  switch (orientation) {
    case 3:
      return 180;
    case 6:
      return 90;
    case 8:
      return 270;
    default:
      return 0;
  }
}

function parseJpegDimensions(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  const len = buf.length;
  while (offset + 4 < len) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > len) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= len) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      if (width > 0 && height > 0) {
        return { width, height };
      }
      return null;
    }
    offset += 2 + segLen;
  }
  return null;
}

function readU16(buf, offset, le) {
  if (offset < 0 || offset + 2 > buf.length) return 0;
  return le ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readU32(buf, offset, le) {
  if (offset < 0 || offset + 4 > buf.length) return 0;
  return le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readAscii(buf, offset, count) {
  if (count <= 0 || offset < 0 || offset >= buf.length) return '';
  const end = Math.min(buf.length, offset + count);
  let out = '';
  for (let i = offset; i < end; i++) {
    const c = buf[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

function readRational(buf, offset, le) {
  if (offset < 0 || offset + 8 > buf.length) return null;
  const num = readU32(buf, offset, le);
  const den = readU32(buf, offset + 4, le);
  if (!den) return null;
  return num / den;
}

function getValueOffset(buf, entryOffset, count, typeSize, le) {
  const byteLen = count * typeSize;
  if (byteLen <= 4) return entryOffset + 8;
  return readU32(buf, entryOffset + 8, le);
}

const TIFF_TYPE_SIZE = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  7: 1, // UNDEFINED
  9: 4, // SLONG
  10: 8, // SRATIONAL
};

/**
 * Parse TIFF-based RAW headers (NEF, DNG, ARW, CR2, ORF, PEF, SRW, RW2-like)
 * using targeted IFD reads without reading the entire RAW file.
 */
async function parseTiffRawInfo(fh, fileSize) {
  const initialLen = Math.min(fileSize, HEADER_READ_BYTES);
  const headerBuf = Buffer.allocUnsafe(initialLen);
  const { bytesRead } = await fh.read(headerBuf, 0, initialLen, 0);
  const h = headerBuf.subarray(0, bytesRead);
  if (h.length < 16) return null;

  const byteOrder = h.toString('ascii', 0, 2);
  let le;
  if (byteOrder === 'II') le = true;
  else if (byteOrder === 'MM') le = false;
  else return null;

  const magic = readU16(h, 2, le);
  // 42 = standard TIFF (NEF, DNG, ARW, CR2, PEF, SRW); 0x4F52 / 0x5352 = Olympus ORF; 0x0055 = Panasonic RW2
  const isTiff = magic === 42 || magic === 0x4f52 || magic === 0x5352 || magic === 0x0055;
  if (!isTiff) return null;

  const firstIfd = readU32(h, 4, le);
  if (!firstIfd || firstIfd >= fileSize) return null;

  const candidates = []; // { offset, length, priority }
  const exif = {};
  let orientation = 1;
  let fullWidth = 0;
  let fullHeight = 0;
  const visited = new Set();

  async function readSlice(pos, len) {
    if (pos < 0 || len <= 0 || pos >= fileSize) return null;
    const clampedLen = Math.min(len, fileSize - pos);
    if (pos + clampedLen <= h.length) {
      return { buf: h, base: 0, start: pos, len: clampedLen };
    }
    const tmp = Buffer.allocUnsafe(clampedLen);
    const r = await fh.read(tmp, 0, clampedLen, pos);
    return { buf: tmp.subarray(0, r.bytesRead), base: pos, start: 0, len: r.bytesRead };
  }

  async function readTagBytes(valOffset, byteCount, baseOffset = 0) {
    const absPos = valOffset + baseOffset;
    if (absPos < 0 || byteCount <= 0 || absPos >= fileSize) return null;
    const clamped = Math.min(byteCount, fileSize - absPos);
    if (absPos + clamped <= h.length) {
      return { buf: h, offset: absPos, length: clamped };
    }
    if (clamped > 64 * 1024) return null;
    const tmp = Buffer.allocUnsafe(clamped);
    const r = await fh.read(tmp, 0, clamped, absPos);
    return { buf: tmp.subarray(0, r.bytesRead), offset: 0, length: r.bytesRead };
  }

  async function scanIfd(ifdOffset, baseOffset = 0, depth = 0, isSubIfd = false) {
    const absIfd = ifdOffset + baseOffset;
    if (depth > 4 || absIfd < 8 || absIfd + 2 >= fileSize) return;
    if (visited.has(absIfd)) return;
    visited.add(absIfd);

    const countSlice = await readSlice(absIfd, 2);
    if (!countSlice || countSlice.len < 2) return;
    const entryCount = readU16(countSlice.buf, countSlice.start, le);
    if (entryCount === 0 || entryCount > 256) return;

    const tableLen = entryCount * 12 + 4;
    const tableSlice = await readSlice(absIfd + 2, tableLen);
    if (!tableSlice || tableSlice.len < entryCount * 12) return;

    const tb = tableSlice.buf;
    const ts = tableSlice.start;

    let jpegOffset = 0;
    let jpegLength = 0;
    let stripOffset = 0;
    let stripByteCount = 0;
    let compression = 0;
    let newSubfileType = -1;
    let subIfdPtrs = [];
    let exifIfdPtr = 0;
    let makerNotePtr = 0;
    let makerNoteLen = 0;
    let ifdW = 0;
    let ifdH = 0;

    for (let i = 0; i < entryCount; i++) {
      const eOff = ts + i * 12;
      const tag = readU16(tb, eOff, le);
      const type = readU16(tb, eOff + 2, le);
      const count = readU32(tb, eOff + 4, le);
      const typeSize = TIFF_TYPE_SIZE[type] || 1;
      const totalBytes = count * typeSize;

      const inlineVal = () => readU32(tb, eOff + 8, le);
      const inlineShort = () => readU16(tb, eOff + 8, le);

      if (tag === 0x00fe) {
        newSubfileType = inlineVal();
      } else if (tag === 0x0100) {
        ifdW = type === 3 ? inlineShort() : inlineVal();
      } else if (tag === 0x0101) {
        ifdH = type === 3 ? inlineShort() : inlineVal();
      } else if (tag === 0x0103) {
        compression = inlineShort();
      } else if (tag === 0x0112) {
        const o = inlineShort();
        if (o >= 1 && o <= 8 && orientation === 1) orientation = o;
      } else if (tag === 0x010f && totalBytes > 0 && totalBytes < 128) {
        const valOff = getValueOffset(tb, eOff, count, typeSize, le);
        const abs = totalBytes <= 4 ? tableSlice.base + valOff : baseOffset + valOff;
        const data = await readTagBytes(abs, totalBytes, 0);
        if (data) exif.make = readAscii(data.buf, data.offset, data.length);
      } else if (tag === 0x0110 && totalBytes > 0 && totalBytes < 128) {
        const valOff = getValueOffset(tb, eOff, count, typeSize, le);
        const abs = totalBytes <= 4 ? tableSlice.base + valOff : baseOffset + valOff;
        const data = await readTagBytes(abs, totalBytes, 0);
        if (data) exif.camera = readAscii(data.buf, data.offset, data.length);
      } else if (tag === 0x0111) {
        if (count === 1) stripOffset = inlineVal();
        else {
          const valOff = inlineVal();
          const data = await readTagBytes(valOff, 4, baseOffset);
          if (data && data.length >= 4) stripOffset = readU32(data.buf, data.offset, le);
        }
      } else if (tag === 0x0117) {
        if (count === 1) stripByteCount = inlineVal();
        else {
          const valOff = inlineVal();
          const data = await readTagBytes(valOff, 4, baseOffset);
          if (data && data.length >= 4) stripByteCount = readU32(data.buf, data.offset, le);
        }
      } else if (tag === 0x0201) {
        jpegOffset = inlineVal();
      } else if (tag === 0x0202) {
        jpegLength = inlineVal();
      } else if (tag === 0x014a) {
        // SubIFDs
        if (count === 1) {
          subIfdPtrs.push(inlineVal());
        } else if (count > 1 && count <= 16) {
          const data = await readTagBytes(inlineVal(), count * 4, baseOffset);
          if (data) {
            for (let k = 0; k < count && (k + 1) * 4 <= data.length; k++) {
              subIfdPtrs.push(readU32(data.buf, data.offset + k * 4, le));
            }
          }
        }
      } else if (tag === 0x8769) {
        exifIfdPtr = inlineVal();
      } else if (tag === 0x927c && depth < 3) {
        makerNotePtr = inlineVal();
        makerNoteLen = count;
      } else if (tag === 0x829a && type === 5) {
        const data = await readTagBytes(inlineVal(), 8, baseOffset);
        if (data) {
          const val = readRational(data.buf, data.offset, le);
          if (val && val > 0) {
            exif.shutter = val >= 1 ? `${Math.round(val * 10) / 10}s` : `1/${Math.round(1 / val)}`;
          }
        }
      } else if (tag === 0x829d && type === 5) {
        const data = await readTagBytes(inlineVal(), 8, baseOffset);
        if (data) {
          const val = readRational(data.buf, data.offset, le);
          if (val && val > 0) exif.aperture = `f/${Math.round(val * 10) / 10}`;
        }
      } else if (tag === 0x8827) {
        const isoVal = type === 3 ? inlineShort() : inlineVal();
        if (isoVal > 0 && isoVal < 500000) exif.iso = isoVal;
      } else if (tag === 0x920a && type === 5) {
        const data = await readTagBytes(inlineVal(), 8, baseOffset);
        if (data) {
          const val = readRational(data.buf, data.offset, le);
          if (val && val > 0) exif.focalLength = `${Math.round(val)}mm`;
        }
      } else if (tag === 0x9003 && totalBytes > 0 && totalBytes < 64) {
        const data = await readTagBytes(inlineVal(), totalBytes, baseOffset);
        if (data) exif.dateTaken = readAscii(data.buf, data.offset, data.length);
      } else if (tag === 0xa434 && totalBytes > 0 && totalBytes < 128) {
        const data = await readTagBytes(inlineVal(), totalBytes, baseOffset);
        if (data) exif.lens = readAscii(data.buf, data.offset, data.length);
      }
    }

    // Track sensor/full image dimensions when plausible
    if (ifdW > fullWidth && ifdH > fullHeight && ifdW >= 1000 && ifdH >= 800 && !isSubIfd) {
      fullWidth = ifdW;
      fullHeight = ifdH;
    }

    // Prefer medium/full embedded JPEG previews (skip tiny 160x120 thumbs if better exists)
    if (jpegOffset > 0 && jpegLength >= MIN_THUMB_JPEG_BYTES && jpegLength <= MAX_THUMB_JPEG_BYTES) {
      const absOff = jpegOffset + baseOffset;
      if (absOff + jpegLength <= fileSize) {
        // Prioritize balanced preview sizes (~100KB - 2.5MB) so grid thumbnails are fast & crisp
        const priority = jpegLength >= 40 * 1024 && jpegLength <= 2.5 * 1024 * 1024 ? 3 : 2;
        candidates.push({ offset: absOff, length: jpegLength, priority });
      }
    }

    // Some NEF/DNG/CR2 store embedded JPEG in a strip (compression === 6 or 7)
    if (
      (compression === 6 || compression === 7) &&
      stripOffset > 0 &&
      stripByteCount >= MIN_THUMB_JPEG_BYTES &&
      stripByteCount <= MAX_THUMB_JPEG_BYTES
    ) {
      const absOff = stripOffset + baseOffset;
      if (absOff + stripByteCount <= fileSize) {
        const priority = newSubfileType === 1 ? 3 : 2;
        candidates.push({ offset: absOff, length: stripByteCount, priority });
      }
    }

    // Nikon MakerNote embedded preview IFD (Tag 0x0011)
    if (makerNotePtr > 0 && makerNoteLen > 24 && makerNotePtr + baseOffset < fileSize) {
      const mnAbs = makerNotePtr + baseOffset;
      const mnHead = await readSlice(mnAbs, 18);
      if (mnHead && mnHead.len >= 18) {
        const sig = mnHead.buf.toString('ascii', mnHead.start, mnHead.start + 6);
        if (sig === 'Nikon\0') {
          const innerBase = mnAbs + 10;
          const innerBo = mnHead.buf.toString('ascii', mnHead.start + 10, mnHead.start + 12);
          if (innerBo === 'II' || innerBo === 'MM') {
            const innerLe = innerBo === 'II';
            const innerIfdOff = readU32(mnHead.buf, mnHead.start + 14, innerLe);
            if (innerIfdOff > 0 && innerBase + innerIfdOff < fileSize) {
              const innerSlice = await readSlice(innerBase + innerIfdOff, 2);
              if (innerSlice && innerSlice.len >= 2) {
                const innerCount = readU16(innerSlice.buf, innerSlice.start, innerLe);
                if (innerCount > 0 && innerCount <= 160) {
                  const innerTable = await readSlice(innerBase + innerIfdOff + 2, innerCount * 12);
                  if (innerTable && innerTable.len >= innerCount * 12) {
                    for (let j = 0; j < innerCount; j++) {
                      const eo = innerTable.start + j * 12;
                      const t = readU16(innerTable.buf, eo, innerLe);
                      if (t === 0x0011) {
                        const previewIfdOff = readU32(innerTable.buf, eo + 8, innerLe);
                        if (previewIfdOff > 0) {
                          await scanIfd(previewIfdOff, innerBase, depth + 1, true);
                        }
                        break;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    for (const subPtr of subIfdPtrs) {
      if (subPtr > 0) await scanIfd(subPtr, baseOffset, depth + 1, true);
    }
    if (exifIfdPtr > 0) {
      await scanIfd(exifIfdPtr, baseOffset, depth + 1, true);
    }

    // Next IFD pointer
    if (tableSlice.len >= entryCount * 12 + 4 && depth === 0) {
      const nextIfd = readU32(tb, ts + entryCount * 12, le);
      if (nextIfd > 0 && nextIfd < fileSize) {
        await scanIfd(nextIfd, baseOffset, depth + 1, false);
      }
    }
  }

  await scanIfd(firstIfd, 0, 0, false);

  // Pick the best verified JPEG candidate by checking SOI (FF D8 FF)
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.length - a.length;
  });

  // Deduplicate identical offset/length
  const seenRanges = new Set();
  for (const cand of candidates) {
    const key = `${cand.offset}:${cand.length}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);

    const probe = Buffer.allocUnsafe(3);
    const pr = await fh.read(probe, 0, 3, cand.offset);
    if (pr.bytesRead < 3 || probe[0] !== 0xff || probe[1] !== 0xd8 || probe[2] !== 0xff) {
      continue;
    }
    const jpegBuf = Buffer.allocUnsafe(cand.length);
    const jr = await fh.read(jpegBuf, 0, cand.length, cand.offset);
    if (jr.bytesRead < MIN_THUMB_JPEG_BYTES) continue;
    const validBuf = jpegBuf.subarray(0, jr.bytesRead);
    const dims = parseJpegDimensions(validBuf);
    // Reject tiny micro-thumbnails if we haven't checked other candidates yet
    if (dims && dims.width < 320 && dims.height < 320 && candidates.length > 1) {
      continue;
    }
    return {
      jpegBuffer: validBuf,
      width: dims ? dims.width : fullWidth || 0,
      height: dims ? dims.height : fullHeight || 0,
      orientation,
      orientationDegrees: orientationToDegrees(orientation),
      exif,
      source: 'tiff-ifd',
    };
  }

  return {
    jpegBuffer: null,
    width: fullWidth,
    height: fullHeight,
    orientation,
    orientationDegrees: orientationToDegrees(orientation),
    exif,
    source: 'none',
  };
}

/**
 * Bounded streaming fallback scan for formats whose preview JPEG offset wasn't found via IFDs
 * (e.g. Fujifilm RAF, Canon CR3, some Panasonic RW2). Scans at most 12 MB in 256 KB chunks.
 */
async function scanEmbeddedJpegFallback(fh, fileSize) {
  const maxBytes = Math.min(fileSize, FALLBACK_SCAN_MAX_BYTES);
  let pos = 0;
  let best = null;
  let prevTail = Buffer.alloc(0);

  while (pos < maxBytes) {
    const readLen = Math.min(FALLBACK_SCAN_CHUNK_BYTES, maxBytes - pos);
    const chunk = Buffer.allocUnsafe(readLen);
    const { bytesRead } = await fh.read(chunk, 0, readLen, pos);
    if (bytesRead <= 0) break;

    const searchBuf = prevTail.length > 0 ? Buffer.concat([prevTail, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead);
    const baseOffset = pos - prevTail.length;

    let idx = 0;
    while (idx + 4 < searchBuf.length) {
      const soi = searchBuf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), idx);
      if (soi === -1) break;
      const nextByte = searchBuf[soi + 3];
      // Valid JPEG start markers: APP0(E0), APP1(E1), APP2(E2), DQT(DB), DHT(C4), SOF0(C0)
      if (
        nextByte === 0xe0 ||
        nextByte === 0xe1 ||
        nextByte === 0xe2 ||
        nextByte === 0xdb ||
        nextByte === 0xc4 ||
        nextByte === 0xc0
      ) {
        const absStart = baseOffset + soi;
        const maxProbe = Math.min(MAX_THUMB_JPEG_BYTES, fileSize - absStart);
        // Find EOI within the already-read window first or stream forward up to 3MB
        const sliceLen = Math.min(maxProbe, 3 * 1024 * 1024);
        const probeBuf = Buffer.allocUnsafe(sliceLen);
        const pr = await fh.read(probeBuf, 0, sliceLen, absStart);
        const pBuf = probeBuf.subarray(0, pr.bytesRead);
        const eoi = pBuf.indexOf(Buffer.from([0xff, 0xd9]), 64);
        if (eoi !== -1) {
          const jpegLen = eoi + 2;
          if (jpegLen >= MIN_THUMB_JPEG_BYTES) {
            const candidate = pBuf.subarray(0, jpegLen);
            const dims = parseJpegDimensions(candidate);
            if (dims && dims.width >= 320 && dims.height >= 240) {
              if (!best || jpegLen > best.jpegBuffer.length) {
                best = {
                  jpegBuffer: Buffer.from(candidate),
                  width: dims.width,
                  height: dims.height,
                  orientation: 1,
                  orientationDegrees: 0,
                  exif: {},
                  source: 'bounded-scan',
                };
                // Good enough preview found (<= 1.5MB, crisp >= 640px) — stop scanning immediately
                if (dims.width >= 640 || dims.height >= 640) {
                  return best;
                }
              }
            }
          }
          idx = soi + jpegLen;
          continue;
        }
      }
      idx = soi + 3;
    }

    prevTail = searchBuf.length > 16 ? Buffer.from(searchBuf.subarray(searchBuf.length - 16)) : Buffer.from(searchBuf);
    pos += bytesRead;
  }

  return best;
}

/**
 * Extract an embedded JPEG thumbnail from a RAW file path on disk without loading
 * the full RAW file into memory. Guarded by a strict concurrency semaphore.
 */
async function extractRawThumbnailFromDisk(filePath, options = {}) {
  const skipSemaphore = options.skipSemaphore === true;
  const exec = async () => {
    let fh;
    try {
      fh = await fs.promises.open(filePath, 'r');
      const stat = await fh.stat();
      if (!stat.isFile() || stat.size < 64) {
        return { ok: false, error: 'File is empty or not a regular file' };
      }

      const tiffRes = await parseTiffRawInfo(fh, stat.size);
      if (tiffRes && tiffRes.jpegBuffer) {
        return {
          ok: true,
          jpegBuffer: tiffRes.jpegBuffer,
          width: tiffRes.width,
          height: tiffRes.height,
          orientation: tiffRes.orientation,
          orientationDegrees: tiffRes.orientationDegrees,
          exif: tiffRes.exif,
          fileSize: stat.size,
          source: tiffRes.source,
        };
      }

      const fallback = await scanEmbeddedJpegFallback(fh, stat.size);
      if (fallback && fallback.jpegBuffer) {
        return {
          ok: true,
          jpegBuffer: fallback.jpegBuffer,
          width: fallback.width || (tiffRes ? tiffRes.width : 0),
          height: fallback.height || (tiffRes ? tiffRes.height : 0),
          orientation: (tiffRes && tiffRes.orientation) || 1,
          orientationDegrees: (tiffRes && tiffRes.orientationDegrees) || 0,
          exif: (tiffRes && tiffRes.exif) || {},
          fileSize: stat.size,
          source: fallback.source,
        };
      }

      return {
        ok: false,
        error: 'No embedded JPEG preview found in RAW file',
        fileSize: stat.size,
        exif: (tiffRes && tiffRes.exif) || {},
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : String(err),
      };
    } finally {
      if (fh) {
        await fh.close().catch(() => {});
      }
    }
  };

  if (skipSemaphore) return exec();
  return rawThumbSemaphore.run(exec);
}

module.exports = {
  DEFAULT_MAX_CONCURRENCY,
  createSemaphore,
  extractRawThumbnailFromDisk,
  parseJpegDimensions,
  orientationToDegrees,
  getRawThumbQueueStats: () => rawThumbSemaphore.getStats(),
};
