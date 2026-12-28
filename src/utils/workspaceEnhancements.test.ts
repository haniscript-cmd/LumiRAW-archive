import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJustifiedLayout,
  clampGridColumns,
  computeGlobalSearchResults,
  findIntersectingRectItems,
  getJustifiedTargetRowHeight,
  getListRowHeight,
  MAX_JUSTIFIED_ASPECT,
  MIN_JUSTIFIED_ASPECT,
  parseClampedAspectRatio,
  sortPhotosForGrid,
} from './workspaceEnhancements';
import { Category, PhotoAsset, StudioProject } from '../types/studio';

function makePhoto(id: string, filename: string, opts?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename: filename.replace(/\.[^.]+$/, ''),
    displayFilename: filename,
    format: 'RAW+JPG',
    fileSize: 1024,
    lastModified: 1700000000000,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Canon R5',
      lens: '85mm',
      focalLength: '85mm',
      aperture: 'f/1.4',
      shutterSpeed: '1/500s',
      iso: 100,
      dimensions: '6000 × 4000',
    },
    ...opts,
  };
}

test('parseClampedAspectRatio preserves 16:9 and 9:16 and clamps extreme ratios', () => {
  assert.ok(Math.abs(parseClampedAspectRatio('1920 × 1080', 0) - 16 / 9) < 0.001);
  assert.ok(Math.abs(parseClampedAspectRatio('1080 × 1920', 0) - 9 / 16) < 0.001);
  assert.equal(parseClampedAspectRatio('8000 × 1000', 0), MAX_JUSTIFIED_ASPECT);
  assert.equal(parseClampedAspectRatio('1000 × 8000', 0), MIN_JUSTIFIED_ASPECT);
  // 90° rotation flips landscape 3:2 into portrait 2:3
  assert.ok(Math.abs(parseClampedAspectRatio('6000 × 4000', 90) - 2 / 3) < 0.001);
});

test('column sizing helpers clamp 1..10 and decrease monotonically', () => {
  assert.equal(clampGridColumns(0), 1);
  assert.equal(clampGridColumns(15), 10);
  assert.ok(getJustifiedTargetRowHeight(1) > getJustifiedTargetRowHeight(3));
  assert.ok(getJustifiedTargetRowHeight(3) > getJustifiedTargetRowHeight(10));
  assert.ok(getListRowHeight(1) > getListRowHeight(5));
  assert.ok(getListRowHeight(5) > getListRowHeight(10));
});

test('buildJustifiedLayout packs mixed-aspect photos flush to row edges', () => {
  const photos = [
    makePhoto('p1', 'A.JPG', { exif: { ...makePhoto('x', 'x').exif, dimensions: '6000 × 4000' } }),
    makePhoto('p2', 'B.JPG', { exif: { ...makePhoto('x', 'x').exif, dimensions: '4000 × 6000' } }),
    makePhoto('p3', 'C.JPG', { exif: { ...makePhoto('x', 'x').exif, dimensions: '6000 × 4000' } }),
    makePhoto('p4', 'D.JPG', { exif: { ...makePhoto('x', 'x').exif, dimensions: '4000 × 4000' } }),
  ];
  const layout = buildJustifiedLayout({
    photos,
    containerWidth: 900,
    targetRowHeight: 220,
    gap: 6,
    padding: 10,
  });
  assert.equal(layout.items.length, 4);
  assert.ok(layout.totalHeight > 0);
  // Verify hit testing detects first item accurately
  const hits = findIntersectingRectItems(layout.items, {
    left: 12,
    top: 12,
    right: 60,
    bottom: 60,
  });
  assert.deepEqual(hits, ['p1']);
});

test('sortPhotosForGrid sorts naturally by filename, date, and primary tag', () => {
  const cats: Category[] = [
    { id: 'c_z', name: 'Zara', color: '#fff', createdAt: 1 },
    { id: 'c_a', name: 'Ali', color: '#000', createdAt: 2 },
  ];
  const photos = [
    makePhoto('1', 'DSC_10.NEF', { lastModified: 300, categoryIds: ['c_z'] }),
    makePhoto('2', 'DSC_2.NEF', { lastModified: 100, categoryIds: ['c_a'] }),
    makePhoto('3', 'DSC_1.NEF', { lastModified: 200, categoryIds: [] }),
  ];
  assert.deepEqual(
    sortPhotosForGrid(photos, cats, 'filename', 'asc').map((p) => p.id),
    ['3', '2', '1']
  );
  assert.deepEqual(
    sortPhotosForGrid(photos, cats, 'date', 'desc').map((p) => p.id),
    ['1', '3', '2']
  );
  // In asc tag sort, untagged goes last
  assert.deepEqual(
    sortPhotosForGrid(photos, cats, 'tag', 'asc').map((p) => p.id),
    ['2', '1', '3']
  );
});

test('computeGlobalSearchResults searches across projects, photos, and tags with filters', () => {
  const catsA: Category[] = [{ id: 'c1', name: 'Sara', color: '#3b82f6', createdAt: 1 }];
  const catsB: Category[] = [{ id: 'c2', name: 'Sara Studio', color: '#10b981', createdAt: 2 }];
  const projects: StudioProject[] = [
    {
      id: 'proj_a',
      name: 'Milan Shoot',
      folderName: 'Milan',
      categories: catsA,
      photos: [makePhoto('pa1', 'SARA_001.CR3', { categoryIds: ['c1'] })],
      sources: [],
      focusedPhotoId: 'pa1',
      selectedCategoryIds: [],
      excludedCategoryIds: [],
      filterMode: 'all',
      viewMode: 'grid',
      contactSheetCrops: {},
      slideOverrides: {},
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'proj_b',
      name: 'Sara Editorial',
      folderName: 'Sara',
      categories: catsB,
      photos: [makePhoto('pb1', 'DSC_900.NEF', { categoryIds: ['c2'] })],
      sources: [],
      focusedPhotoId: 'pb1',
      selectedCategoryIds: [],
      excludedCategoryIds: [],
      filterMode: 'all',
      viewMode: 'grid',
      contactSheetCrops: {},
      slideOverrides: {},
      createdAt: 2,
      updatedAt: 2,
    },
  ];

  const all = computeGlobalSearchResults(projects, 'proj_a', 'sara', 'all');
  assert.equal(all.projects.length, 1);
  assert.equal(all.projects[0].project.id, 'proj_b');
  assert.equal(all.photos.length, 2);
  assert.equal(all.tags.length, 2);

  const onlyTags = computeGlobalSearchResults(projects, 'proj_a', 'sara', 'tags');
  assert.equal(onlyTags.projects.length, 0);
  assert.equal(onlyTags.photos.length, 0);
  assert.equal(onlyTags.tags.length, 2);
});

test('sortPhotosForGrid handles 2000 photos quickly and preserves natural order', () => {
  const cats: Category[] = [
    { id: 'c1', name: 'Amin', color: '#f59e0b', createdAt: 1 },
    { id: 'c2', name: 'Sara', color: '#3b82f6', createdAt: 2 },
  ];
  const photos: PhotoAsset[] = Array.from({ length: 2000 }, (_, i) =>
    makePhoto(`p_${i}`, `DSC_${2000 - i}.NEF`, {
      lastModified: 1700000000000 + i * 1000,
      categoryIds: i % 3 === 0 ? ['c2'] : i % 3 === 1 ? ['c1'] : [],
    })
  );
  const t0 = performance.now();
  const byName = sortPhotosForGrid(photos, cats, 'filename', 'asc');
  const byDate = sortPhotosForGrid(photos, cats, 'date', 'desc');
  const byTag = sortPhotosForGrid(photos, cats, 'tag', 'asc');
  const elapsedMs = performance.now() - t0;

  assert.equal(byName[0].displayFilename, 'DSC_1.NEF');
  assert.equal(byName[1999].displayFilename, 'DSC_2000.NEF');
  assert.equal(byDate[0].id, 'p_1999');
  assert.equal(byTag[0].categoryIds[0], 'c1');
  assert.equal(byTag[1999].categoryIds.length, 0);
  assert.ok(elapsedMs < 500, `Expected 3x 2000-photo sorts under 500ms, got ${elapsedMs.toFixed(1)}ms`);
});

test('isCrossOriginIframePickerError catches SecurityError and subframe picker blocks', async () => {
  const { isCrossOriginIframePickerError } = await import('./folderOpener');
  assert.equal(
    isCrossOriginIframePickerError({ name: 'SecurityError', message: 'Blocked' }),
    true
  );
  assert.equal(
    isCrossOriginIframePickerError(
      new Error("Failed to execute 'showDirectoryPicker' on 'Window': Cross origin sub frames aren't allowed to show a file picker.")
    ),
    true
  );
  assert.equal(
    isCrossOriginIframePickerError({ name: 'AbortError', message: 'The user aborted a request.' }),
    false
  );
});

