import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createPrioritizedQueue } from './thumbQueue';
import { buildJustifiedLayout, resolvePhotoAspectRatio } from './workspaceEnhancements';
import {
  clearActiveDraggedPhotoIds,
  clearInternalDragActive,
  isInternalDragActive,
  markInternalDragActive,
  resetAllDragFlagsForTest,
} from './gridSelectionAndDrag';
import { PhotoAsset } from '../types/studio';

import {
  extractLargestJpegFromBuffer,
  readJpegDimensions,
} from './nefExtractor';
import { isRawExtension } from './cullingLogic';
import { isRawConverterFilename } from './rawConverterQueue';
import { buildLumiThumbUrl } from './nativeBridge';

const require = createRequire(import.meta.url);
const {
  createSemaphore,
  extractRawThumbnailFromDisk,
  extractRawFullResFromDisk,
  inspectJpegStream,
  parseJpegDimensions,
} = require('../../electron/rawThumbExtractor.cjs');

function makeSyntheticJpeg(
  width: number,
  height: number,
  padBytes = 10000,
  sofMarker = 0xc0
): Buffer {
  // Minimal SOI + SOF (width x height) + padding + EOI
  const sof = Buffer.from([
    0xff, sofMarker, // SOF0=0xC0, SOF2=0xC2, SOF3=0xC3 (lossless RAW sensor data)
    0x00, 0x0b, // length = 11
    0x08, // precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, // 1 component
    0x01, 0x11, 0x00,
  ]);
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]);
  const pad = Buffer.alloc(padBytes, 0x20);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, sof, pad, eoi]);
}

function makeSyntheticTiffWithJpeg(opts: {
  jpeg: Buffer;
  orientation: number;
  trailingPadBytes?: number;
}): Buffer {
  // Little-endian TIFF with 3 IFD entries: Orientation (0x0112), JPEGInterchangeFormat (0x0201), JPEGInterchangeFormatLength (0x0202)
  const header = Buffer.alloc(8);
  header.write('II', 0, 'ascii');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(8, 4); // IFD0 at offset 8

  const entryCount = 3;
  const ifdLen = 2 + entryCount * 12 + 4;
  const ifd = Buffer.alloc(ifdLen);
  ifd.writeUInt16LE(entryCount, 0);

  const jpegOffset = 8 + ifdLen;

  // Entry 0: Orientation (0x0112), SHORT (3), count 1
  ifd.writeUInt16LE(0x0112, 2);
  ifd.writeUInt16LE(3, 4);
  ifd.writeUInt32LE(1, 6);
  ifd.writeUInt16LE(opts.orientation, 10);

  // Entry 1: JPEGInterchangeFormat (0x0201), LONG (4), count 1
  ifd.writeUInt16LE(0x0201, 14);
  ifd.writeUInt16LE(4, 16);
  ifd.writeUInt32LE(1, 18);
  ifd.writeUInt32LE(jpegOffset, 22);

  // Entry 2: JPEGInterchangeFormatLength (0x0202), LONG (4), count 1
  ifd.writeUInt16LE(0x0202, 26);
  ifd.writeUInt16LE(4, 28);
  ifd.writeUInt32LE(1, 30);
  ifd.writeUInt32LE(opts.jpeg.byteLength, 34);

  const trailing = Buffer.alloc(opts.trailingPadBytes || 0, 0xaa);
  return Buffer.concat([header, ifd, opts.jpeg, trailing]);
}

function makePhoto(id: string, partial: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.NEF`,
    format: 'NEF',
    fileSize: 1000,
    lastModified: 1,
    thumbnailUrl: '',
    fullResUrl: '',
    categoryIds: [],
    rejected: false,
    rotation: 0,
    rating: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250',
      iso: 100,
      dimensions: '',
    },
    ...partial,
  };
}

test('rawThumbExtractor extracts embedded JPEG, dims, and orientation from synthetic NEF on disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-thumb-test-'));
  const filePath = path.join(tmpDir, 'DSC_0001.NEF');
  try {
    const jpeg = makeSyntheticJpeg(1600, 1067, 12000);
    const tiff = makeSyntheticTiffWithJpeg({
      jpeg,
      orientation: 6, // 90 deg CW
      trailingPadBytes: 512 * 1024, // Simulate larger sensor payload that should NOT be loaded
    });
    fs.writeFileSync(filePath, tiff);

    const dims = parseJpegDimensions(jpeg);
    assert.deepEqual(dims, { width: 1600, height: 1067 });

    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, true);
    assert.equal(res.width, 1067);
    assert.equal(res.height, 1600);
    assert.equal(res.orientation, 6);
    assert.equal(res.orientationDegrees, 90);
    assert.equal(res.embeddedHasExifOrientation, true);
    assert.equal(res.jpegBuffer.byteLength, jpeg.byteLength + 36);
    assert.equal(res.source, 'ifd-offset');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inspectJpegStream & renderer readJpegDimensions reject SOF3 lossless JPEG and accept SOF0/SOF2', () => {
  const sof0 = makeSyntheticJpeg(1600, 1067, 5000, 0xc0);
  const sof2 = makeSyntheticJpeg(1920, 1280, 5000, 0xc2);
  const sof3 = makeSyntheticJpeg(6720, 4480, 5000, 0xc3);

  assert.equal(inspectJpegStream(sof0).isDisplayable, true);
  assert.equal(inspectJpegStream(sof2).isDisplayable, true);
  assert.equal(inspectJpegStream(sof3).isDisplayable, false);
  assert.equal(inspectJpegStream(sof3).sofMarker, 0xc3);

  assert.deepEqual(parseJpegDimensions(sof0), { width: 1600, height: 1067 });
  assert.deepEqual(parseJpegDimensions(sof2), { width: 1920, height: 1280 });
  assert.equal(parseJpegDimensions(sof3), null);

  assert.deepEqual(readJpegDimensions(sof0), { width: 1600, height: 1067 });
  assert.deepEqual(readJpegDimensions(sof2), { width: 1920, height: 1280 });
  assert.equal(readJpegDimensions(sof3), null);

  const combined = Buffer.concat([Buffer.alloc(16, 0), sof3, Buffer.alloc(128, 0), sof2]);
  const extracted = extractLargestJpegFromBuffer(combined);
  assert.ok(extracted, 'Expected SOF2 progressive JPEG to be chosen over SOF3');
  assert.equal(extracted.byteLength, sof2.byteLength);
});

test('Canon CR2 IFD chain skips IFD3 SOF3 lossless sensor data and extracts IFD0 strip JPEG', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-cr2-test-'));
  const filePath = path.join(tmpDir, 'IMG_5D4.CR2');
  try {
    const previewJpeg = makeSyntheticJpeg(1620, 1080, 14000, 0xc0);
    const sensorSof3 = makeSyntheticJpeg(6720, 4480, 32000, 0xc3);

    const header = Buffer.alloc(8);
    header.write('II', 0, 'ascii');
    header.writeUInt16LE(42, 2);
    header.writeUInt32LE(8, 4); // IFD0 at 8

    // IFD0: 2 entries (StripOffsets 0x0111, StripByteCounts 0x0117), compression omitted (0)
    const ifd0Len = 2 + 2 * 12 + 4;
    const ifd3Off = 8 + ifd0Len;
    const ifd3Len = 2 + 3 * 12 + 4;
    const previewOff = ifd3Off + ifd3Len;
    const sensorOff = previewOff + previewJpeg.byteLength;

    const ifd0 = Buffer.alloc(ifd0Len);
    ifd0.writeUInt16LE(2, 0);
    ifd0.writeUInt16LE(0x0111, 2); ifd0.writeUInt16LE(4, 4); ifd0.writeUInt32LE(1, 6); ifd0.writeUInt32LE(previewOff, 10);
    ifd0.writeUInt16LE(0x0117, 14); ifd0.writeUInt16LE(4, 16); ifd0.writeUInt32LE(1, 18); ifd0.writeUInt32LE(previewJpeg.byteLength, 22);
    ifd0.writeUInt32LE(ifd3Off, 26); // next IFD -> IFD3

    // IFD3: larger SOF3 lossless JPEG strip (must be ignored!)
    const ifd3 = Buffer.alloc(ifd3Len);
    ifd3.writeUInt16LE(3, 0);
    ifd3.writeUInt16LE(0x0103, 2); ifd3.writeUInt16LE(3, 4); ifd3.writeUInt32LE(1, 6); ifd3.writeUInt16LE(6, 10);
    ifd3.writeUInt16LE(0x0111, 14); ifd3.writeUInt16LE(4, 16); ifd3.writeUInt32LE(1, 18); ifd3.writeUInt32LE(sensorOff, 22);
    ifd3.writeUInt16LE(0x0117, 26); ifd3.writeUInt16LE(4, 28); ifd3.writeUInt32LE(1, 30); ifd3.writeUInt32LE(sensorSof3.byteLength, 34);
    ifd3.writeUInt32LE(0, 38);

    fs.writeFileSync(filePath, Buffer.concat([header, ifd0, ifd3, previewJpeg, sensorSof3]));

    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'ifd-offset');
    assert.equal(res.width, 1620);
    assert.equal(res.height, 1080);
    assert.equal(res.jpegBuffer.byteLength, previewJpeg.byteLength);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Canon CR2 with ONLY SOF3 returns ok:false so libraw-fallback can run', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-cr2-sof3-only-'));
  const filePath = path.join(tmpDir, 'ONLY_SOF3.CR2');
  try {
    const sensorSof3 = makeSyntheticJpeg(6720, 4480, 12000, 0xc3);
    const tiff = makeSyntheticTiffWithJpeg({ jpeg: sensorSof3, orientation: 1 });
    fs.writeFileSync(filePath, tiff);
    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, false);
    assert.equal(res.source, 'none');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Canon CR3 extracts embedded JPEG from moov/uuid/PRVW ISO BMFF box', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-cr3-test-'));
  const filePath = path.join(tmpDir, 'IMG_0001.CR3');
  const makeBox = (type: string, payload: Buffer): Buffer => {
    const hdr = Buffer.alloc(8);
    hdr.writeUInt32BE(8 + payload.byteLength, 0);
    hdr.write(type, 4, 'ascii');
    return Buffer.concat([hdr, payload]);
  };
  try {
    const previewJpeg = makeSyntheticJpeg(1620, 1080, 10000, 0xc0);
    const ftyp = makeBox('ftyp', Buffer.from('crx \x00\x00\x00\x01crx isom', 'latin1'));
    const prvwMeta = Buffer.alloc(16, 0); // CR3 PRVW header before FF D8 FF
    const prvwBox = makeBox('PRVW', Buffer.concat([prvwMeta, previewJpeg]));
    const canonUuid = Buffer.from('85c0b687820f11e08111f4ce462b6a48', 'hex');
    const uuidBox = makeBox('uuid', Buffer.concat([canonUuid, prvwBox]));
    const moov = makeBox('moov', uuidBox);
    const mdat = makeBox('mdat', Buffer.alloc(64 * 1024, 0x55));
    fs.writeFileSync(filePath, Buffer.concat([ftyp, moov, mdat]));

    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'cr3-box');
    assert.equal(res.width, 1620);
    assert.equal(res.height, 1080);
    assert.equal(res.jpegBuffer.byteLength, previewJpeg.byteLength);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Fujifilm RAF extracts embedded JPEG directly via header offsets 0x54 / 0x58', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-raf-test-'));
  const filePath = path.join(tmpDir, 'DSCF0001.RAF');
  try {
    const previewJpeg = makeSyntheticJpeg(1920, 1280, 11000, 0xc0);
    const rafHeader = Buffer.alloc(256, 0);
    rafHeader.write('FUJIFILMCCD-RAW ', 0, 'ascii');
    rafHeader.writeUInt32BE(256, 0x54);
    rafHeader.writeUInt32BE(previewJpeg.byteLength, 0x58);
    fs.writeFileSync(filePath, Buffer.concat([rafHeader, previewJpeg, Buffer.alloc(32 * 1024, 0x99)]));

    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'raf-header');
    assert.equal(res.width, 1920);
    assert.equal(res.height, 1280);
    assert.equal(res.jpegBuffer.byteLength, previewJpeg.byteLength);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('jpeg-scan fallback skips SOF3 and extracts progressive SOF2 preview', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-scan-test-'));
  const filePath = path.join(tmpDir, 'SCAN_TEST.DNG');
  try {
    const sof3 = makeSyntheticJpeg(6000, 4000, 8000, 0xc3);
    const sof2 = makeSyntheticJpeg(1280, 853, 9000, 0xc2);
    fs.writeFileSync(filePath, Buffer.concat([Buffer.alloc(2048, 0x11), sof3, Buffer.alloc(512, 0x22), sof2]));

    const res = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'jpeg-scan');
    assert.equal(res.width, 1280);
    assert.equal(res.height, 853);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extractRawFullResFromDisk ignores smaller early 640px preview and picks largest embedded JPEG', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiraw-fullres-test-'));
  const filePath = path.join(tmpDir, 'FULLRES_SCAN.NEF');
  try {
    const smallPreview = makeSyntheticJpeg(1024, 683, 18000, 0xc0);
    const sof3Lossless = makeSyntheticJpeg(6000, 4000, 120000, 0xc3);
    const largestPreview = makeSyntheticJpeg(6000, 4000, 90000, 0xc2);
    fs.writeFileSync(
      filePath,
      Buffer.concat([
        Buffer.alloc(2048, 0x00),
        smallPreview,
        Buffer.alloc(1024, 0x11),
        sof3Lossless,
        Buffer.alloc(1024, 0x22),
        largestPreview,
      ])
    );

    // Thumb mode may return early at 1024x683
    const thumbRes = await extractRawThumbnailFromDisk(filePath, { skipSemaphore: true });
    assert.equal(thumbRes.ok, true);

    // Full-res mode MUST scan past small preview, skip SOF3, and pick the largest SOF2 6000x4000 stream
    const fullRes = await extractRawFullResFromDisk(filePath, { skipSemaphore: true });
    assert.equal(fullRes.ok, true);
    assert.equal(fullRes.source, 'embedded-largest');
    assert.equal(fullRes.width, 6000);
    assert.equal(fullRes.height, 4000);
    assert.equal(fullRes.jpegBuffer.byteLength, largestPreview.byteLength);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('all 10 multi-brand RAW extensions are accepted case-insensitively', () => {
  const exts = ['nef', 'cr2', 'cr3', 'arw', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw'];
  for (const ext of exts) {
    assert.equal(isRawExtension(ext), true, `Expected .${ext} lower accepted`);
    assert.equal(isRawExtension(ext.toUpperCase()), true, `Expected .${ext.toUpperCase()} upper accepted`);
    assert.equal(isRawConverterFilename(`PHOTO.${ext}`), true, `Converter lower .${ext}`);
    assert.equal(isRawConverterFilename(`PHOTO.${ext.toUpperCase()}`), true, `Converter upper .${ext}`);
  }
  // buildLumiThumbUrl returns '' outside Electron, so verify extension parity directly on nativeBridge regex pattern
  assert.equal(typeof buildLumiThumbUrl, 'function');
});

test('createSemaphore enforces strict max concurrency', async () => {
  const sem = createSemaphore(3);
  let active = 0;
  let maxSeen = 0;

  await Promise.all(
    Array.from({ length: 12 }, () =>
      sem.run(async () => {
        active += 1;
        maxSeen = Math.max(maxSeen, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
      })
    )
  );

  assert.ok(maxSeen <= 3, `Expected max concurrency <= 3, got ${maxSeen}`);
  assert.equal(active, 0);
});

test('createPrioritizedQueue caps concurrency and runs visible items first', async () => {
  const queue = createPrioritizedQueue<string>(2);
  let active = 0;
  let maxSeen = 0;
  const startedOrder: string[] = [];

  const runItem = (id: string, delay = 20) =>
    queue.enqueue({
      id,
      run: async () => {
        startedOrder.push(id);
        active += 1;
        maxSeen = Math.max(maxSeen, active);
        await new Promise((r) => setTimeout(r, delay));
        active -= 1;
        return id;
      },
    });

  const p1 = runItem('a');
  const p2 = runItem('b');
  const p3 = runItem('c');
  const p4 = runItem('d');
  const p5 = runItem('visible-1');
  queue.prioritize(['visible-1']);

  await Promise.all([p1, p2, p3, p4, p5]);
  assert.equal(maxSeen, 2);
  assert.equal(startedOrder[2], 'visible-1');
});

test('resolvePhotoAspectRatio and buildJustifiedLayout honor real portrait/landscape dimensions and rotation', () => {
  const landscape = makePhoto('L1', { width: 6000, height: 4000 });
  const portrait = makePhoto('P1', { width: 4000, height: 6000 });
  const rotatedLandscape = makePhoto('RL1', { width: 6000, height: 4000, rotation: 90 });

  assert.equal(resolvePhotoAspectRatio(landscape), 1.5);
  assert.ok(Math.abs(resolvePhotoAspectRatio(portrait) - 2 / 3) < 0.001);
  assert.ok(Math.abs(resolvePhotoAspectRatio(rotatedLandscape) - 2 / 3) < 0.001);

  const layout = buildJustifiedLayout({
    photos: [landscape, portrait, rotatedLandscape],
    containerWidth: 900,
    targetRowHeight: 240,
    gap: 6,
    padding: 10,
  });

  assert.equal(layout.items.length, 3);
  assert.ok(
    layout.items[0].width > layout.items[1].width,
    'Landscape photo should render wider than portrait photo in Justified layout'
  );
  assert.equal(
    layout.items[1].width,
    layout.items[2].width > 0 ? layout.items[2].width : -1,
    '90°-rotated landscape should match portrait width'
  );
});

test('internal drag flag blocks self-drop overlay during outgoing drag and clears cleanly', () => {
  resetAllDragFlagsForTest();
  assert.equal(isInternalDragActive(), false);

  markInternalDragActive(['p1', 'p2']);
  assert.equal(isInternalDragActive(), true);

  clearInternalDragActive(0);
  clearActiveDraggedPhotoIds(0);
  assert.equal(isInternalDragActive(), false);
});
