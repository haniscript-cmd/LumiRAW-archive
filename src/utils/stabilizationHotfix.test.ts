import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THUMB_JPEG_QUALITY,
  THUMB_MAX_LONG_EDGE,
  computeBakedDimensions,
  orientationTagToDegrees,
  readJpegExifOrientationTag,
} from './imageBaking';
import {
  CURRENT_ORIENTATION_SCHEMA_VERSION,
  repairCorruptedRawFilenames,
} from './orientationMigration';
import { pairFilesIntoAssets } from './cullingLogic';
import { reconcileResyncedSourcePhotos } from './projectSources';
import { matchesFileTypeFilter } from './releasePolish';
import { PhotoAsset } from '../types/studio';

function buildMinimalExifJpeg(orientation: number, littleEndian: boolean): Uint8Array {
  // SOI + APP1 ("Exif\0\0" + TIFF header + IFD0 with 1 entry tag 0x0112) + EOI
  const buf = new Uint8Array(2 + 2 + 2 + 6 + 8 + 2 + 12 + 4 + 2);
  const view = new DataView(buf.buffer);
  let p = 0;
  // SOI
  buf[p++] = 0xff;
  buf[p++] = 0xd8;
  // APP1 marker
  buf[p++] = 0xff;
  buf[p++] = 0xe1;
  const tiffLen = 8 + 2 + 12 + 4;
  const segLen = 2 + 6 + tiffLen;
  view.setUint16(p, segLen, false);
  p += 2;
  // "Exif\0\0"
  buf[p++] = 0x45;
  buf[p++] = 0x78;
  buf[p++] = 0x69;
  buf[p++] = 0x66;
  buf[p++] = 0x00;
  buf[p++] = 0x00;
  const tiffStart = p;
  // Byte order
  buf[p++] = littleEndian ? 0x49 : 0x4d;
  buf[p++] = littleEndian ? 0x49 : 0x4d;
  // TIFF magic 42
  view.setUint16(p, 42, littleEndian);
  p += 2;
  // IFD0 offset = 8
  view.setUint32(p, 8, littleEndian);
  p += 4;
  // Entry count = 1
  p = tiffStart + 8;
  view.setUint16(p, 1, littleEndian);
  p += 2;
  // Tag 0x0112 (Orientation), Type SHORT (3), Count 1, Value
  view.setUint16(p, 0x0112, littleEndian);
  view.setUint16(p + 2, 3, littleEndian);
  view.setUint32(p + 4, 1, littleEndian);
  view.setUint16(p + 8, orientation, littleEndian);
  p += 12;
  // Next IFD = 0
  view.setUint32(p, 0, littleEndian);
  p += 4;
  // EOI
  buf[p++] = 0xff;
  buf[p++] = 0xd9;
  return buf;
}

function makePhoto(id: string, overrides?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename: 'DSC_0333',
    displayFilename: 'DSC_0333.NEF',
    format: 'RAW',
    categoryIds: [],
    rejected: false,
    rating: 0,
    rotation: 0,
    fileSize: 28_000_000,
    lastModified: 1700000000000,
    thumbnailUrl: '',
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

test('computeBakedDimensions swaps axes for 90/270 and caps long edge to 420px without upscaling', () => {
  assert.equal(THUMB_MAX_LONG_EDGE, 420);
  assert.equal(THUMB_JPEG_QUALITY, 0.8);
  assert.equal(CURRENT_ORIENTATION_SCHEMA_VERSION, 3);

  const portraitFromLandscape = computeBakedDimensions(6016, 4016, 90, 420);
  assert.equal(portraitFromLandscape.swapAxes, true);
  assert.equal(portraitFromLandscape.height, 420);
  assert.equal(portraitFromLandscape.width, 280);

  const landscape = computeBakedDimensions(6016, 4016, 0, 420);
  assert.equal(landscape.swapAxes, false);
  assert.equal(landscape.width, 420);
  assert.equal(landscape.height, 280);

  const smallNoUpscale = computeBakedDimensions(320, 240, 270, 420);
  assert.equal(smallNoUpscale.width, 240);
  assert.equal(smallNoUpscale.height, 320);

  assert.equal(orientationTagToDegrees(6), 90);
  assert.equal(orientationTagToDegrees(8), 270);
  assert.equal(orientationTagToDegrees(3), 180);
  assert.equal(orientationTagToDegrees(1), 0);
});

test('readJpegExifOrientationTag parses both little-endian and big-endian APP1 TIFF tag 0x0112', () => {
  assert.equal(readJpegExifOrientationTag(buildMinimalExifJpeg(6, true)), 6);
  assert.equal(readJpegExifOrientationTag(buildMinimalExifJpeg(8, false)), 8);
  assert.equal(readJpegExifOrientationTag(buildMinimalExifJpeg(3, true)), 3);
  assert.equal(readJpegExifOrientationTag(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), 1);
});

test('pairFilesIntoAssets keeps same-basename RAW and JPG in DIFFERENT folders separate', () => {
  const assets = pairFilesIntoAssets([
    {
      name: 'DSC_0333.NEF',
      size: 30_000_000,
      lastModified: 1,
      diskPath: 'G:\\Wandering Flakes\\DSC_0333.NEF',
    },
    {
      name: 'DSC_0333.jpg',
      size: 5_000_000,
      lastModified: 2,
      diskPath: 'G:\\Wandering Flakes\\Roads and mountains\\JPEG\\DSC_0333.jpg',
    },
  ]);

  assert.equal(assets.length, 2);
  const raw = assets.find((a) => a.format === 'RAW');
  const jpg = assets.find((a) => a.format === 'JPG');
  assert.ok(raw, 'expected standalone RAW asset');
  assert.ok(jpg, 'expected standalone JPG asset');
  assert.equal(raw.displayFilename, 'DSC_0333.NEF');
  assert.equal(jpg.displayFilename, 'DSC_0333.jpg');
});

test('pairFilesIntoAssets still pairs same-basename RAW and JPG in the SAME folder', () => {
  const assets = pairFilesIntoAssets([
    {
      name: 'DSC_0444.NEF',
      size: 30_000_000,
      lastModified: 1,
      diskPath: 'G:\\Shoot\\Day1\\DSC_0444.NEF',
    },
    {
      name: 'DSC_0444.jpg',
      size: 4_000_000,
      lastModified: 2,
      diskPath: 'G:\\Shoot\\Day1\\DSC_0444.jpg',
    },
  ]);

  assert.equal(assets.length, 1);
  assert.equal(assets[0].format, 'RAW+JPG');
  assert.equal(assets[0].displayFilename, 'DSC_0444.NEF');
  assert.equal(assets[0].jpgFilename, 'DSC_0444.jpg');
});

test('reconcileResyncedSourcePhotos never merges cross-folder RAW+JPG or overwrites .NEF filename to .jpg', () => {
  const existing: PhotoAsset[] = [
    makePhoto('p_nef', {
      sourceId: 'src_root',
      format: 'RAW',
      displayFilename: 'DSC_0333.NEF',
      nefFilename: 'DSC_0333.NEF',
      filePath: 'G:\\Shoot\\DSC_0333.NEF',
      nefPath: 'G:\\Shoot\\DSC_0333.NEF',
      relativePath: 'DSC_0333.NEF',
    }),
  ];
  const fresh: PhotoAsset[] = [
    makePhoto('fresh_nef', {
      format: 'RAW',
      displayFilename: 'DSC_0333.NEF',
      nefFilename: 'DSC_0333.NEF',
      filePath: 'G:\\Shoot\\DSC_0333.NEF',
      nefPath: 'G:\\Shoot\\DSC_0333.NEF',
      relativePath: 'DSC_0333.NEF',
    }),
    makePhoto('fresh_jpg', {
      format: 'JPG',
      displayFilename: 'DSC_0333.jpg',
      jpgFilename: 'DSC_0333.jpg',
      filePath: 'G:\\Shoot\\JPEG\\DSC_0333.jpg',
      jpgPath: 'G:\\Shoot\\JPEG\\DSC_0333.jpg',
      relativePath: 'JPEG/DSC_0333.jpg',
    }),
  ];

  const res = reconcileResyncedSourcePhotos(existing, fresh, 'src_root', 'Shoot');
  assert.equal(res.nextPhotos.length, 2);
  const nefRec = res.nextPhotos.find((p) => p.id === 'p_nef');
  const jpgRec = res.nextPhotos.find((p) => p.jpgPath?.endsWith('DSC_0333.jpg'));
  assert.ok(nefRec);
  assert.ok(jpgRec);
  assert.equal(nefRec.format, 'RAW');
  assert.equal(nefRec.displayFilename, 'DSC_0333.NEF');
  assert.equal(jpgRec.format, 'JPG');
  assert.equal(jpgRec.displayFilename, 'DSC_0333.jpg');
});

test('repairCorruptedRawFilenames restores .NEF displayFilename on corrupted RAW records', () => {
  const photos: PhotoAsset[] = [
    makePhoto('corrupt', {
      format: 'RAW',
      displayFilename: 'DSC_0333.jpg',
      nefFilename: undefined,
      nefPath: 'G:\\Wandering Flakes\\DSC_0333.NEF',
    }),
    makePhoto('valid_jpg', {
      format: 'JPG',
      displayFilename: 'DSC_0334.jpg',
      nefPath: undefined,
      nefFilename: undefined,
      jpgPath: 'G:\\Wandering Flakes\\JPEG\\DSC_0334.jpg',
    }),
  ];

  const { photos: repaired, repairedCount } = repairCorruptedRawFilenames(photos);
  assert.equal(repairedCount, 1);
  assert.equal(repaired[0].displayFilename, 'DSC_0333.NEF');
  assert.equal(repaired[0].nefFilename, 'DSC_0333.NEF');
  assert.equal(repaired[0].rawExtension, 'NEF');
  assert.equal(repaired[1].displayFilename, 'DSC_0334.jpg');
});

test('matchesFileTypeFilter accurately separates standalone RAW, standalone JPG, and paired RAW+JPG', () => {
  const rawOnly = makePhoto('r', { format: 'RAW', displayFilename: 'A.NEF' });
  const jpgOnly = makePhoto('j', {
    format: 'JPG',
    displayFilename: 'B.jpg',
    jpgFilename: 'B.jpg',
    jpgPath: 'G:\\Shoot\\B.jpg',
  });
  const paired = makePhoto('rj', {
    format: 'RAW+JPG',
    displayFilename: 'C.NEF',
    nefFilename: 'C.NEF',
    jpgFilename: 'C.jpg',
    jpgPath: 'G:\\Shoot\\C.jpg',
  });

  assert.equal(matchesFileTypeFilter(rawOnly, { kind: 'raw' }), true);
  assert.equal(matchesFileTypeFilter(rawOnly, { kind: 'jpeg' }), false);

  assert.equal(matchesFileTypeFilter(jpgOnly, { kind: 'raw' }), false);
  assert.equal(matchesFileTypeFilter(jpgOnly, { kind: 'jpeg' }), true);

  assert.equal(matchesFileTypeFilter(paired, { kind: 'raw' }), true);
  assert.equal(matchesFileTypeFilter(paired, { kind: 'jpeg' }), true);
});
