'use strict';

/**
 * Main-process embedded JPEG thumbnail & EXIF extractor for multi-brand RAW camera files
 * (.NEF, .CR2, .CR3, .ARW, .DNG, .RAF, .ORF, .RW2, .PEF, .SRW).
 *
 * Reads ONLY targeted byte ranges (headers/IFDs/MP4 boxes and the chosen embedded JPEG slice)
 * via fs.promises.open + fileHandle.read(), NEVER loading full 30-60MB RAW files into RAM.
 * Explicitly validates JPEG SOF markers and rejects non-displayable Lossless JPEG (SOF3 0xFF 0xC3)
 * sensor streams used in Canon .CR2 IFD3.
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MAX_CONCURRENCY = 4;
const HEADER_READ_BYTES = 512 * 1024; // 512 KB covers TIFF IFDs, SubIFDs, MakerNote preview pointers
const FALLBACK_SCAN_CHUNK_BYTES = 256 * 1024;
const FALLBACK_SCAN_MAX_BYTES = 16 * 1024 * 1024; // Scan at least 12-16 MB in bounded chunks
const FALLBACK_FULLRES_SCAN_MAX_BYTES = 64 * 1024 * 1024; // Generous scan limit when locating full-sensor embedded JPEG
const MIN_THUMB_JPEG_BYTES = 4 * 1024;
const MAX_THUMB_JPEG_BYTES = 20 * 1024 * 1024; // Allow multi-MB embedded JPEGs (30-61MP bodies)
const MAX_FULLRES_JPEG_BYTES = 40 * 1024 * 1024; // Allow very large full-sensor embedded JPEGs in full-res mode
const CANON_CR3_META_UUID = '85c0b687820f11e08111f4ce462b6a48';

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
const rawFullResSemaphore = createSemaphore(2);

function orientationToDegrees(orientation) {
  switch (orientation) {
    case 3:
    case 4:
      return 180;
    case 6:
    case 5:
      return 90;
    case 8:
    case 7:
      return 270;
    default:
      return 0;
  }
}

/**
 * Inspects a JPEG stream header and checks its Start Of Frame (SOF) marker.
 * Chromium can only display baseline (SOF0 0xC0) and progressive (SOF2 0xC2) JPEGs.
 * Explicitly flags SOF3 (0xC3, Canon .CR2 lossless raw sensor data) as NOT displayable.
 */
function inspectJpegStream(buf) {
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
    while (offset < len && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= len) break;
    const marker = buf[offset];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 1;
      continue;
    }
    if (marker === 0xda) break; // Reached Start Of Scan before finding SOF
    if (offset + 2 >= len) break;
    const segLen = buf.readUInt16BE(offset + 1);
    if (segLen < 2 || offset + 1 + segLen > len) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 8 <= len) {
      const height = buf.readUInt16BE(offset + 4);
      const width = buf.readUInt16BE(offset + 6);
      const isDisplayable = marker === 0xc0 || marker === 0xc2; // SOF0 or SOF2 only (reject SOF3!)
      return {
        width: width > 0 ? width : 0,
        height: height > 0 ? height : 0,
        sofMarker: marker,
        isDisplayable,
      };
    }
    offset += 1 + segLen;
  }
  return null;
}

/**
 * Returns { width, height } ONLY for displayable baseline/progressive JPEGs (SOF0 / SOF2).
 * Rejects Lossless JPEG (SOF3) sensor streams.
 */
function parseJpegDimensions(buf) {
  const info = inspectJpegStream(buf);
  if (!info || !info.isDisplayable || info.width <= 0 || info.height <= 0) {
    return null;
  }
  return { width: info.width, height: info.height };
}

function readU16(buf, offset, le) {
  if (offset < 0 || offset + 2 > buf.length) return 0;
  return le ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readU32(buf, offset, le) {
  if (offset < 0 || offset + 4 > buf.length) return 0;
  return le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readU64BE(buf, offset) {
  if (offset < 0 || offset + 8 > buf.length) return 0;
  const hi = buf.readUInt32BE(offset);
  const lo = buf.readUInt32BE(offset + 4);
  return hi * 0x100000000 + lo;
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
 * Parse APP1 Exif orientation & basic camera fields inside a standalone JPEG buffer.
 */
function parseJpegApp1Exif(jpegBuf) {
  if (!jpegBuf || jpegBuf.length < 16 || jpegBuf[0] !== 0xff || jpegBuf[1] !== 0xd8) {
    return { orientation: 1, exif: {} };
  }
  let pos = 2;
  const len = jpegBuf.length;
  while (pos + 4 < len) {
    if (jpegBuf[pos] !== 0xff) break;
    while (pos < len && jpegBuf[pos] === 0xff) pos += 1;
    if (pos >= len) break;
    const marker = jpegBuf[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (pos + 1 >= len) break;
    const segLen = jpegBuf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > len) break;
    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      jpegBuf.toString('ascii', pos + 2, pos + 8) === 'Exif\0\0'
    ) {
      return parseTiffBufferExifOnly(jpegBuf.subarray(pos + 8, pos + segLen));
    }
    pos += segLen;
  }
  return { orientation: 1, exif: {} };
}

/**
 * Builds a minimal valid 36-byte APP1 Exif segment carrying little-endian TIFF IFD0
 * with a single Orientation tag (0x0112) set to `orientation` (1..8).
 */
function buildMinimalApp1ExifSegment(orientation) {
  const seg = Buffer.alloc(36);
  // APP1 marker (0xFF 0xE1)
  seg[0] = 0xff;
  seg[1] = 0xe1;
  // Segment length = 34 bytes (excludes 2-byte marker)
  seg.writeUInt16BE(34, 2);
  // "Exif\0\0"
  seg.write('Exif\0\0', 4, 6, 'ascii');
  // TIFF Header (little-endian "II", magic 42, IFD0 offset 8)
  seg.write('II', 10, 2, 'ascii');
  seg.writeUInt16LE(42, 12);
  seg.writeUInt32LE(8, 14);
  // IFD0: 1 entry
  seg.writeUInt16LE(1, 18);
  // Entry: Tag 0x0112 (Orientation), Type SHORT (3), Count 1, Value
  seg.writeUInt16LE(0x0112, 20);
  seg.writeUInt16LE(3, 22);
  seg.writeUInt32LE(1, 24);
  seg.writeUInt16LE(orientation, 28);
  seg.writeUInt16LE(0, 30);
  // Next IFD offset = 0
  seg.writeUInt32LE(0, 32);
  return seg;
}

/**
 * Losslessly patches a standalone JPEG buffer so its APP1 Exif IFD0 Orientation tag
 * (0x0112) matches `targetOrientation` (2..8) in <0.5ms with zero pixel re-encoding.
 * - If an APP1 Exif segment already contains tag 0x0112, overwrites its 2-byte value in place.
 * - Otherwise splices a minimal valid 36-byte APP1 Exif header right after the FF D8 SOI marker.
 */
function patchJpegExifOrientation(jpegBuf, targetOrientation) {
  const orient = Number(targetOrientation) || 1;
  if (
    !jpegBuf ||
    jpegBuf.length < 4 ||
    jpegBuf[0] !== 0xff ||
    jpegBuf[1] !== 0xd8 ||
    orient < 2 ||
    orient > 8
  ) {
    return { buffer: jpegBuf, patched: false, mode: 'none' };
  }

  let pos = 2;
  const len = jpegBuf.length;
  while (pos + 4 < len) {
    if (jpegBuf[pos] !== 0xff) break;
    while (pos < len && jpegBuf[pos] === 0xff) pos += 1;
    if (pos >= len) break;
    const marker = jpegBuf[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (pos + 1 >= len) break;
    const segLen = jpegBuf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > len) break;

    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      jpegBuf.toString('ascii', pos + 2, pos + 8) === 'Exif\0\0'
    ) {
      const tiffStart = pos + 8;
      const tiffEnd = pos + segLen;
      const tiffLen = tiffEnd - tiffStart;
      if (tiffLen >= 16) {
        const bo = jpegBuf.toString('ascii', tiffStart, tiffStart + 2);
        const le = bo === 'II' ? true : bo === 'MM' ? false : null;
        if (le !== null) {
          const firstIfd = readU32(jpegBuf, tiffStart + 4, le);
          if (firstIfd >= 8 && tiffStart + firstIfd + 2 <= tiffEnd) {
            const count = readU16(jpegBuf, tiffStart + firstIfd, le);
            if (count > 0 && count <= 256 && tiffStart + firstIfd + 2 + count * 12 <= tiffEnd) {
              for (let i = 0; i < count; i++) {
                const eOff = tiffStart + firstIfd + 2 + i * 12;
                const tag = readU16(jpegBuf, eOff, le);
                if (tag === 0x0112) {
                  const currentVal = readU16(jpegBuf, eOff + 8, le);
                  if (currentVal === orient) {
                    return { buffer: jpegBuf, patched: false, mode: 'already-matching' };
                  }
                  const out = Buffer.from(jpegBuf);
                  if (le) {
                    out.writeUInt16LE(orient, eOff + 8);
                  } else {
                    out.writeUInt16BE(orient, eOff + 8);
                  }
                  return { buffer: out, patched: true, mode: 'in-place' };
                }
              }
            }
          }
        }
      }
      // Existing APP1 Exif exists without tag 0x0112 — splice minimal APP1 before it
      break;
    }
    pos += segLen;
  }

  const app1 = buildMinimalApp1ExifSegment(orient);
  const patchedBuf = Buffer.concat([jpegBuf.subarray(0, 2), app1, jpegBuf.subarray(2)]);
  return { buffer: patchedBuf, patched: true, mode: 'spliced' };
}

function parseTiffBufferExifOnly(buf) {
  if (!buf || buf.length < 16) return { orientation: 1, exif: {} };
  const bo = buf.toString('ascii', 0, 2);
  let le;
  if (bo === 'II') le = true;
  else if (bo === 'MM') le = false;
  else return { orientation: 1, exif: {} };

  const firstIfd = readU32(buf, 4, le);
  if (firstIfd < 8 || firstIfd + 2 > buf.length) return { orientation: 1, exif: {} };

  let orientation = 1;
  const exif = {};
  const visited = new Set();

  function walk(ifdOff, depth) {
    if (depth > 3 || ifdOff < 8 || ifdOff + 2 > buf.length || visited.has(ifdOff)) return;
    visited.add(ifdOff);
    const count = readU16(buf, ifdOff, le);
    if (count === 0 || count > 256 || ifdOff + 2 + count * 12 > buf.length) return;
    for (let i = 0; i < count; i++) {
      const eOff = ifdOff + 2 + i * 12;
      const tag = readU16(buf, eOff, le);
      const type = readU16(buf, eOff + 2, le);
      const cnt = readU32(buf, eOff + 4, le);
      const typeSize = TIFF_TYPE_SIZE[type] || 1;
      const totalBytes = cnt * typeSize;
      const inlineU32 = readU32(buf, eOff + 8, le);
      const inlineU16 = readU16(buf, eOff + 8, le);

      if (tag === 0x0112 && inlineU16 >= 1 && inlineU16 <= 8 && orientation === 1) {
        orientation = inlineU16;
      } else if (tag === 0x010f && totalBytes > 0 && totalBytes < 128) {
        const off = totalBytes <= 4 ? eOff + 8 : inlineU32;
        exif.make = readAscii(buf, off, totalBytes);
      } else if (tag === 0x0110 && totalBytes > 0 && totalBytes < 128) {
        const off = totalBytes <= 4 ? eOff + 8 : inlineU32;
        exif.camera = readAscii(buf, off, totalBytes);
      } else if (tag === 0x8769 && inlineU32 >= 8) {
        walk(inlineU32, depth + 1);
      } else if (tag === 0x829a && type === 5) {
        const val = readRational(buf, inlineU32, le);
        if (val && val > 0) {
          exif.shutter = val >= 1 ? `${Math.round(val * 10) / 10}s` : `1/${Math.round(1 / val)}`;
        }
      } else if (tag === 0x829d && type === 5) {
        const val = readRational(buf, inlineU32, le);
        if (val && val > 0) exif.aperture = `f/${Math.round(val * 10) / 10}`;
      } else if (tag === 0x8827) {
        const isoVal = type === 3 ? inlineU16 : inlineU32;
        if (isoVal > 0 && isoVal < 500000) exif.iso = isoVal;
      } else if (tag === 0x920a && type === 5) {
        const val = readRational(buf, inlineU32, le);
        if (val && val > 0) exif.focalLength = `${Math.round(val)}mm`;
      } else if (tag === 0xa434 && totalBytes > 0 && totalBytes < 128) {
        exif.lens = readAscii(buf, totalBytes <= 4 ? eOff + 8 : inlineU32, totalBytes);
      }
    }
  }

  walk(firstIfd, 0);
  return { orientation, exif };
}

/**
 * Parse Fujifilm .RAF container directly using the standard big-endian header:
 * - Magic "FUJIFILMCCD-RAW" at offset 0x00
 * - JPEG preview offset (uint32 BE) at 0x54 (84)
 * - JPEG preview length (uint32 BE) at 0x58 (88)
 */
async function extractRafPreview(fh, fileSize, options = {}) {
  const maxJpegBytes = options.maxJpegBytes || MAX_THUMB_JPEG_BYTES;
  if (fileSize < 128) return null;
  const headerBuf = Buffer.allocUnsafe(Math.min(fileSize, 160));
  const { bytesRead } = await fh.read(headerBuf, 0, headerBuf.length, 0);
  if (bytesRead < 92) return null;
  const magic = headerBuf.toString('ascii', 0, 15);
  if (!magic.startsWith('FUJIFILMCCD-RAW')) return null;

  const jpegOffset = headerBuf.readUInt32BE(0x54);
  const jpegLength = headerBuf.readUInt32BE(0x58);
  if (
    jpegOffset < 92 ||
    jpegLength < MIN_THUMB_JPEG_BYTES ||
    jpegLength > maxJpegBytes ||
    jpegOffset + jpegLength > fileSize
  ) {
    return null;
  }

  const jpegBuf = Buffer.allocUnsafe(jpegLength);
  const r = await fh.read(jpegBuf, 0, jpegLength, jpegOffset);
  if (r.bytesRead < MIN_THUMB_JPEG_BYTES) return null;
  const slice = jpegBuf.subarray(0, r.bytesRead);
  const info = inspectJpegStream(slice);
  if (!info || !info.isDisplayable) return null;

  const app1 = parseJpegApp1Exif(slice.subarray(0, Math.min(slice.length, 131072)));
  return {
    jpegBuffer: slice,
    width: info.width,
    height: info.height,
    orientation: app1.orientation || 1,
    orientationDegrees: orientationToDegrees(app1.orientation || 1),
    exif: Object.assign({ make: 'FUJIFILM' }, app1.exif),
    source: 'raf-header',
  };
}

/**
 * Parse Canon .CR3 ISO Base Media File Format (MP4 box structure) using targeted box header reads.
 * Walks top-level boxes -> moov -> uuid (Canon metadata UUID) -> PRVW / THMB boxes (and CMT1/CMT2 EXIF).
 * Never reads the large mdat sensor payload.
 */
async function extractCr3Preview(fh, fileSize, options = {}) {
  const preferLargest = options.preferLargest === true;
  const maxJpegBytes = options.maxJpegBytes || MAX_THUMB_JPEG_BYTES;
  if (fileSize < 32) return null;
  const ftypProbe = Buffer.allocUnsafe(16);
  const fr = await fh.read(ftypProbe, 0, 16, 0);
  if (fr.bytesRead < 12) return null;
  const ftyp = ftypProbe.toString('ascii', 4, 8);
  const brand = ftypProbe.toString('ascii', 8, 12).toLowerCase();
  if (ftyp !== 'ftyp' || (brand !== 'crx ' && brand !== 'cr3 ')) return null;

  async function readBoxHeader(offset, endLimit) {
    if (offset + 8 > endLimit) return null;
    const hdr = Buffer.allocUnsafe(16);
    const readLen = Math.min(16, endLimit - offset);
    const r = await fh.read(hdr, 0, readLen, offset);
    if (r.bytesRead < 8) return null;
    const size32 = hdr.readUInt32BE(0);
    const type = hdr.toString('ascii', 4, 8);
    let size = size32;
    let headerLen = 8;
    if (size32 === 1) {
      if (r.bytesRead < 16) return null;
      size = readU64BE(hdr, 8);
      headerLen = 16;
    } else if (size32 === 0) {
      size = endLimit - offset;
    }
    if (size < headerLen || offset + size > endLimit) return null;
    return { offset, size, headerLen, type, payloadStart: offset + headerLen, payloadLen: size - headerLen, end: offset + size };
  }

  let orientation = 1;
  let exif = {};
  const previewCandidates = []; // { offset, length, priority }

  async function readPreviewBox(box, priorityBase) {
    if (box.payloadLen < MIN_THUMB_JPEG_BYTES || box.payloadLen > maxJpegBytes + 64) return;
    // Locate FF D8 FF within first 64 bytes of PRVW/THMB box payload (skips box version/dims header)
    const probeLen = Math.min(64, box.payloadLen);
    const probe = Buffer.allocUnsafe(probeLen);
    const pr = await fh.read(probe, 0, probeLen, box.payloadStart);
    const pSlice = probe.subarray(0, pr.bytesRead);
    const soiRel = pSlice.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
    if (soiRel === -1) return;
    const absOff = box.payloadStart + soiRel;
    const jpegLen = box.payloadLen - soiRel;
    if (jpegLen < MIN_THUMB_JPEG_BYTES || jpegLen > maxJpegBytes) return;
    previewCandidates.push({ offset: absOff, length: jpegLen, priority: priorityBase });
  }

  async function walkBoxes(start, end, depth) {
    if (depth > 4) return;
    let pos = start;
    let guard = 0;
    while (pos + 8 <= end && guard < 256) {
      guard += 1;
      const box = await readBoxHeader(pos, end);
      if (!box) break;

      if (box.type === 'moov') {
        await walkBoxes(box.payloadStart, box.end, depth + 1);
      } else if (box.type === 'uuid' && box.payloadLen > 16) {
        const uuidBuf = Buffer.allocUnsafe(16);
        const ur = await fh.read(uuidBuf, 0, 16, box.payloadStart);
        if (ur.bytesRead === 16) {
          const uuidHex = uuidBuf.toString('hex').toLowerCase();
          if (uuidHex === CANON_CR3_META_UUID) {
            await walkBoxes(box.payloadStart + 16, box.end, depth + 1);
          } else {
            // Some firmware stores PRVW directly inside an outer uuid container
            await walkBoxes(box.payloadStart + 16, box.end, depth + 1);
          }
        }
      } else if (box.type === 'PRVW') {
        await readPreviewBox(box, 3);
      } else if (box.type === 'THMB') {
        await readPreviewBox(box, 1);
      } else if ((box.type === 'CMT1' || box.type === 'CMT2') && box.payloadLen <= 256 * 1024) {
        const tiffBuf = Buffer.allocUnsafe(box.payloadLen);
        const tr = await fh.read(tiffBuf, 0, box.payloadLen, box.payloadStart);
        if (tr.bytesRead >= 16) {
          const parsed = parseTiffBufferExifOnly(tiffBuf.subarray(0, tr.bytesRead));
          if (parsed.orientation !== 1 && orientation === 1) {
            orientation = parsed.orientation;
          }
          exif = Object.assign({}, exif, parsed.exif);
        }
      }

      pos = box.end;
    }
  }

  await walkBoxes(0, fileSize, 0);

  previewCandidates.sort((a, b) => {
    if (preferLargest && b.length !== a.length) return b.length - a.length;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.length - a.length;
  });

  for (const cand of previewCandidates) {
    const buf = Buffer.allocUnsafe(cand.length);
    const r = await fh.read(buf, 0, cand.length, cand.offset);
    if (r.bytesRead < MIN_THUMB_JPEG_BYTES) continue;
    const slice = buf.subarray(0, r.bytesRead);
    const info = inspectJpegStream(slice);
    if (!info || !info.isDisplayable) continue;
    const app1 = parseJpegApp1Exif(slice.subarray(0, Math.min(slice.length, 65536)));
    const finalOrientation = orientation !== 1 ? orientation : app1.orientation || 1;
    return {
      jpegBuffer: slice,
      width: info.width,
      height: info.height,
      orientation: finalOrientation,
      orientationDegrees: orientationToDegrees(finalOrientation),
      exif: Object.assign({}, app1.exif, exif),
      source: 'cr3-box',
    };
  }

  return {
    jpegBuffer: null,
    width: 0,
    height: 0,
    orientation,
    orientationDegrees: orientationToDegrees(orientation),
    exif,
    source: 'none',
  };
}

/**
 * Parse TIFF-based RAW headers (NEF, CR2, ARW, DNG, ORF, RW2, PEF, SRW)
 * using targeted IFD reads without reading the entire RAW file.
 * Follows full IFD0 -> IFD1 -> IFD2 -> IFD3 chains + SubIFDs + Nikon MakerNote preview IFD.
 * Rejects Lossless JPEG (SOF3) sensor streams used by Canon .CR2 IFD3.
 */
async function parseTiffRawInfo(fh, fileSize, options = {}) {
  const preferLargest = options.preferLargest === true;
  const maxJpegBytes = options.maxJpegBytes || MAX_THUMB_JPEG_BYTES;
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

  const candidates = []; // { offset, length, priority, sourceTag }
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
    if (depth > 5 || absIfd < 8 || absIfd + 2 >= fileSize) return;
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
    let stripArrayOffsets = [];
    let stripArrayCounts = [];
    let rw2JpgOffset = 0;
    let rw2JpgLength = 0;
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
      } else if (tag === 0x002e && count > MIN_THUMB_JPEG_BYTES && count <= maxJpegBytes) {
        // Panasonic .RW2 JpgFromRaw embedded JPEG
        rw2JpgOffset = inlineVal();
        rw2JpgLength = count;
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
        if (count === 1) {
          stripOffset = type === 3 ? inlineShort() : inlineVal();
        } else if (count > 1 && count <= 32) {
          const valOff = inlineVal();
          const byteLen = count * typeSize;
          const data = await readTagBytes(valOff, byteLen, baseOffset);
          if (data) {
            for (let k = 0; k < count && (k + 1) * typeSize <= data.length; k++) {
              stripArrayOffsets.push(
                typeSize === 2
                  ? readU16(data.buf, data.offset + k * 2, le)
                  : readU32(data.buf, data.offset + k * 4, le)
              );
            }
            if (stripArrayOffsets.length > 0) stripOffset = stripArrayOffsets[0];
          }
        }
      } else if (tag === 0x0117) {
        if (count === 1) {
          stripByteCount = type === 3 ? inlineShort() : inlineVal();
        } else if (count > 1 && count <= 32) {
          const valOff = inlineVal();
          const byteLen = count * typeSize;
          const data = await readTagBytes(valOff, byteLen, baseOffset);
          if (data) {
            for (let k = 0; k < count && (k + 1) * typeSize <= data.length; k++) {
              stripArrayCounts.push(
                typeSize === 2
                  ? readU16(data.buf, data.offset + k * 2, le)
                  : readU32(data.buf, data.offset + k * 4, le)
              );
            }
            if (stripArrayCounts.length > 0) stripByteCount = stripArrayCounts[0];
          }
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

    // 1. Standard JPEGInterchangeFormat (0x0201 / 0x0202) — NEF, CR2 IFD1, ARW, DNG, ORF
    if (jpegOffset > 0 && jpegLength >= MIN_THUMB_JPEG_BYTES && jpegLength <= maxJpegBytes) {
      const absOff = jpegOffset + baseOffset;
      if (absOff + jpegLength <= fileSize) {
        const priority = jpegLength >= 40 * 1024 ? 3 : 2;
        candidates.push({ offset: absOff, length: jpegLength, priority });
      }
    }

    // 2. Panasonic .RW2 JpgFromRaw (0x002E)
    if (rw2JpgOffset > 0 && rw2JpgLength >= MIN_THUMB_JPEG_BYTES && rw2JpgLength <= maxJpegBytes) {
      const absOff = rw2JpgOffset + baseOffset;
      if (absOff + rw2JpgLength <= fileSize) {
        candidates.push({ offset: absOff, length: rw2JpgLength, priority: 3 });
      }
    }

    // 3. StripOffsets (0x0111) + StripByteCounts (0x0117) — Canon .CR2 IFD0, .ARW, .DNG, .ORF
    // Include compression 6 (old-style JPEG), 7 (modern JPEG), or 0 (omitted/default on some preview IFDs).
    // Every candidate is strictly validated below with inspectJpegStream (rejecting SOF3 raw sensor strips).
    if (compression === 6 || compression === 7 || compression === 0) {
      if (stripOffset > 0 && stripByteCount >= MIN_THUMB_JPEG_BYTES && stripByteCount <= maxJpegBytes) {
        const absOff = stripOffset + baseOffset;
        if (absOff + stripByteCount <= fileSize) {
          const priority = newSubfileType === 1 || stripByteCount >= 40 * 1024 ? 3 : 2;
          candidates.push({ offset: absOff, length: stripByteCount, priority });
        }
      }
      // Also check additional strips if multi-strip array contains a separate embedded JPEG
      if (stripArrayOffsets.length > 1 && stripArrayCounts.length === stripArrayOffsets.length) {
        for (let k = 1; k < stripArrayOffsets.length; k++) {
          const sOff = stripArrayOffsets[k] + baseOffset;
          const sLen = stripArrayCounts[k];
          if (sOff > 0 && sLen >= MIN_THUMB_JPEG_BYTES && sLen <= maxJpegBytes && sOff + sLen <= fileSize) {
            candidates.push({ offset: sOff, length: sLen, priority: 2 });
          }
        }
      }
    }

    // 4. Nikon MakerNote embedded preview IFD (Tag 0x0011)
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

    // Follow chained top-level IFDs (IFD0 -> IFD1 -> IFD2 -> IFD3 for Canon CR2, DNG, ARW, etc.)
    if (!isSubIfd && tableSlice.len >= entryCount * 12 + 4 && depth < 5) {
      const nextIfd = readU32(tb, ts + entryCount * 12, le);
      if (nextIfd > 0 && nextIfd < fileSize) {
        await scanIfd(nextIfd, baseOffset, depth + 1, false);
      }
    }
  }

  await scanIfd(firstIfd, 0, 0, false);

  // Pick the best displayable JPEG candidate (SOF0 / SOF2 only; skip SOF3 raw sensor streams!)
  // In full-res mode (preferLargest), strictly pick the largest byte-size displayable JPEG
  // so reduced preview IFDs never beat full-sensor embedded JPEGs.
  candidates.sort((a, b) => {
    if (preferLargest && b.length !== a.length) return b.length - a.length;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.length - a.length;
  });

  const seenRanges = new Set();
  let smallDisplayableFallback = null;

  for (const cand of candidates) {
    const key = `${cand.offset}:${cand.length}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);

    const probe = Buffer.allocUnsafe(3);
    const pr = await fh.read(probe, 0, 3, cand.offset);
    if (pr.bytesRead < 3 || probe[0] !== 0xff || probe[1] !== 0xd8 || probe[2] !== 0xff) {
      continue;
    }

    // Fast SOF marker pre-check on first 64 KB so we never allocate 20 MB for a SOF3 Canon CR2 sensor strip!
    const sofProbeLen = Math.min(cand.length, 65536);
    const sofProbeBuf = Buffer.allocUnsafe(sofProbeLen);
    const sr = await fh.read(sofProbeBuf, 0, sofProbeLen, cand.offset);
    const sofInfo = inspectJpegStream(sofProbeBuf.subarray(0, sr.bytesRead));
    if (!sofInfo || !sofInfo.isDisplayable) {
      // Skip lossless JPEG (SOF3 0xFF 0xC3) or corrupted streams immediately
      continue;
    }

    const jpegBuf = Buffer.allocUnsafe(cand.length);
    const jr = await fh.read(jpegBuf, 0, cand.length, cand.offset);
    if (jr.bytesRead < MIN_THUMB_JPEG_BYTES) continue;
    const validBuf = jpegBuf.subarray(0, jr.bytesRead);

    const resultObj = {
      jpegBuffer: validBuf,
      width: sofInfo.width || fullWidth || 0,
      height: sofInfo.height || fullHeight || 0,
      orientation,
      orientationDegrees: orientationToDegrees(orientation),
      exif,
      source: 'ifd-offset',
    };

    // Keep tiny micro-thumbnail only if no larger displayable preview is found
    if (sofInfo.width < 320 && sofInfo.height < 320) {
      if (!smallDisplayableFallback) smallDisplayableFallback = resultObj;
      continue;
    }

    return resultObj;
  }

  if (smallDisplayableFallback) {
    return smallDisplayableFallback;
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
 * Finds the matching EOI (FF D9) offset for a JPEG starting at `absStart` by streaming
 * chunks up to `MAX_THUMB_JPEG_BYTES` (never capping at 3 MB).
 */
async function findJpegEoiFromDisk(fh, absStart, fileSize, maxJpegBytes = MAX_THUMB_JPEG_BYTES) {
  const maxLen = Math.min(maxJpegBytes, fileSize - absStart);
  const chunkSize = 256 * 1024;
  let relPos = 0;
  let prevByte = 0;

  while (relPos < maxLen) {
    const readLen = Math.min(chunkSize, maxLen - relPos);
    const buf = Buffer.allocUnsafe(readLen);
    const { bytesRead } = await fh.read(buf, 0, readLen, absStart + relPos);
    if (bytesRead <= 0) break;
    const slice = buf.subarray(0, bytesRead);

    const startSearch = relPos === 0 ? 64 : 0;
    if (relPos > 0 && prevByte === 0xff && slice[0] === 0xd9) {
      return relPos + 1;
    }
    if (startSearch < bytesRead) {
      const idx = slice.indexOf(Buffer.from([0xff, 0xd9]), startSearch);
      if (idx !== -1) {
        return relPos + idx + 2;
      }
    }
    prevByte = slice[bytesRead - 1];
    relPos += bytesRead;
  }
  return -1;
}

/**
 * Bounded streaming fallback scan for formats whose preview JPEG offset wasn't found via
 * TIFF IFDs, CR3 boxes, or RAF headers. Scans at least 16 MB in 256 KB chunks.
 * Strictly validates SOF0 (0xC0) / SOF2 (0xC2) and skips Lossless SOF3 (0xC3).
 */
async function scanEmbeddedJpegFallback(fh, fileSize, options = {}) {
  const preferLargest = options.preferLargest === true;
  const maxJpegBytes = options.maxJpegBytes || MAX_THUMB_JPEG_BYTES;
  const scanLimit = preferLargest ? FALLBACK_FULLRES_SCAN_MAX_BYTES : FALLBACK_SCAN_MAX_BYTES;
  const maxBytes = Math.min(fileSize, scanLimit);
  let pos = 0;
  let best = null;
  let prevTail = Buffer.alloc(0);

  while (pos < maxBytes) {
    const readLen = Math.min(FALLBACK_SCAN_CHUNK_BYTES, maxBytes - pos);
    const chunk = Buffer.allocUnsafe(readLen);
    const { bytesRead } = await fh.read(chunk, 0, readLen, pos);
    if (bytesRead <= 0) break;

    const searchBuf =
      prevTail.length > 0
        ? Buffer.concat([prevTail, chunk.subarray(0, bytesRead)])
        : chunk.subarray(0, bytesRead);
    const baseOffset = pos - prevTail.length;

    let idx = 0;
    while (idx + 4 < searchBuf.length) {
      const soi = searchBuf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), idx);
      if (soi === -1) break;
      const nextByte = searchBuf[soi + 3];
      // Valid JPEG start markers: APP0..APP2, APP13, DQT(DB), DHT(C4), SOF0(C0), SOF2(C2)
      if (
        nextByte === 0xe0 ||
        nextByte === 0xe1 ||
        nextByte === 0xe2 ||
        nextByte === 0xed ||
        nextByte === 0xdb ||
        nextByte === 0xc4 ||
        nextByte === 0xc0 ||
        nextByte === 0xc2
      ) {
        const absStart = baseOffset + soi;
        // Pre-validate SOF marker within the first 64 KB BEFORE searching for EOI (skips SOF3 sensor streams fast)
        const sofProbeLen = Math.min(65536, fileSize - absStart);
        const sofProbe = Buffer.allocUnsafe(sofProbeLen);
        const sr = await fh.read(sofProbe, 0, sofProbeLen, absStart);
        const sofInfo = inspectJpegStream(sofProbe.subarray(0, sr.bytesRead));
        if (sofInfo && sofInfo.isDisplayable && sofInfo.width >= 320 && sofInfo.height >= 240) {
          const jpegLen = await findJpegEoiFromDisk(fh, absStart, fileSize, maxJpegBytes);
          if (jpegLen >= MIN_THUMB_JPEG_BYTES && jpegLen <= maxJpegBytes) {
            const candidate = Buffer.allocUnsafe(jpegLen);
            const jr = await fh.read(candidate, 0, jpegLen, absStart);
            if (jr.bytesRead >= MIN_THUMB_JPEG_BYTES) {
              const validSlice = candidate.subarray(0, jr.bytesRead);
              if (!best || validSlice.length > best.jpegBuffer.length) {
                const app1 = parseJpegApp1Exif(validSlice.subarray(0, Math.min(validSlice.length, 65536)));
                best = {
                  jpegBuffer: Buffer.from(validSlice),
                  width: sofInfo.width,
                  height: sofInfo.height,
                  orientation: app1.orientation || 1,
                  orientationDegrees: orientationToDegrees(app1.orientation || 1),
                  exif: app1.exif || {},
                  source: preferLargest ? 'embedded-largest-scan' : 'jpeg-scan',
                };
                if (!preferLargest && (sofInfo.width >= 640 || sofInfo.height >= 640)) {
                  return best;
                }
              }
            }
            idx = soi + Math.max(3, jpegLen);
            continue;
          }
        }
      }
      idx = soi + 3;
    }

    prevTail =
      searchBuf.length > 16
        ? Buffer.from(searchBuf.subarray(searchBuf.length - 16))
        : Buffer.from(searchBuf);
    pos += bytesRead;
  }

  return best;
}

/**
 * Extract an embedded displayable JPEG thumbnail from a RAW file path on disk without loading
 * the full RAW file into memory. Guarded by a strict concurrency semaphore.
 */
async function extractRawThumbnailFromDisk(filePath, options = {}) {
  const skipSemaphore = options.skipSemaphore === true;
  const preferLargest = options.preferLargest === true;
  const maxJpegBytes = preferLargest ? MAX_FULLRES_JPEG_BYTES : MAX_THUMB_JPEG_BYTES;
  const format = path.extname(filePath || '').replace(/^\./, '').toUpperCase() || 'RAW';

  const exec = async () => {
    let fh;
    try {
      fh = await fs.promises.open(filePath, 'r');
      const stat = await fh.stat();
      const MAX_SAFE_RAW_FILE_BYTES = 512 * 1024 * 1024;
      if (!stat.isFile() || !Number.isFinite(stat.size) || stat.size < 64) {
        return { ok: false, format, error: 'File is empty or not a regular file' };
      }
      if (stat.size > MAX_SAFE_RAW_FILE_BYTES) {
        return { ok: false, format, error: `File exceeds safe extraction limit (${stat.size} bytes)` };
      }

      const magicLen = Math.min(16, stat.size);
      const magicBuf = Buffer.alloc(magicLen);
      const mr = await fh.read(magicBuf, 0, magicLen, 0);
      if (mr.bytesRead < 4) {
        return { ok: false, format, error: 'Truncated RAW file header' };
      }
      const magicSlice = magicBuf.subarray(0, mr.bytesRead);
      const magicAscii = magicSlice.toString('ascii', 0, Math.min(16, magicSlice.length));

      let containerRes = null;
      const parseOpts = { preferLargest, maxJpegBytes };

      // 1. Fujifilm .RAF direct header parser
      if (magicAscii.startsWith('FUJIFILM')) {
        containerRes = await extractRafPreview(fh, stat.size, parseOpts);
      }
      // 2. Canon .CR3 ISO Base Media / MP4 box parser
      else if (
        magicSlice.length >= 12 &&
        magicAscii.slice(4, 8) === 'ftyp' &&
        (magicAscii.slice(8, 12).toLowerCase() === 'crx ' || magicAscii.slice(8, 12).toLowerCase() === 'cr3 ')
      ) {
        containerRes = await extractCr3Preview(fh, stat.size, parseOpts);
      }
      // 3. TIFF-based RAW containers (NEF, CR2, ARW, DNG, ORF, RW2, PEF, SRW)
      else if (magicAscii.startsWith('II') || magicAscii.startsWith('MM')) {
        containerRes = await parseTiffRawInfo(fh, stat.size, parseOpts);
      }

      // Fast return for thumbnail mode when any valid container preview was found.
      // In full-res mode (preferLargest), if the container pointer only yielded a small preview
      // (< 2000px long edge or < 400KB), also scan the file for a larger embedded JPEG!
      const containerLongEdge = containerRes
        ? Math.max(containerRes.width || 0, containerRes.height || 0)
        : 0;
      const containerSeemsFullRes =
        containerRes &&
        containerRes.jpegBuffer &&
        (!preferLargest ||
          (containerLongEdge >= 2000 && containerRes.jpegBuffer.length >= 400 * 1024));

      const withEmbeddedOrientationFlag = (result) => {
        const targetOrient =
          typeof result.orientation === 'number' && result.orientation >= 1 && result.orientation <= 8
            ? result.orientation
            : 1;
        let finalBuf = result.jpegBuffer;
        let width = result.width || 0;
        let height = result.height || 0;
        let embeddedApp1 = parseJpegApp1Exif(finalBuf);
        let embeddedTag = (embeddedApp1 && embeddedApp1.orientation) || 1;

        if (targetOrient >= 2 && targetOrient <= 8 && embeddedTag !== targetOrient) {
          const patchRes = patchJpegExifOrientation(finalBuf, targetOrient);
          finalBuf = patchRes.buffer;
          if (patchRes.patched || patchRes.mode === 'already-matching') {
            embeddedTag = targetOrient;
          }
        }

        // Swap reported dimensions for rotated portrait orientations (5..8) when raw preview is landscape
        if (embeddedTag >= 5 && embeddedTag <= 8 && width > height && height > 0) {
          const tmp = width;
          width = height;
          height = tmp;
        }

        return {
          ...result,
          jpegBuffer: finalBuf,
          width,
          height,
          orientation: embeddedTag || targetOrient,
          orientationDegrees: orientationToDegrees(embeddedTag || targetOrient),
          embeddedOrientation: embeddedTag,
          embeddedHasExifOrientation: embeddedTag > 1 && embeddedTag <= 8,
        };
      };

      if (containerSeemsFullRes) {
        return withEmbeddedOrientationFlag({
          ok: true,
          format,
          jpegBuffer: containerRes.jpegBuffer,
          width: containerRes.width,
          height: containerRes.height,
          orientation: containerRes.orientation,
          orientationDegrees: containerRes.orientationDegrees,
          exif: containerRes.exif,
          fileSize: stat.size,
          source: preferLargest ? 'embedded-largest' : containerRes.source,
        });
      }

      // 4. Bounded fallback scan for displayable SOF0/SOF2 embedded JPEG
      const fallback = await scanEmbeddedJpegFallback(fh, stat.size, parseOpts);
      if (
        fallback &&
        fallback.jpegBuffer &&
        (!containerRes ||
          !containerRes.jpegBuffer ||
          fallback.jpegBuffer.length > containerRes.jpegBuffer.length)
      ) {
        return withEmbeddedOrientationFlag({
          ok: true,
          format,
          jpegBuffer: fallback.jpegBuffer,
          width: fallback.width || (containerRes ? containerRes.width : 0),
          height: fallback.height || (containerRes ? containerRes.height : 0),
          orientation:
            (containerRes && containerRes.orientation !== 1
              ? containerRes.orientation
              : fallback.orientation) || 1,
          orientationDegrees:
            containerRes && containerRes.orientationDegrees
              ? containerRes.orientationDegrees
              : fallback.orientationDegrees || 0,
          exif: Object.assign({}, fallback.exif || {}, (containerRes && containerRes.exif) || {}),
          fileSize: stat.size,
          source: preferLargest ? 'embedded-largest' : fallback.source,
        });
      }

      if (containerRes && containerRes.jpegBuffer) {
        return withEmbeddedOrientationFlag({
          ok: true,
          format,
          jpegBuffer: containerRes.jpegBuffer,
          width: containerRes.width,
          height: containerRes.height,
          orientation: containerRes.orientation,
          orientationDegrees: containerRes.orientationDegrees,
          exif: containerRes.exif,
          fileSize: stat.size,
          source: preferLargest ? 'embedded-largest' : containerRes.source,
        });
      }

      return {
        ok: false,
        format,
        source: 'none',
        error: 'No displayable embedded JPEG preview (SOF0/SOF2) found in RAW file',
        fileSize: stat.size,
        exif: (containerRes && containerRes.exif) || {},
      };
    } catch (err) {
      return {
        ok: false,
        format,
        source: 'none',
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

/**
 * Extract the single LARGEST byte-size displayable embedded JPEG (SOF0/SOF2, skipping SOF3)
 * for active Loupe, Fullscreen, Split, and Compare viewing. Uses a dedicated high-priority
 * semaphore so it never waits behind grid thumbnail extraction queues.
 */
async function extractRawFullResFromDisk(filePath, options = {}) {
  const skipSemaphore = options.skipSemaphore === true;
  const runFn = () =>
    extractRawThumbnailFromDisk(filePath, {
      ...options,
      preferLargest: true,
      skipSemaphore: true,
    });
  if (skipSemaphore) return runFn();
  return rawFullResSemaphore.run(runFn);
}

module.exports = {
  DEFAULT_MAX_CONCURRENCY,
  MAX_THUMB_JPEG_BYTES,
  MAX_FULLRES_JPEG_BYTES,
  FALLBACK_SCAN_MAX_BYTES,
  createSemaphore,
  extractRawThumbnailFromDisk,
  extractRawFullResFromDisk,
  inspectJpegStream,
  parseJpegDimensions,
  parseJpegApp1Exif,
  patchJpegExifOrientation,
  orientationToDegrees,
  getRawThumbQueueStats: () => rawThumbSemaphore.getStats(),
};
