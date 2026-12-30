import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readJpegExifOrientationTag } from './imageBaking';
import {
  buildFolderPhotoIndex,
  computeIncrementalResyncDiff,
  normalizeSourceHierarchyFromPaths,
} from './projectSources';
import { createPrioritizedQueue } from './thumbQueue';
import { PhotoAsset, ProjectSource } from '../types/studio';

const require = createRequire(import.meta.url);
const { patchJpegExifOrientation, parseJpegApp1Exif } = require('../../electron/rawThumbExtractor.cjs');

function makePhoto(id: string, overrides?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.NEF`,
    format: 'RAW',
    categoryIds: [],
    rejected: false,
    rating: 0,
    rotation: 0,
    fileSize: 28_000_000,
    lastModified: 1700000000000,
    thumbnailUrl: `blob:live-${id}`,
    exif: {
      camera: 'Nikon D750',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250',
      iso: 200,
      dimensions: '6016 × 4016',
    },
    ...overrides,
  };
}

function makeMinimalJpegWithoutExif(): Buffer {
  // SOI + SOS + dummy bytes + EOI
  return Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0x11, 0x22, 0xff, 0xd9]);
}

function makeMinimalJpegWithExifOrientation(orientation: number, littleEndian = true): Buffer {
  const buf = Buffer.alloc(2 + 36 + 2);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  // APP1 header (36 bytes)
  buf[2] = 0xff;
  buf[3] = 0xe1;
  buf.writeUInt16BE(34, 4);
  buf.write('Exif\0\0', 6, 6, 'ascii');
  buf.write(littleEndian ? 'II' : 'MM', 12, 2, 'ascii');
  if (littleEndian) {
    buf.writeUInt16LE(42, 14);
    buf.writeUInt32LE(8, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(0x0112, 22);
    buf.writeUInt16LE(3, 24);
    buf.writeUInt32LE(1, 26);
    buf.writeUInt16LE(orientation, 30);
    buf.writeUInt32LE(0, 34);
  } else {
    buf.writeUInt16BE(42, 14);
    buf.writeUInt32BE(8, 16);
    buf.writeUInt16BE(1, 20);
    buf.writeUInt16BE(0x0112, 22);
    buf.writeUInt16BE(3, 24);
    buf.writeUInt32BE(1, 26);
    buf.writeUInt16BE(orientation, 30);
    buf.writeUInt32BE(0, 34);
  }
  buf[38] = 0xff;
  buf[39] = 0xd9;
  return buf;
}

test('patchJpegExifOrientation splices minimal APP1 Exif header into bare JPEG in <1ms', () => {
  const bare = makeMinimalJpegWithoutExif();
  const res = patchJpegExifOrientation(bare, 6);
  assert.equal(res.patched, true);
  assert.equal(res.mode, 'spliced');
  assert.equal(res.buffer.length, bare.length + 36);
  assert.equal(parseJpegApp1Exif(res.buffer).orientation, 6);
  assert.equal(readJpegExifOrientationTag(new Uint8Array(res.buffer)), 6);
});

test('patchJpegExifOrientation overwrites existing APP1 orientation in place for LE and BE TIFF', () => {
  const leJpeg = makeMinimalJpegWithExifOrientation(1, true);
  const leRes = patchJpegExifOrientation(leJpeg, 8);
  assert.equal(leRes.patched, true);
  assert.equal(leRes.mode, 'in-place');
  assert.equal(leRes.buffer.length, leJpeg.length);
  assert.equal(parseJpegApp1Exif(leRes.buffer).orientation, 8);
  assert.equal(readJpegExifOrientationTag(new Uint8Array(leRes.buffer)), 8);

  const beJpeg = makeMinimalJpegWithExifOrientation(1, false);
  const beRes = patchJpegExifOrientation(beJpeg, 3);
  assert.equal(beRes.patched, true);
  assert.equal(beRes.mode, 'in-place');
  assert.equal(beRes.buffer.length, beJpeg.length);
  assert.equal(parseJpegApp1Exif(beRes.buffer).orientation, 3);
  assert.equal(readJpegExifOrientationTag(new Uint8Array(beRes.buffer)), 3);

  // Already matching orientation is a no-op
  const noop = patchJpegExifOrientation(beRes.buffer, 3);
  assert.equal(noop.patched, false);
  assert.equal(noop.mode, 'already-matching');
});

test('computeIncrementalResyncDiff skips unchanged files, updates modified, adds new, and prunes missing', () => {
  const unchanged = makePhoto('p_same', {
    sourceId: 'src_root',
    filePath: 'G:\\Shoot\\DSC_0001.NEF',
    nefPath: 'G:\\Shoot\\DSC_0001.NEF',
    fileSize: 1000,
    lastModified: 100,
    categoryIds: ['cat_fav'],
    thumbnailUrl: 'blob:keep-me',
  });
  const modified = makePhoto('p_mod', {
    sourceId: 'src_root',
    filePath: 'G:\\Shoot\\DSC_0002.NEF',
    nefPath: 'G:\\Shoot\\DSC_0002.NEF',
    fileSize: 1000,
    lastModified: 100,
  });
  const missing = makePhoto('p_gone', {
    sourceId: 'src_root',
    filePath: 'G:\\Shoot\\DSC_0003.NEF',
    nefPath: 'G:\\Shoot\\DSC_0003.NEF',
    fileSize: 1000,
    lastModified: 100,
  });

  // 1) Pure no-op check
  const noopDiff = computeIncrementalResyncDiff(
    [unchanged],
    [
      makePhoto('fresh_1', {
        filePath: 'G:\\Shoot\\DSC_0001.NEF',
        nefPath: 'G:\\Shoot\\DSC_0001.NEF',
        fileSize: 1000,
        lastModified: 100,
      }),
    ],
    'src_root',
    'Shoot',
    { rootDiskPath: 'G:\\Shoot', pruneMissingInSource: true }
  );
  assert.equal(noopDiff.isNoOp, true);
  assert.equal(noopDiff.unchangedCount, 1);
  assert.equal(noopDiff.newlyAdded.length, 0);
  assert.equal(noopDiff.modifiedPhotos.length, 0);
  assert.equal(noopDiff.removedPhotos.length, 0);
  assert.equal(noopDiff.nextPhotos[0], unchanged); // exact reference preserved

  // 2) Mixed 3-way diff
  const mixed = computeIncrementalResyncDiff(
    [unchanged, modified, missing],
    [
      makePhoto('f1', {
        filePath: 'G:\\Shoot\\DSC_0001.NEF',
        nefPath: 'G:\\Shoot\\DSC_0001.NEF',
        fileSize: 1000,
        lastModified: 100,
      }),
      makePhoto('f2', {
        filePath: 'G:\\Shoot\\DSC_0002.NEF',
        nefPath: 'G:\\Shoot\\DSC_0002.NEF',
        fileSize: 2222,
        lastModified: 200,
      }),
      makePhoto('f4', {
        filePath: 'G:\\Shoot\\DSC_0004.NEF',
        nefPath: 'G:\\Shoot\\DSC_0004.NEF',
        fileSize: 3333,
        lastModified: 300,
      }),
    ],
    'src_root',
    'Shoot',
    { rootDiskPath: 'G:\\Shoot', pruneMissingInSource: true }
  );
  assert.equal(mixed.isNoOp, false);
  assert.equal(mixed.unchangedCount, 1);
  assert.equal(mixed.modifiedPhotos.length, 1);
  assert.equal(mixed.modifiedPhotos[0].id, 'p_mod');
  assert.equal(mixed.modifiedPhotos[0].fileSize, 2222);
  assert.equal(mixed.newlyAdded.length, 1);
  assert.equal(mixed.newlyAdded[0].filePath, 'G:\\Shoot\\DSC_0004.NEF');
  assert.equal(mixed.removedPhotos.length, 1);
  assert.equal(mixed.removedPhotos[0].id, 'p_gone');
  assert.equal(mixed.nextPhotos.length, 3);
  assert.equal(mixed.nextPhotos.find((p) => p.id === 'p_same'), unchanged);
});

test('thumbQueue deduplicates concurrent enqueue calls for the same task ID', async () => {
  const queue = createPrioritizedQueue<number>(2);
  let runs = 0;
  const runFn = async () => {
    runs++;
    await new Promise((r) => setTimeout(r, 20));
    return 42;
  };
  const [a, b, c] = await Promise.all([
    queue.enqueue({ id: 'photo_1', run: runFn }),
    queue.enqueue({ id: 'photo_1', run: runFn }),
    queue.enqueue({ id: 'photo_1', run: runFn }),
  ]);
  assert.equal(runs, 1);
  assert.equal(a, 42);
  assert.equal(b, 42);
  assert.equal(c, 42);
});

test('normalizeSourceHierarchyFromPaths rebuilds nested Wandering Flakes -> Amin/Mahdiar/Roads -> JPEG tree with accurate rollup counts', () => {
  const root: ProjectSource = {
    id: 'src_root',
    name: 'Wandering Flakes',
    kind: 'folder',
    dirHandle: null,
    enabled: true,
    photoCount: 0,
    addedAt: 1,
    diskPath: 'G:\\Wandering Flakes',
  };
  // Legacy flattened sources: all JPEG folders wrongly point parentSourceId to src_root
  const legacySources: ProjectSource[] = [
    root,
    {
      id: 'src_amin_jpg',
      name: 'JPEG',
      kind: 'folder',
      dirHandle: null,
      enabled: true,
      photoCount: 2,
      addedAt: 2,
      parentSourceId: 'src_root',
      relativePath: 'Amin/JPEG',
      diskPath: 'G:\\Wandering Flakes\\Amin\\JPEG',
    },
    {
      id: 'src_mahdiar_jpg',
      name: 'JPEG',
      kind: 'folder',
      dirHandle: null,
      enabled: true,
      photoCount: 1,
      addedAt: 3,
      parentSourceId: 'src_root',
      relativePath: 'Mahdiar/JPEG',
      diskPath: 'G:\\Wandering Flakes\\Mahdiar\\JPEG',
    },
    {
      id: 'src_roads_jpg',
      name: 'JPEG',
      kind: 'folder',
      dirHandle: null,
      enabled: true,
      photoCount: 1,
      addedAt: 4,
      parentSourceId: 'src_root',
      relativePath: 'Roads and mountains/JPEG',
      diskPath: 'G:\\Wandering Flakes\\Roads and mountains\\JPEG',
    },
  ];
  const photos: PhotoAsset[] = [
    makePhoto('a1', {
      format: 'JPG',
      displayFilename: 'A1.jpg',
      sourceId: 'src_root',
      filePath: 'G:\\Wandering Flakes\\Amin\\JPEG\\A1.jpg',
      jpgPath: 'G:\\Wandering Flakes\\Amin\\JPEG\\A1.jpg',
    }),
    makePhoto('a2', {
      format: 'RAW',
      displayFilename: 'A2.NEF',
      sourceId: 'src_root',
      filePath: 'G:\\Wandering Flakes\\Amin\\A2.NEF',
      nefPath: 'G:\\Wandering Flakes\\Amin\\A2.NEF',
    }),
    makePhoto('m1', {
      format: 'JPG',
      displayFilename: 'M1.jpg',
      sourceId: 'src_root',
      filePath: 'G:\\Wandering Flakes\\Mahdiar\\JPEG\\M1.jpg',
      jpgPath: 'G:\\Wandering Flakes\\Mahdiar\\JPEG\\M1.jpg',
    }),
    makePhoto('r1', {
      format: 'JPG',
      displayFilename: 'R1.jpg',
      sourceId: 'src_root',
      filePath: 'G:\\Wandering Flakes\\Roads and mountains\\JPEG\\R1.jpg',
      jpgPath: 'G:\\Wandering Flakes\\Roads and mountains\\JPEG\\R1.jpg',
    }),
  ];

  const normalized = normalizeSourceHierarchyFromPaths(legacySources, photos);
  assert.equal(normalized.changed, true);

  const findByName = (name: string) => normalized.sources.find((s) => s.name === name);
  const amin = findByName('Amin');
  const mahdiar = findByName('Mahdiar');
  const roads = findByName('Roads and mountains');
  assert.ok(amin && mahdiar && roads, 'intermediate folders must exist');
  assert.equal(amin.parentSourceId, 'src_root');
  assert.equal(mahdiar.parentSourceId, 'src_root');
  assert.equal(roads.parentSourceId, 'src_root');

  const aminJpg = normalized.sources.find((s) => s.id === 'src_amin_jpg');
  const mahdiarJpg = normalized.sources.find((s) => s.id === 'src_mahdiar_jpg');
  const roadsJpg = normalized.sources.find((s) => s.id === 'src_roads_jpg');
  assert.equal(aminJpg?.parentSourceId, amin.id);
  assert.equal(mahdiarJpg?.parentSourceId, mahdiar.id);
  assert.equal(roadsJpg?.parentSourceId, roads.id);

  const index = buildFolderPhotoIndex(normalized.sources, normalized.photos);
  assert.equal(index.total['src_root'], 4);
  assert.equal(index.direct[amin.id], 1);
  assert.equal(index.total[amin.id], 2);
  assert.equal(index.total[mahdiar.id], 1);
  assert.equal(index.total[roads.id], 1);
});
