import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_ORIENTATION_SCHEMA_VERSION,
  exifTagToDegrees,
  markLegacyOrientationPhotos,
  orientationNeedsMigration,
  resolveSafePhotoRotation,
} from './orientationMigration';
import { LIBRAW_IDLE_TERMINATE_MS, terminateLibRawWorkerNow } from './rawConverter';
import { FULL_RES_CACHE_LIMIT } from './rawPreviewCache';
import {
  applyLumiRawProjectToPhotos,
  parseLumiRawProject,
  serializeLumiRawProject,
} from './projectFile';
import { PhotoAsset, StudioProject } from '../types/studio';

function makePhoto(id: string, basename: string, overrides?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename,
    displayFilename: `${basename}.NEF`,
    format: 'NEF',
    categoryIds: [],
    rejected: false,
    rotation: 0,
    rating: 0,
    fileSize: 28_000_000,
    lastModified: 1700000000000,
    exif: {
      camera: 'Nikon Z6 II',
      lens: '50mm f/1.8',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250',
      iso: 200,
      dimensions: '6000 × 4000',
    },
    thumbnailUrl: `blob:thumb-${id}`,
    fullResUrl: `blob:full-${id}`,
    ...overrides,
  };
}

test('LibRaw WASM worker pool exposes 15s idle termination and safe immediate dispose', () => {
  assert.equal(LIBRAW_IDLE_TERMINATE_MS, 15_000);
  assert.equal(terminateLibRawWorkerNow(), false);
  assert.equal(FULL_RES_CACHE_LIMIT, 5);
});

test('orientationMigration flags legacy v1/v2 records and unverified exifOrientation without touching samples', () => {
  assert.equal(CURRENT_ORIENTATION_SCHEMA_VERSION, 3);

  // Sample photos are ignored
  assert.equal(orientationNeedsMigration({ isSample: true }), false);

  // Missing schema version defaults to legacy v1
  assert.equal(orientationNeedsMigration({}), true);
  assert.equal(orientationNeedsMigration({ orientationSchemaVersion: 1, exifOrientation: 6 }), true);
  assert.equal(orientationNeedsMigration({ orientationSchemaVersion: 2, exifOrientation: 6 }), true);

  // Schema v3 without valid exifOrientation tag still needs verification
  assert.equal(orientationNeedsMigration({ orientationSchemaVersion: 3 }), true);
  assert.equal(orientationNeedsMigration({ orientationSchemaVersion: 3, exifOrientation: 0 }), true);

  // Schema v3 with valid EXIF orientation tag (1..8) is verified
  assert.equal(orientationNeedsMigration({ orientationSchemaVersion: 3, exifOrientation: 6 }), false);

  // Project-level schema v3 satisfies photos with verified tag, not missing tag
  assert.equal(orientationNeedsMigration({ exifOrientation: 1 }, 3), false);
  assert.equal(orientationNeedsMigration({ exifOrientation: 1 }, 2), true);
  assert.equal(orientationNeedsMigration({ exifOrientation: 1 }, 1), true);
});

test('resolveSafePhotoRotation prevents double-rotation when image carries EXIF orientation', () => {
  assert.equal(exifTagToDegrees(6), 90);
  assert.equal(exifTagToDegrees(8), 270);
  assert.equal(exifTagToDegrees(3), 180);
  assert.equal(exifTagToDegrees(1), 0);

  // When image-orientation: from-image handles EXIF automatically, do NOT re-apply 90°
  assert.equal(
    resolveSafePhotoRotation({
      existingRotation: 0,
      hasSavedUserRotation: false,
      exifOrientationDegrees: 90,
      imageHasExifOrientation: true,
    }),
    0
  );

  // Explicit user manual rotation is always preserved
  assert.equal(
    resolveSafePhotoRotation({
      existingRotation: 270,
      hasSavedUserRotation: true,
      exifOrientationDegrees: 90,
      imageHasExifOrientation: true,
    }),
    270
  );

  // If image lacks EXIF tag, apply fallback degrees
  assert.equal(
    resolveSafePhotoRotation({
      existingRotation: 0,
      hasSavedUserRotation: false,
      exifOrientationDegrees: 90,
      imageHasExifOrientation: false,
    }),
    90
  );
});

test('markLegacyOrientationPhotos flags only unverified/legacy photos', () => {
  const verified = makePhoto('p1', 'DSC_001', {
    orientationSchemaVersion: 3,
    exifOrientation: 6,
  });
  const legacy = makePhoto('p2', 'DSC_002', {
    orientationSchemaVersion: 2,
    rotation: 90,
  });
  const { photos, migratedCount } = markLegacyOrientationPhotos([verified, legacy], 1);
  assert.equal(migratedCount, 1);
  assert.equal(photos[0].needsOrientationRefresh, undefined);
  assert.equal(photos[1].needsOrientationRefresh, true);
});

test('.lumiraw project serialization persists orientationSchemaVersion v3 and flags legacy v1/v2 on apply', () => {
  const proj: StudioProject = {
    id: 'proj_1',
    name: 'Portrait Shoot',
    folderName: 'Portraits',
    categories: [],
    photos: [
      makePhoto('p1', 'DSC_100', {
        exifOrientation: 6,
        orientationSchemaVersion: 3,
      }),
    ],
    contactSheetCrops: {},
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    filterMode: 'all',
    viewMode: 'split',
    focusedPhotoId: 'p1',
    createdAt: 1,
    updatedAt: 2,
  };

  const serialized = serializeLumiRawProject(proj);
  assert.equal(serialized.project.orientationSchemaVersion, 3);
  assert.equal(serialized.photos.DSC_100.exifOrientation, 6);
  assert.equal(serialized.photos.DSC_100.orientationSchemaVersion, 3);

  const parsed = parseLumiRawProject(serialized);
  assert.ok(parsed);
  assert.equal(parsed.project.orientationSchemaVersion, 3);

  // Legacy v1 file without orientationSchemaVersion flags photos for orientation refresh
  const legacyFile = parseLumiRawProject({
    format: 'lumiraw-project',
    version: 1,
    savedAt: '2026-01-01T00:00:00.000Z',
    project: { id: 'old', name: 'Old Shoot', folderName: 'Old', createdAt: 1, updatedAt: 1 },
    sources: [],
    categories: [],
    contactSheetCrops: {},
    photos: {
      DSC_100: {
        categoryIds: [],
        rejected: false,
        rating: 0,
        rotation: 90,
      },
    },
  });
  assert.ok(legacyFile);
  const applied = applyLumiRawProjectToPhotos(legacyFile, [makePhoto('p1', 'DSC_100')]);
  assert.equal(applied[0].needsOrientationRefresh, true);
});
