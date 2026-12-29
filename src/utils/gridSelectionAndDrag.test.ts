import assert from 'node:assert/strict';
import test from 'node:test';
import { PhotoAsset, StudioProject } from '../types/studio';
import {
  addCategoryToPhotos,
  clearActiveDraggedPhotoIds,
  computeMarqueeRect,
  copyPhotosIntoTargetProject,
  decodeDraggedPhotoIds,
  encodeDraggedPhotoIds,
  findIntersectingPhotoIds,
  hasPhotoDragPayload,
  isMarqueeThresholdMet,
  mergeMarqueeSelection,
  resetAllDragFlagsForTest,
  setActiveDraggedPhotoIds,
} from './gridSelectionAndDrag';

function makePhoto(id: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.NEF`,
    format: 'RAW',
    fileSize: 20_000_000,
    lastModified: 1_700_000_000_000,
    thumbnailUrl: '',
    categoryIds: overrides.categoryIds ?? [],
    rejected: false,
    rating: 0,
    rotation: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm f/1.2',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250s',
      iso: 100,
      dimensions: '8256x5504',
    },
    ...overrides,
  };
}

test('computeMarqueeRect normalizes reverse drags and checks threshold', () => {
  const rect = computeMarqueeRect(200, 300, 80, 120);
  assert.deepEqual(rect, {
    left: 80,
    top: 120,
    right: 200,
    bottom: 300,
    width: 120,
    height: 180,
  });
  assert.equal(isMarqueeThresholdMet(rect), true);
  assert.equal(
    isMarqueeThresholdMet(computeMarqueeRect(10, 10, 12, 13), 6),
    false
  );
});

test('findIntersectingPhotoIds selects cards intersecting box across rows', () => {
  const photos = Array.from({ length: 9 }, (_, i) => makePhoto(`p${i}`));
  // 3 cols, padding 16, gap 12, usable 600 (200px wide each), cardHeight 180, rowHeight 192
  const hits = findIntersectingPhotoIds({
    photos,
    box: computeMarqueeRect(220, 40, 460, 260),
    cols: 3,
    padding: 16,
    gap: 12,
    usableForCards: 600,
    rowHeight: 192,
    cardHeight: 180,
  });
  assert.deepEqual(hits, ['p1', 'p2', 'p4', 'p5']);
});

test('mergeMarqueeSelection replaces or unions with additive flag', () => {
  const base = new Set(['p0', 'p1']);
  assert.deepEqual(
    Array.from(mergeMarqueeSelection(base, ['p2', 'p3'], false)),
    ['p2', 'p3']
  );
  assert.deepEqual(
    Array.from(mergeMarqueeSelection(base, ['p1', 'p2'], true)).sort(),
    ['p0', 'p1', 'p2']
  );
});

test('encodeDraggedPhotoIds deduplicates and omits empty values', () => {
  assert.equal(encodeDraggedPhotoIds(['a', 'b', 'a', '']), '["a","b"]');
});

test('addCategoryToPhotos is strictly additive and does not remove existing tags', () => {
  const photos = [
    makePhoto('p1', { categoryIds: ['cat_ali'] }),
    makePhoto('p2', { categoryIds: [] }),
    makePhoto('p3', { categoryIds: ['cat_sara'] }),
  ];
  const res = addCategoryToPhotos(photos, ['p1', 'p2'], 'cat_ali');
  assert.equal(res.addedCount, 1);
  assert.deepEqual(res.updatedPhotos[0].categoryIds, ['cat_ali']);
  assert.deepEqual(res.updatedPhotos[1].categoryIds, ['cat_ali']);
  assert.deepEqual(res.updatedPhotos[2].categoryIds, ['cat_sara']);
});

test('copyPhotosIntoTargetProject copies photos into a dedicated source with deduping', () => {
  const target: StudioProject = {
    id: 'proj_2',
    name: 'Project 2',
    folderName: 'P2',
    sources: [],
    categories: [],
    photos: [makePhoto('DSC_001', { sourceId: 'src_existing', sourceLabel: 'Existing' })],
    contactSheetCrops: {},
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    filterMode: 'all',
    viewMode: 'split',
    focusedPhotoId: 'DSC_001',
    createdAt: 1,
    updatedAt: 1,
  };
  const incoming = [
    makePhoto('DSC_001', { fileSize: 25_000_000 }),
    makePhoto('DSC_002', { fileSize: 22_000_000 }),
  ];

  const first = copyPhotosIntoTargetProject(target, incoming, 'proj_1', 'Shoot 1');
  assert.equal(first.addedCount, 2);
  assert.equal(first.nextProject.photos.length, 3);
  assert.equal(first.nextProject.sources?.length, 1);
  assert.equal(first.nextProject.sources?.[0].name, 'From Shoot 1');
  assert.equal(first.nextProject.sources?.[0].photoCount, 2);

  // Re-dropping the exact same files skips duplicates cleanly
  const second = copyPhotosIntoTargetProject(
    first.nextProject,
    incoming,
    'proj_1',
    'Shoot 1'
  );
  assert.equal(second.addedCount, 0);
  assert.equal(second.skippedDuplicates, 2);
  assert.equal(second.nextProject.photos.length, 3);
});

test('hasPhotoDragPayload and decodeDraggedPhotoIds use in-memory cache when dataTransfer has no custom MIME (Electron native drag)', () => {
  resetAllDragFlagsForTest();
  const emptyDt = {
    types: ['Files'],
    getData: () => '',
  } as unknown as DataTransfer;

  assert.equal(hasPhotoDragPayload(emptyDt), false);
  assert.deepEqual(decodeDraggedPhotoIds(emptyDt), []);

  setActiveDraggedPhotoIds(['p1', 'p2', 'p1']);
  assert.equal(hasPhotoDragPayload(null), true);
  assert.equal(hasPhotoDragPayload(emptyDt), true);
  assert.deepEqual(decodeDraggedPhotoIds(emptyDt), ['p1', 'p2']);
  assert.deepEqual(decodeDraggedPhotoIds(null), ['p1', 'p2']);

  clearActiveDraggedPhotoIds(0);
  assert.equal(hasPhotoDragPayload(emptyDt), false);
  assert.deepEqual(decodeDraggedPhotoIds(emptyDt), []);
});
