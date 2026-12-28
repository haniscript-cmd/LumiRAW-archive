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

const require = createRequire(import.meta.url);
const {
  createSemaphore,
  extractRawThumbnailFromDisk,
  parseJpegDimensions,
} = require('../../electron/rawThumbExtractor.cjs');

function makeSyntheticJpeg(width: number, height: number, padBytes = 10000): Buffer {
  // Minimal SOI + SOF0 (width x height) + padding + EOI
  const sof = Buffer.from([
    0xff, 0xc0, // SOF0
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
    assert.equal(res.width, 1600);
    assert.equal(res.height, 1067);
    assert.equal(res.orientation, 6);
    assert.equal(res.orientationDegrees, 90);
    assert.equal(res.jpegBuffer.byteLength, jpeg.byteLength);
    assert.equal(res.source, 'tiff-ifd');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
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
