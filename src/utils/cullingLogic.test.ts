import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLargestJpegFromBuffer,
  buildSyntheticNefBuffer,
  readTiffOrientationDegrees,
  readBinaryExifSummary,
} from './nefExtractor';
import {
  pairFilesIntoAssets,
  getCategoryQuickKey,
  resolveCategoryByQuickKey,
  toggleCategoryOnPhotos,
  computeFilteredPhotos,
  computeNextFocusAfterFilteredChange,
  computeNextSelection,
  buildContactSheetPages,
  buildOrganizerTransferPlan,
  isCopyOnlyCategoryName,
  deletePhotosFromCatalog,
  rotatePhotos,
  normalizeShortcutKey,
  findOptimalGridPresetForCount,
  removePhotoFromSlideOverride,
  removeMultiplePhotosFromSlideOverride,
  swapPhotosBetweenSlides,
  applyGridPresetToSlideOverride,
  applySmartGridSingleSlide,
  applySmartGridGlobal,
  extractSelectedCellsToSmartSlide,
  findOptimalSmartLayoutForPhotos,
  reorderCategories,
  toggleSlideExportSelection,
  sortCategoriesForDisplay,
  rankCategoriesForQuickViews,
  rankCategoriesForRapidHold,
  filterCategoriesByPrefix,
  resolveNonCollidingFilename,
  ASPECT_RATIO_PRESETS,
  DEFAULT_EXPORT_RESOLUTION_INDEX,
  EXPORT_RESOLUTION_STEPS,
  GRID_PRESETS,
  scalePresetToResolution,
} from './cullingLogic';
import {
  generateCompilerPackageZipBytes,
  generateDirectZipCompilerBatchScript,
  generatePortableSingleFileHtml,
} from './exeBuilderGenerator';
import { Category } from '../types/studio';

test('extractLargestJpegFromBuffer extracts the largest embedded JPEG from a Nikon .NEF binary buffer', () => {
  // Construct a small 22-byte thumbnail JPEG and a larger 256-byte full preview JPEG
  const smallThumb = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]);

  const fullJpeg = new Uint8Array(256);
  fullJpeg[0] = 0xff;
  fullJpeg[1] = 0xd8;
  fullJpeg[2] = 0xff;
  fullJpeg[3] = 0xe1; // APP1 marker
  fullJpeg[4] = 0x00;
  fullJpeg[5] = 0x10; // 16-byte APP1 header
  // Start of Scan (0xFF 0xDA) at offset 20
  fullJpeg[20] = 0xff;
  fullJpeg[21] = 0xda;
  fullJpeg[22] = 0x00;
  fullJpeg[23] = 0x08;
  // Fill body with non-marker bytes
  for (let i = 24; i < 254; i++) {
    fullJpeg[i] = 0x42;
  }
  fullJpeg[254] = 0xff;
  fullJpeg[255] = 0xd9; // EOI

  const nefBuffer = buildSyntheticNefBuffer(fullJpeg, smallThumb, 1, {
    camera: 'Nikon Z9',
    focalMm: 85,
    fNumber: 1.4,
    shutterDenom: 2000,
    iso: 200,
  });
  const extracted = extractLargestJpegFromBuffer(nefBuffer);

  assert.ok(extracted, 'Expected embedded JPEG extraction result');
  assert.equal(extracted.isTiffHeader, true);
  assert.equal(extracted.segmentsFound, 2);
  assert.equal(extracted.byteLength, 256);
  assert.equal(extracted.jpegBytes[0], 0xff);
  assert.equal(extracted.jpegBytes[1], 0xd8);
  assert.equal(extracted.jpegBytes[254], 0xff);
  assert.equal(extracted.jpegBytes[255], 0xd9);

  // Verify zero-overhead EXIF extraction from the same synthetic NEF buffer
  const exif = readBinaryExifSummary(new Uint8Array(nefBuffer));
  assert.equal(exif.camera, 'Nikon Z9');
  assert.equal(exif.focalLength, '85mm');
  assert.equal(exif.aperture, 'f/1.4');
  assert.equal(exif.shutterSpeed, '1/2000s');
  assert.equal(exif.iso, 200);
});

test('readTiffOrientationDegrees parses vertical EXIF Orientation 0x0112 (6 = 90 deg CW, 8 = 270 deg CW)', () => {
  // Construct minimal Little-Endian TIFF header with 1 IFD entry: tag 0x0112 = 6 (90° CW portrait)
  const buf = new Uint8Array(32);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49; // 'I'
  buf[1] = 0x49; // 'I'
  view.setUint16(2, 42, true); // TIFF magic
  view.setUint32(4, 8, true); // IFD0 offset = 8
  view.setUint16(8, 1, true); // 1 IFD entry
  view.setUint16(10, 0x0112, true); // Orientation tag
  view.setUint16(12, 3, true); // SHORT
  view.setUint32(14, 1, true); // count = 1
  view.setUint16(18, 6, true); // value = 6 (90° CW vertical portrait)

  assert.equal(readTiffOrientationDegrees(buf), 90);

  // Set value = 8 (270° CW vertical portrait)
  view.setUint16(18, 8, true);
  assert.equal(readTiffOrientationDegrees(buf), 270);
});

test('rotatePhotos rotates selected photos by +90 (E) and -90 (Q) degrees normalized to 0/90/180/270', () => {
  const initial = pairFilesIntoAssets([
    { name: 'DSC_001.NEF', size: 100, lastModified: 1 },
    { name: 'DSC_002.NEF', size: 100, lastModified: 2 },
  ]);

  assert.equal(initial[0].rotation, 0);

  // Rotate first photo Counter-Clockwise (-90° via Q) -> 270°
  const step1 = rotatePhotos(initial, [initial[0].id], -90);
  assert.equal(step1[0].rotation, 270);
  assert.equal(step1[1].rotation, 0);

  // Rotate first photo Clockwise (+90° via E) -> back to 0°
  const step2 = rotatePhotos(step1, [initial[0].id], 90);
  assert.equal(step2[0].rotation, 0);

  // Rotate both photos Clockwise (+90° via E) -> 90°
  const step3 = rotatePhotos(step2, [initial[0].id, initial[1].id], 90);
  assert.equal(step3[0].rotation, 90);
  assert.equal(step3[1].rotation, 90);
});

test('pairFilesIntoAssets pairs matching RAW (.NEF, .CR3, .CR2, .ARW, .RAF, .DNG) and .JPG basenames and keeps standalone files', () => {
  const entries = [
    { name: 'DSC_4821.NEF', size: 26_000_000, lastModified: 1000 },
    { name: 'DSC_4821.JPG', size: 8_500_000, lastModified: 1000 },
    { name: 'DSC_4822.NEF', size: 27_200_000, lastModified: 2000 },
    { name: 'DSC_4823.jpg', size: 7_100_000, lastModified: 3000 },
    { name: 'IMG_9001.CR3', size: 32_000_000, lastModified: 4000 },
    { name: 'IMG_9001.JPG', size: 9_000_000, lastModified: 4000 },
    { name: 'DSC0100.ARW', size: 42_000_000, lastModified: 5000 },
    { name: 'DSCF200.RAF', size: 55_000_000, lastModified: 6000 },
    { name: 'L1000400.DNG', size: 48_000_000, lastModified: 7000 },
  ];

  const assets = pairFilesIntoAssets(entries);
  assert.equal(assets.length, 7);

  const byBase = Object.fromEntries(assets.map((a) => [a.basename, a]));
  assert.equal(byBase['DSC_4821'].format, 'RAW+JPG');
  assert.equal(byBase['DSC_4821'].rawExtension, 'NEF');
  assert.equal(byBase['DSC_4821'].displayFilename, 'DSC_4821.NEF');
  assert.equal(byBase['DSC_4821'].fileSize, 34_500_000);

  assert.equal(byBase['DSC_4822'].format, 'RAW');
  assert.equal(byBase['DSC_4822'].rawExtension, 'NEF');

  assert.equal(byBase['DSC_4823'].format, 'JPG');

  assert.equal(byBase['IMG_9001'].format, 'RAW+JPG');
  assert.equal(byBase['IMG_9001'].rawExtension, 'CR3');
  assert.equal(byBase['IMG_9001'].displayFilename, 'IMG_9001.CR3');

  assert.equal(byBase['DSC0100'].format, 'RAW');
  assert.equal(byBase['DSC0100'].rawExtension, 'ARW');

  assert.equal(byBase['DSCF200'].format, 'RAW');
  assert.equal(byBase['DSCF200'].rawExtension, 'RAF');

  assert.equal(byBase['L1000400'].format, 'RAW');
  assert.equal(byBase['L1000400'].rawExtension, 'DNG');

  // Verify computeFilteredPhotos with 'RAW' filter matches all 6 assets containing RAW files (.NEF, .CR3, .ARW, .RAF, .DNG)
  const rawAssets = computeFilteredPhotos(assets, 'all', [], 'RAW');
  assert.equal(rawAssets.length, 6);
  const pairedAssets = computeFilteredPhotos(assets, 'all', [], 'RAW+JPG');
  assert.equal(pairedAssets.length, 2);
});

test('getCategoryQuickKey and resolveCategoryByQuickKey handle 1..9, 0 and bank switching', () => {
  const categories: Category[] = Array.from({ length: 12 }, (_, i) => ({
    id: `cat_${i + 1}`,
    name: `Person ${i + 1}`,
    color: '#F59E0B',
    createdAt: i,
  }));

  assert.equal(getCategoryQuickKey(0, 0), '1');
  assert.equal(getCategoryQuickKey(8, 0), '9');
  assert.equal(getCategoryQuickKey(9, 0), '0');
  assert.equal(getCategoryQuickKey(10, 0), null);
  assert.equal(getCategoryQuickKey(10, 1), '1');

  assert.equal(resolveCategoryByQuickKey('1', categories, 0)?.id, 'cat_1');
  assert.equal(resolveCategoryByQuickKey('0', categories, 0)?.id, 'cat_10');
  assert.equal(resolveCategoryByQuickKey('2', categories, 1)?.id, 'cat_12');
});

test('toggleCategoryOnPhotos adds category when missing and removes when all selected have it', () => {
  const initial = pairFilesIntoAssets([
    { name: 'DSC_001.NEF', size: 100, lastModified: 1 },
    { name: 'DSC_002.NEF', size: 100, lastModified: 2 },
  ]);

  const firstId = initial[0].id;
  const secondId = initial[1].id;

  const step1 = toggleCategoryOnPhotos(initial, [firstId], 'ali');
  assert.equal(step1.added, true);
  assert.deepEqual(step1.updatedPhotos[0].categoryIds, ['ali']);

  const step2 = toggleCategoryOnPhotos(step1.updatedPhotos, [firstId, secondId], 'ali');
  assert.equal(step2.added, true);
  assert.deepEqual(step2.updatedPhotos[0].categoryIds, ['ali']);
  assert.deepEqual(step2.updatedPhotos[1].categoryIds, ['ali']);

  const step3 = toggleCategoryOnPhotos(step2.updatedPhotos, [firstId, secondId], 'ali');
  assert.equal(step3.added, false);
  assert.deepEqual(step3.updatedPhotos[0].categoryIds, []);
  assert.deepEqual(step3.updatedPhotos[1].categoryIds, []);
});

test('computeFilteredPhotos filters by mode, multi-select categories, excludedCategoryIds, format, and search', () => {
  const assets = pairFilesIntoAssets([
    { name: 'DSC_101.NEF', size: 100, lastModified: 1 },
    { name: 'DSC_102.JPG', size: 100, lastModified: 2 },
    { name: 'DSC_103.NEF', size: 100, lastModified: 3 },
    { name: 'DSC_104.NEF', size: 100, lastModified: 4 },
  ]);
  assets[0].categoryIds = ['ali'];
  assets[1].categoryIds = [];
  assets[2].rejected = true;
  assets[3].categoryIds = ['ali', 'sara'];

  assert.equal(computeFilteredPhotos(assets, 'all', []).length, 3);
  assert.equal(computeFilteredPhotos(assets, 'untagged', []).length, 1);
  assert.equal(computeFilteredPhotos(assets, 'tagged', []).length, 2);
  assert.equal(computeFilteredPhotos(assets, 'rejected', []).length, 1);
  assert.equal(computeFilteredPhotos(assets, 'all', ['ali']).length, 2);
  // Exclude 'sara' while filtering 'ali' -> only DSC_101 remains
  assert.equal(computeFilteredPhotos(assets, 'all', ['ali'], 'ALL', '', ['sara']).length, 1);
  assert.equal(computeFilteredPhotos(assets, 'all', [], 'JPG').length, 1);
  assert.equal(computeFilteredPhotos(assets, 'all', [], 'ALL', '102').length, 1);
});

test('computeNextFocusAfterFilteredChange advances to the next photo in a filtered category instead of jumping back to index 0', () => {
  const prevFiltered = pairFilesIntoAssets([
    { name: 'DSC_201.NEF', size: 100, lastModified: 1 },
    { name: 'DSC_202.NEF', size: 100, lastModified: 2 },
    { name: 'DSC_203.NEF', size: 100, lastModified: 3 },
    { name: 'DSC_204.NEF', size: 100, lastModified: 4 },
  ]);
  // Suppose the user is focused on index 2 (DSC_203) and untags it so it disappears from nextFiltered
  const nextFiltered = [prevFiltered[0], prevFiltered[1], prevFiltered[3]];
  const nextId = computeNextFocusAfterFilteredChange(prevFiltered, nextFiltered, prevFiltered[2].id);
  // Must continue at DSC_204 (index 2 in nextFiltered), NOT jump back to DSC_201 (index 0)
  assert.equal(nextId, prevFiltered[3].id);
});

test('computeNextSelection supports single, ctrl-toggle, and shift-range selection', () => {
  const assets = pairFilesIntoAssets([
    { name: 'DSC_1.NEF', size: 1, lastModified: 1 },
    { name: 'DSC_2.NEF', size: 1, lastModified: 2 },
    { name: 'DSC_3.NEF', size: 1, lastModified: 3 },
    { name: 'DSC_4.NEF', size: 1, lastModified: 4 },
  ]);

  const sel1 = computeNextSelection(assets, new Set(), null, assets[0].id, {});
  assert.equal(sel1.selectedIds.size, 1);

  const selRange = computeNextSelection(
    assets,
    sel1.selectedIds,
    sel1.anchorId,
    assets[2].id,
    { shiftKey: true }
  );
  assert.equal(selRange.selectedIds.size, 3);
  assert.ok(selRange.selectedIds.has(assets[1].id));

  // Ctrl-click deselects individual items, including the last remaining selected item
  const afterRemove1 = computeNextSelection(
    assets,
    sel1.selectedIds,
    sel1.anchorId,
    assets[0].id,
    { ctrlKey: true }
  );
  assert.equal(afterRemove1.selectedIds.size, 0);

  const afterRemoveMid = computeNextSelection(
    assets,
    selRange.selectedIds,
    selRange.anchorId,
    assets[1].id,
    { ctrlKey: true }
  );
  assert.equal(afterRemoveMid.selectedIds.size, 2);
  assert.ok(!afterRemoveMid.selectedIds.has(assets[1].id));
});

test('buildContactSheetPages chunks category photos into 9-grid sheets and buildOrganizerTransferPlan handles multi-category move safely', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
    { id: 'c_sara', name: 'Sara', color: '#3B82F6', createdAt: 2 },
  ];

  const entries = Array.from({ length: 11 }, (_, i) => ({
    name: `DSC_${5000 + i}.NEF`,
    size: 25_000_000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p, idx) => {
    p.categoryIds = idx === 0 ? ['c_ali', 'c_sara'] : ['c_ali'];
  });

  const preset3x3 = GRID_PRESETS.find((g) => g.id === '3x3')!;
  const pages = buildContactSheetPages(photos, categories, [], preset3x3);

  assert.equal(pages.length, 3);
  assert.equal(pages[0].categoryName, 'Ali');
  assert.equal(pages[0].photos.length, 9);
  assert.equal(pages[0].totalPages, 2);
  assert.equal(pages[1].photos.length, 2);
  assert.equal(pages[2].categoryName, 'Sara');
  assert.equal(pages[2].photos.length, 1);

  const plan = buildOrganizerTransferPlan(photos, categories, [], 'smart');
  assert.equal(plan.length, 11);
  assert.deepEqual(plan[0].targetFolders, ['Ali', 'Sara']);
  assert.equal(plan[0].deleteOriginalAfterCopies, true);

  // Test (c) Copy-Only Category vs Normal Move Category
  assert.equal(isCopyOnlyCategoryName('Selected (c)'), true);
  assert.equal(isCopyOnlyCategoryName('چاپ (C)'), true);
  assert.equal(isCopyOnlyCategoryName('Ali'), false);

  const mixedCategories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
    { id: 'c_copy', name: 'Selected (c)', color: '#10B981', createdAt: 2 },
  ];
  const samplePhotos = pairFilesIntoAssets([
    { name: 'DSC_8001.NEF', size: 1000, lastModified: 1 },
    { name: 'DSC_8002.NEF', size: 1000, lastModified: 2 },
  ]);
  samplePhotos[0].categoryIds = ['c_copy'];
  samplePhotos[1].categoryIds = ['c_ali'];

  const smartPlan = buildOrganizerTransferPlan(samplePhotos, mixedCategories, [], 'smart');
  assert.equal(smartPlan.length, 2);
  assert.deepEqual(smartPlan[0].targetFolders, ['Selected (c)']);
  assert.equal(smartPlan[0].deleteOriginalAfterCopies, false);
  assert.equal(smartPlan[0].mode, 'copy');
  assert.deepEqual(smartPlan[1].targetFolders, ['Ali']);
  assert.equal(smartPlan[1].deleteOriginalAfterCopies, true);
  assert.equal(smartPlan[1].mode, 'move');
});

test('removePhotoFromSlideOverride shifts remaining photos, leaves 1 black slot on first delete, and auto-optimizes grid matrix when 2 empty slots appear', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
  ];
  const entries = Array.from({ length: 12 }, (_, i) => ({
    name: `DSC_${6000 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p) => {
    p.categoryIds = ['c_ali'];
  });

  const preset3x3 = GRID_PRESETS.find((g) => g.id === '3x3')!;
  const initialPages = buildContactSheetPages(photos, categories, [], preset3x3);
  assert.equal(initialPages.length, 2);
  assert.equal(initialPages[0].photos.length, 9);
  assert.equal(initialPages[1].photos.length, 3);

  // 1st removal on Sheet 1 (3x3 = 9 cells -> 8 photos left -> 1 empty slot):
  // Should shift photos forward within Sheet 1, keep Sheet 2 untouched, and keep 3x3 with 1 black slot
  const overridesAfter1 = removePhotoFromSlideOverride(
    initialPages[0],
    1, // remove 2nd photo
    initialPages,
    {},
    preset3x3,
    false
  );
  const pagesAfter1 = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { slideOverrides: overridesAfter1 }
  );
  assert.equal(pagesAfter1[0].photos.length, 8);
  assert.equal(pagesAfter1[0].gridPreset?.perSheet, 9); // 1 black slot at the end
  assert.equal(pagesAfter1[0].photos[1].id, initialPages[0].photos[2].id); // 3rd photo shifted into 2nd slot
  assert.equal(pagesAfter1[1].photos.length, 3); // Sheet 2 did NOT get pulled into Sheet 1

  // 2nd removal on Sheet 1 (now 7 photos left on a 9-cell grid -> 2 empty slots!):
  // Should auto-optimize grid matrix and enable autoPackRows so there are zero empty spaces
  const overridesAfter2 = removePhotoFromSlideOverride(
    pagesAfter1[0],
    0,
    pagesAfter1,
    overridesAfter1,
    preset3x3,
    false
  );
  const pagesAfter2 = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { slideOverrides: overridesAfter2 }
  );
  assert.equal(pagesAfter2[0].photos.length, 7);
  assert.equal(pagesAfter2[0].autoPackRows, true);

  // Also test when removing down to 6 photos -> exact 2x3 / 3x2 6-cell matrix
  const optimalFor6 = findOptimalGridPresetForCount(6, false);
  assert.equal(optimalFor6.gridPreset.perSheet, 6);
  assert.equal(optimalFor6.autoPackRows, false);
});

test('swapPhotosBetweenSlides swaps photos within the same slide and across adjacent slides', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
  ];
  const entries = Array.from({ length: 12 }, (_, i) => ({
    name: `DSC_${9000 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p) => {
    p.categoryIds = ['c_ali'];
  });

  const preset3x3 = GRID_PRESETS.find((g) => g.id === '3x3')!;
  const initialPages = buildContactSheetPages(photos, categories, [], preset3x3);

  // Swap cell 0 of Sheet 1 with cell 1 of Sheet 2
  const swappedOverrides = swapPhotosBetweenSlides(
    initialPages[0],
    0,
    initialPages[1],
    1,
    initialPages,
    {}
  );
  const pagesAfterSwap = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { slideOverrides: swappedOverrides }
  );

  assert.equal(pagesAfterSwap[0].photos[0].id, initialPages[1].photos[1].id);
  assert.equal(pagesAfterSwap[1].photos[1].id, initialPages[0].photos[0].id);
});

test('applyGridPresetToSlideOverride intelligently cascades excess photos from a single slide to subsequent slides without losing any photo', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
  ];
  // 12 photos total -> initially Sheet 1 has 9 photos (3x3) and Sheet 2 has 3 photos (3x3)
  const entries = Array.from({ length: 12 }, (_, i) => ({
    name: `DSC_${8100 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p) => {
    p.categoryIds = ['c_ali'];
  });

  const preset3x3 = GRID_PRESETS.find((g) => g.id === '3x3')!;
  const preset2x2 = GRID_PRESETS.find((g) => g.id === '2x2')!;
  const preset1x2 = GRID_PRESETS.find((g) => g.id === '1x2')!;

  const initialPages = buildContactSheetPages(photos, categories, [], preset3x3);
  assert.equal(initialPages.length, 2);
  assert.equal(initialPages[0].photos.length, 9);
  assert.equal(initialPages[1].photos.length, 3);

  // Change ONLY Sheet 1 from 3x3 (9 cells) to 2x2 (4 cells):
  // Sheet 1 should keep 4 photos (0..3), and the 5 excess photos (4..8) must cascade into Sheet 2 (4..8 + 9..11 = 8 photos)!
  const overridesAfterSheet1To2x2 = applyGridPresetToSlideOverride(
    initialPages[0],
    preset2x2,
    initialPages,
    {},
    preset3x3,
    false
  );
  const pagesAfter1 = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { applyLayoutGlobally: false, slideOverrides: overridesAfterSheet1To2x2 }
  );

  assert.equal(pagesAfter1.length, 2);
  assert.equal(pagesAfter1[0].photos.length, 4);
  assert.equal(pagesAfter1[0].gridPreset?.perSheet, 4);
  assert.equal(pagesAfter1[1].photos.length, 8);
  assert.equal(pagesAfter1[1].photos[0].id, photos[4].id); // 5th photo is now 1st photo on Sheet 2!
  assert.equal(pagesAfter1[1].photos[7].id, photos[11].id); // All 12 photos accounted for!

  // Now change Sheet 2 from 3x3 (8 photos) to 1x2 (2 cells):
  // Sheet 1 stays untouched (4 photos on 2x2), Sheet 2 takes 2 photos, and the remaining 6 excess photos cascade into Sheet 3!
  const overridesAfterSheet2To1x2 = applyGridPresetToSlideOverride(
    pagesAfter1[1],
    preset1x2,
    pagesAfter1,
    overridesAfterSheet1To2x2,
    preset3x3,
    false
  );
  const pagesAfter2 = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { applyLayoutGlobally: false, slideOverrides: overridesAfterSheet2To1x2 }
  );

  assert.equal(pagesAfter2.length, 3);
  assert.equal(pagesAfter2[0].photos.length, 4);
  assert.equal(pagesAfter2[1].photos.length, 2);
  assert.equal(pagesAfter2[2].photos.length, 6);
  // Total photos across all 3 slides must still be 12!
  const totalPhotosCount = pagesAfter2.reduce((acc, pg) => acc + pg.photos.length, 0);
  assert.equal(totalPhotosCount, 12);
});

test('deletePhotosFromCatalog removes selected photos and advances focus to next surviving photo', () => {
  const photos = pairFilesIntoAssets([
    { name: 'DSC_7001.NEF', size: 100, lastModified: 1 },
    { name: 'DSC_7002.NEF', size: 100, lastModified: 2 },
    { name: 'DSC_7003.NEF', size: 100, lastModified: 3 },
    { name: 'DSC_7004.NEF', size: 100, lastModified: 4 },
  ]);

  const res = deletePhotosFromCatalog(photos, photos, [photos[1].id]);
  assert.equal(res.remainingPhotos.length, 3);
  assert.equal(res.deletedPhotos.length, 1);
  assert.equal(res.deletedPhotos[0].basename, 'DSC_7002');
  assert.equal(res.nextFocusedId, photos[2].id);

  const resLast = deletePhotosFromCatalog(
    res.remainingPhotos,
    res.remainingPhotos,
    [photos[3].id]
  );
  assert.equal(resLast.remainingPhotos.length, 2);
  assert.equal(resLast.nextFocusedId, photos[2].id);
});

test('normalizeShortcutKey maps Q and E to rotation letters and Alt-only to Hold-to-Tag across English and Persian layouts', () => {
  // Persian keyboard layout pressing physical G ('ل'), E ('ث'), Q ('ض'), S ('س'), X ('ط')
  assert.equal(normalizeShortcutKey({ key: 'ل', code: 'KeyG' }).letter, 'G');
  assert.equal(normalizeShortcutKey({ key: 'ث', code: 'KeyE' }).letter, 'E');
  assert.equal(normalizeShortcutKey({ key: 'ض', code: 'KeyQ' }).letter, 'Q');
  assert.equal(normalizeShortcutKey({ key: 'س', code: 'KeyS' }).letter, 'S');
  assert.equal(normalizeShortcutKey({ key: 'ط', code: 'KeyX' }).letter, 'X');
  // Space is reserved for Freeze-mode Commit and search typing, not Hold-to-Tag trigger
  assert.equal(normalizeShortcutKey({ key: ' ', code: 'Space' }).isHoldTrigger, false);
  assert.equal(normalizeShortcutKey({ key: 'Alt', code: 'AltLeft' }).isHoldTrigger, true);
  assert.equal(normalizeShortcutKey({ key: 'Alt', code: 'AltRight' }).isHoldTrigger, true);

  // Persian numerals and Numpad digits
  assert.equal(normalizeShortcutKey({ key: '۱', code: 'Digit1' }).digit, '1');
  assert.equal(normalizeShortcutKey({ key: '۰', code: 'Digit0' }).digit, '0');
  assert.equal(normalizeShortcutKey({ key: '5', code: 'Numpad5' }).digit, '5');
  assert.equal(normalizeShortcutKey({ key: '۹' }).digit, '9');

  // AltGraph (Windows Right Alt), shifted top-row symbols, and IME keyCode fallback
  assert.equal(normalizeShortcutKey({ key: 'AltGraph', code: 'AltRight' }).isHoldTrigger, true);
  assert.equal(normalizeShortcutKey({ key: '!', code: 'Digit1' }).digit, '1');
  assert.equal(normalizeShortcutKey({ key: '@', code: '' }).digit, '2');
  assert.equal(normalizeShortcutKey({ key: 'Process', code: '', keyCode: 51 }).digit, '3');
  assert.equal(normalizeShortcutKey({ key: 'Unidentified', code: '', keyCode: 48 }).digit, '0');
  assert.equal(normalizeShortcutKey({ key: 'Process', code: '', keyCode: 100 }).digit, '4');
});

test('generateCompilerPackageZipBytes produces a valid PKZIP archive containing Build_LumiRaw_EXE.bat, LumiRawLauncher.cs, LumiRaw.ico, and LumiRaw_Studio_Portable.html', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#a6e231', createdAt: 1 },
  ];

  const batScript = generateDirectZipCompilerBatchScript();
  assert.ok(batScript.includes('\r\n'), 'Expected CRLF line endings in Build_LumiRaw_EXE.bat');
  assert.ok(
    batScript.includes('/out:"%~dp0LumiRaw.exe"'),
    'Expected direct compilation of LumiRaw.exe into the current extracted folder (%~dp0)'
  );
  assert.ok(
    batScript.includes('/win32icon:"%~dp0LumiRaw.ico"'),
    'Expected LumiRaw.ico embedded into LumiRaw.exe via /win32icon'
  );

  const zipBytes = generateCompilerPackageZipBytes(categories);
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // First 4 bytes must be PKZIP Local File Header signature 0x04034b50 ('PK\x03\x04')
  assert.equal(view.getUint32(0, true), 0x04034b50);

  // Last 22 bytes must start with End of Central Directory signature 0x06054b50 ('PK\x05\x06')
  assert.equal(view.getUint32(zipBytes.byteLength - 22, true), 0x06054b50);
  // Total entries in EOCD = 5 (Build_LumiRaw_EXE.bat, LumiRawLauncher.cs, LumiRaw_Studio_Portable.html, LumiRaw.ico, README.txt)
  assert.equal(view.getUint16(zipBytes.byteLength - 12, true), 5);

  const portableHtml = generatePortableSingleFileHtml(categories);
  assert.ok(portableHtml.includes('<!doctype html>'));
});

test('reorderCategories moves a category to the target index and preserves all items', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'A_Karimi', color: '#F59E0B', createdAt: 1 },
    { id: 'c2', name: 'M_Hosseini', color: '#3B82F6', createdAt: 2 },
    { id: 'c3', name: 'S_Moradi', color: '#10B981', createdAt: 3 },
    { id: 'c4', name: 'R_Sadeghi', color: '#EC4899', createdAt: 4 },
  ];

  // Move index 3 (R_Sadeghi) to index 0 (top of the list)
  const reordered = reorderCategories(categories, 3, 0);
  assert.deepEqual(
    reordered.map((c) => c.id),
    ['c4', 'c1', 'c2', 'c3']
  );
  // Now R_Sadeghi at index 0 gets quick-key '1'
  assert.equal(getCategoryQuickKey(0, 0), '1');
  assert.equal(resolveCategoryByQuickKey('1', reordered, 0)?.id, 'c4');

  // Out-of-bounds or identical indices return original array
  assert.equal(reorderCategories(categories, 1, 1), categories);
  assert.equal(reorderCategories(categories, -1, 2), categories);
});

test('toggleSlideExportSelection supports single toggle and Shift+Click range selection/deselection', () => {
  const slideKeys = ['s0', 's1', 's2', 's3', 's4'];
  const allSelected = new Set(slideKeys);

  // Single click on index 1 deselects 's1' and sets nextAnchorIndex = 1
  const step1 = toggleSlideExportSelection(slideKeys, allSelected, 1, null, false);
  assert.equal(step1.nextAnchorIndex, 1);
  assert.equal(step1.nextSelectedKeys.has('s1'), false);
  assert.equal(step1.nextSelectedKeys.size, 4);

  // Shift+Click on index 3 while 's3' is currently selected -> range [1..3] gets deselected!
  const step2 = toggleSlideExportSelection(slideKeys, step1.nextSelectedKeys, 3, step1.nextAnchorIndex, true);
  assert.equal(step2.nextAnchorIndex, 3);
  assert.deepEqual(Array.from(step2.nextSelectedKeys).sort(), ['s0', 's4']);

  // Shift+Click on index 1 while 's1' is currently unselected -> range [1..3] gets selected back!
  const step3 = toggleSlideExportSelection(slideKeys, step2.nextSelectedKeys, 1, step2.nextAnchorIndex, true);
  assert.equal(step3.nextSelectedKeys.size, 5);
});

test('buildOrganizerTransferPlan supports per-tag checkboxes, per-tag Move/Copy, custom tag names, and Prefix/Replace sequential renaming', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
    { id: 'c_sara', name: 'Sara', color: '#3B82F6', createdAt: 2 },
  ];

  const photos = pairFilesIntoAssets([
    { name: 'IMG_1001.CR3', size: 2000, lastModified: 1 },
    { name: 'IMG_1001.JPG', size: 500, lastModified: 1 },
    { name: 'IMG_1002.CR3', size: 2000, lastModified: 2 },
  ]);
  photos[0].categoryIds = ['c_ali', 'c_sara'];
  photos[1].categoryIds = ['c_ali'];

  // 1. Both Folder Transfer and Prefix Rename enabled, custom name 'Damad' for c_ali (MOVE), and c_sara set to COPY
  const planPrefix = buildOrganizerTransferPlan(photos, categories, [], 'move', {
    enableFolderTransfer: true,
    enableRename: true,
    renameMode: 'prefix',
    tagConfigs: {
      c_ali: { categoryId: 'c_ali', enabled: true, mode: 'move', customName: 'Damad' },
      c_sara: { categoryId: 'c_sara', enabled: true, mode: 'copy', customName: '' },
    },
  });

  // 3 tasks: IMG_1001.CR3, IMG_1001.JPG, IMG_1002.CR3
  assert.equal(planPrefix.length, 3);
  // IMG_1001.CR3 and IMG_1001.JPG must share sequence 001 for Damad!
  assert.equal(planPrefix[0].outputs[0].folderName, 'Damad');
  assert.equal(planPrefix[0].outputs[0].outputFilename, 'Damad_001_IMG_1001.CR3');
  assert.equal(planPrefix[1].outputs[0].outputFilename, 'Damad_001_IMG_1001.JPG');
  // IMG_1002.CR3 gets sequence 002 for Damad
  assert.equal(planPrefix[2].outputs[0].outputFilename, 'Damad_002_IMG_1002.CR3');

  // 2. Rename-Only ('replace' mode) with c_ali disabled and only c_sara enabled (COPY)
  const planReplaceOnly = buildOrganizerTransferPlan(photos, categories, [], 'copy', {
    enableFolderTransfer: false,
    enableRename: true,
    renameMode: 'replace',
    tagConfigs: {
      c_ali: { categoryId: 'c_ali', enabled: false, mode: 'move', customName: 'Damad' },
      c_sara: { categoryId: 'c_sara', enabled: true, mode: 'copy', customName: 'Aroos' },
    },
  });

  assert.equal(planReplaceOnly.length, 2); // Only IMG_1001.CR3 and IMG_1001.JPG belong to c_sara
  assert.equal(planReplaceOnly[0].deleteOriginalAfterCopies, false);
  assert.equal(planReplaceOnly[0].outputs[0].folderName, null);
  assert.equal(planReplaceOnly[0].outputs[0].outputFilename, 'Aroos_001.CR3');
  assert.equal(planReplaceOnly[1].outputs[0].outputFilename, 'Aroos_001.JPG');
});

test('applySmartGridSingleSlide and applySmartGridGlobal group matching aspect ratios and pick optimal grids', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
  ];
  const entries = Array.from({ length: 6 }, (_, i) => ({
    name: `DSC_${9500 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  // Make photos 0, 1, 2 portrait (4000x6000), photo 3 landscape (6000x4000), and photos 4, 5 portrait (4000x6000)
  photos.forEach((p, idx) => {
    p.categoryIds = ['c_ali'];
    p.exif.dimensions = idx === 3 ? '6000 × 4000' : '4000 × 6000';
  });

  // 1. Test Global Smart Grid with maxPhotosPerSlide = 4:
  // Consecutive runs are: [0,1,2] (3 portraits) -> [3] (1 landscape) -> [4,5] (2 portraits) => 3 organized slides!
  const preset2x2 = GRID_PRESETS.find((g) => g.id === '2x2')!;
  const initialPages = buildContactSheetPages(photos, categories, [], preset2x2);
  assert.equal(initialPages.length, 2); // initially 4 on Sheet 1 (3 portrait + 1 landscape) and 2 on Sheet 2

  const globalSmart = applySmartGridGlobal(initialPages, 4);
  const globalPages = buildContactSheetPages(photos, categories, [], preset2x2, false, {
    applyLayoutGlobally: true,
    slideOverrides: globalSmart.nextOverrides,
  });
  assert.equal(globalPages.length, 3);
  assert.equal(globalPages[0].photos.length, 3); // First 3 consecutive portraits
  assert.equal(globalPages[1].photos.length, 1); // 1 landscape in its own slide
  assert.equal(globalPages[2].photos.length, 2); // Last 2 consecutive portraits

  // 2. Test Single-Slide Smart Grid on initialPages[0] (which has 3 portraits + 1 landscape) with Magnet ON (maxPerSlide = 6):
  // Should eject the 1 landscape photo to Sheet 2 AND pull the 2 portrait photos from Sheet 2 into Sheet 1 -> Sheet 1 has 5 portraits, Sheet 2 has 1 landscape!
  const singleSmart = applySmartGridSingleSlide(
    initialPages[0],
    initialPages,
    {},
    true, // magnetEnabled = true
    6
  );
  const singlePages = buildContactSheetPages(photos, categories, [], preset2x2, false, {
    applyLayoutGlobally: false,
    slideOverrides: singleSmart.nextOverrides,
  });
  assert.equal(singlePages.length, 2);
  assert.equal(singlePages[0].photos.length, 5); // 3 original portraits + 2 magnet-pulled portraits!
  assert.equal(singlePages[1].photos.length, 1); // 1 ejected landscape photo!
  assert.ok(findOptimalSmartLayoutForPhotos(singlePages[0].photos).gridPreset.perSheet >= 5);

  // 3. Verify that Vertical (Portrait) vs Horizontal (Landscape) photos get BOTH optimal Canvas Aspect Ratio AND Grid Matrix:
  const makeVerticalPhotos = (n: number) => {
    const list = pairFilesIntoAssets(
      Array.from({ length: n }, (_, i) => ({
        name: `V_${100 + i}.NEF`,
        size: 1000,
        lastModified: i,
      }))
    );
    list.forEach((p) => {
      p.exif.dimensions = '4000 × 6000';
      p.rotation = 0;
    });
    return list;
  };

  const makeHorizontalPhotos = (n: number) => {
    const list = pairFilesIntoAssets(
      Array.from({ length: n }, (_, i) => ({
        name: `H_${100 + i}.NEF`,
        size: 1000,
        lastModified: i,
      }))
    );
    list.forEach((p) => {
      p.exif.dimensions = '6000 × 4000';
      p.rotation = 0;
    });
    return list;
  };

  // 2 Vertical photos -> 5:4 Landscape canvas + 2×1 (2 side-by-side vertical cells)
  const v2 = findOptimalSmartLayoutForPhotos(makeVerticalPhotos(2));
  assert.equal(v2.aspectPreset.id, '5:4');
  assert.equal(v2.gridPreset.cols, 2);
  assert.equal(v2.gridPreset.rows, 1);

  // 2 Horizontal photos -> 4:5 Portrait canvas + 1×2 (2 stacked horizontal cells)
  const h2 = findOptimalSmartLayoutForPhotos(makeHorizontalPhotos(2));
  assert.equal(h2.aspectPreset.id, '4:5');
  assert.equal(h2.gridPreset.cols, 1);
  assert.equal(h2.gridPreset.rows, 2);

  // 4 Vertical photos -> 4:5 Portrait canvas + 2×2
  const v4 = findOptimalSmartLayoutForPhotos(makeVerticalPhotos(4));
  assert.equal(v4.aspectPreset.id, '4:5');
  assert.equal(v4.gridPreset.cols, 2);
  assert.equal(v4.gridPreset.rows, 2);

  // 4 Horizontal photos -> 5:4 Landscape canvas + 2×2
  const h4 = findOptimalSmartLayoutForPhotos(makeHorizontalPhotos(4));
  assert.equal(h4.aspectPreset.id, '5:4');
  assert.equal(h4.gridPreset.cols, 2);
  assert.equal(h4.gridPreset.rows, 2);

  // 6 Vertical photos -> 4:5 Portrait canvas + 3×2 (3 cols × 2 rows -> vertical cells 800×1500)
  const v6 = findOptimalSmartLayoutForPhotos(makeVerticalPhotos(6));
  assert.equal(v6.aspectPreset.id, '4:5');
  assert.equal(v6.gridPreset.cols, 3);
  assert.equal(v6.gridPreset.rows, 2);

  // 6 Horizontal photos -> 5:4 Landscape canvas + 2×3 (2 cols × 3 rows -> horizontal cells 1500×800)
  const h6 = findOptimalSmartLayoutForPhotos(makeHorizontalPhotos(6));
  assert.equal(h6.aspectPreset.id, '5:4');
  assert.equal(h6.gridPreset.cols, 2);
  assert.equal(h6.gridPreset.rows, 3);

  // 9 Vertical photos -> 4:5 Portrait canvas + 3×3
  const v9 = findOptimalSmartLayoutForPhotos(makeVerticalPhotos(9));
  assert.equal(v9.aspectPreset.id, '4:5');
  assert.equal(v9.gridPreset.cols, 3);
  assert.equal(v9.gridPreset.rows, 3);

  // 9 Horizontal photos -> 5:4 Landscape canvas + 3×3
  const h9 = findOptimalSmartLayoutForPhotos(makeHorizontalPhotos(9));
  assert.equal(h9.aspectPreset.id, '5:4');
  assert.equal(h9.gridPreset.cols, 3);
  assert.equal(h9.gridPreset.rows, 3);

  // 12 Vertical photos -> 4:5 Portrait canvas + 4×3
  const v12 = findOptimalSmartLayoutForPhotos(makeVerticalPhotos(12));
  assert.equal(v12.aspectPreset.id, '4:5');
  assert.equal(v12.gridPreset.cols, 4);
  assert.equal(v12.gridPreset.rows, 3);

  // 12 Horizontal photos -> 5:4 Landscape canvas + 3×4
  const h12 = findOptimalSmartLayoutForPhotos(makeHorizontalPhotos(12));
  assert.equal(h12.aspectPreset.id, '5:4');
  assert.equal(h12.gridPreset.cols, 3);
  assert.equal(h12.gridPreset.rows, 4);
});

test('removeMultiplePhotosFromSlideOverride and extractSelectedCellsToSmartSlide support Ctrl multi-cell delete and Smart Grid slide extraction', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#F59E0B', createdAt: 1 },
  ];
  const entries = Array.from({ length: 6 }, (_, i) => ({
    name: `DSC_${9800 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p, idx) => {
    p.categoryIds = ['c_ali'];
    // Make cells 1 and 3 horizontal (6000x4000) and the rest vertical (4000x6000)
    p.exif.dimensions = idx === 1 || idx === 3 ? '6000 × 4000' : '4000 × 6000';
  });

  const preset3x3 = GRID_PRESETS.find((g) => g.id === '3x3')!;
  const initialPages = buildContactSheetPages(photos, categories, [], preset3x3);
  assert.equal(initialPages.length, 1);
  assert.equal(initialPages[0].photos.length, 6);

  // 1. Extract Ctrl-selected cells [1, 3] (2 horizontal photos) into a separate Smart Grid slide!
  const extracted = extractSelectedCellsToSmartSlide(
    initialPages[0],
    new Set([1, 3]),
    initialPages,
    {}
  );
  const pagesAfterExtract = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { applyLayoutGlobally: false, slideOverrides: extracted.nextOverrides }
  );

  assert.equal(pagesAfterExtract.length, 2);
  // Slide 1 keeps the 4 remaining vertical photos -> 4:5 Portrait canvas + 2×2 matrix
  assert.equal(pagesAfterExtract[0].photos.length, 4);
  assert.equal(pagesAfterExtract[0].aspectPreset?.id, '4:5');
  assert.equal(pagesAfterExtract[0].gridPreset?.cols, 2);
  assert.equal(pagesAfterExtract[0].gridPreset?.rows, 2);

  // Slide 2 is the newly extracted Smart Grid slide with the 2 selected horizontal photos -> 4:5 Portrait canvas + 1×2 matrix
  assert.equal(pagesAfterExtract[1].photos.length, 2);
  assert.equal(pagesAfterExtract[1].aspectPreset?.id, '4:5');
  assert.equal(pagesAfterExtract[1].gridPreset?.cols, 1);
  assert.equal(pagesAfterExtract[1].gridPreset?.rows, 2);
  assert.equal(extracted.newSlideIndexInAllPages, 1);

  // 2. Test multi-cell Delete on Slide 1 (delete 2 cells [0, 2] out of 4 -> 2 photos remain -> auto-optimizes to 2-photo grid)
  const overridesAfterMultiDelete = removeMultiplePhotosFromSlideOverride(
    pagesAfterExtract[0],
    [0, 2],
    pagesAfterExtract,
    extracted.nextOverrides,
    pagesAfterExtract[0].gridPreset!,
    false
  );
  const pagesAfterDelete = buildContactSheetPages(
    photos,
    categories,
    [],
    preset3x3,
    false,
    { applyLayoutGlobally: false, slideOverrides: overridesAfterMultiDelete }
  );
  assert.equal(pagesAfterDelete[0].photos.length, 2);
  assert.equal(pagesAfterDelete[0].gridPreset?.perSheet, 2);
});

test('sortCategoriesForDisplay, rankCategoriesForQuickViews, and filterCategoriesByPrefix work accurately', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'Zahra', color: '#F59E0B', createdAt: 100, viewCount: 2 },
    { id: 'c2', name: 'Ali', color: '#3B82F6', createdAt: 300, viewCount: 10 },
    { id: 'c3', name: 'Amir', color: '#10B981', createdAt: 200, viewCount: 0 },
    { id: 'c4', name: 'سارا', color: '#EC4899', createdAt: 400, viewCount: 0 },
  ];
  const counts: Record<string, number> = {
    c1: 50,
    c2: 12,
    c3: 5,
    c4: 0,
  };

  // Manual preserves exact original order
  assert.deepEqual(
    sortCategoriesForDisplay(categories, counts, 'manual', 'asc').map((c) => c.id),
    ['c1', 'c2', 'c3', 'c4']
  );

  // Name sorting asc & desc
  assert.deepEqual(
    sortCategoriesForDisplay(categories, counts, 'name', 'asc').map((c) => c.id),
    ['c2', 'c3', 'c1', 'c4']
  );
  assert.deepEqual(
    sortCategoriesForDisplay(categories, counts, 'name', 'desc').map((c) => c.id),
    ['c4', 'c1', 'c3', 'c2']
  );

  // Date created sorting (desc = newest first)
  assert.deepEqual(
    sortCategoriesForDisplay(categories, counts, 'createdAt', 'desc').map((c) => c.id),
    ['c4', 'c2', 'c3', 'c1']
  );

  // Photo count sorting (desc = highest count first)
  assert.deepEqual(
    sortCategoriesForDisplay(categories, counts, 'count', 'desc').map((c) => c.id),
    ['c1', 'c2', 'c3', 'c4']
  );

  // Quick Views smart ranking combines viewCount + photoCount
  const ranked = rankCategoriesForQuickViews(categories, counts);
  assert.equal(ranked.length, 4);
  assert.ok(ranked[0].id === 'c2' || ranked[0].id === 'c1');
  assert.equal(ranked[3].id, 'c4');

  // Prefix search strictly matches startsWith (case-insensitive, English & Persian)
  assert.deepEqual(
    filterCategoriesByPrefix(categories, 'a').map((c) => c.id),
    ['c2', 'c3']
  );
  assert.deepEqual(
    filterCategoriesByPrefix(categories, 'Al').map((c) => c.id),
    ['c2']
  );
  assert.deepEqual(
    filterCategoriesByPrefix(categories, 'سا').map((c) => c.id),
    ['c4']
  );
  // Substring in the middle ('li') should NOT match prefix-only search
  assert.deepEqual(filterCategoriesByPrefix(categories, 'li'), []);
});

test('rankCategoriesForRapidHold floats most-used and most-recently-used tags to the top', () => {
  const categories: Category[] = [
    { id: 'unused', name: 'Unused', color: '#64748B', createdAt: 100 },
    { id: 'heavy', name: 'Bride', color: '#F59E0B', createdAt: 101, usageCount: 12, lastUsedAt: 1000 },
    { id: 'recent', name: 'Detail', color: '#10B981', createdAt: 102, usageCount: 2, lastUsedAt: 5000 },
    { id: 'older', name: 'Venue', color: '#3B82F6', createdAt: 103, usageCount: 1, lastUsedAt: 2000 },
  ];
  const counts: Record<string, number> = {
    unused: 0,
    heavy: 12,
    recent: 2,
    older: 1,
  };

  const ranked = rankCategoriesForRapidHold(categories, counts);
  // Heavy most-used tag leads, recently used tag comes right after, older used 3rd, unused last
  assert.deepEqual(
    ranked.map((c) => c.id),
    ['heavy', 'recent', 'older', 'unused']
  );

  // When usage counts are equal, most recently used tag floats to #1
  const equalUsage: Category[] = [
    { id: 't1', name: 'Tag 1', color: '#F59E0B', createdAt: 1, usageCount: 1, lastUsedAt: 1000 },
    { id: 't2', name: 'Tag 2', color: '#3B82F6', createdAt: 2, usageCount: 1, lastUsedAt: 3000 },
    { id: 't3', name: 'Tag 3', color: '#10B981', createdAt: 3, usageCount: 1, lastUsedAt: 2000 },
  ];
  assert.deepEqual(
    rankCategoriesForRapidHold(equalUsage, { t1: 1, t2: 1, t3: 1 }).map((c) => c.id),
    ['t2', 't3', 't1']
  );

  // When no lastUsedAt exists yet, tags with more assigned photos rise above unused tags
  const loadedFromDisk: Category[] = [
    { id: 'a', name: 'A', color: '#F59E0B', createdAt: 1 },
    { id: 'b', name: 'B', color: '#3B82F6', createdAt: 2 },
    { id: 'c', name: 'C', color: '#10B981', createdAt: 3 },
  ];
  assert.deepEqual(
    rankCategoriesForRapidHold(loadedFromDisk, { a: 0, b: 15, c: 5 }).map((c) => c.id),
    ['b', 'c', 'a']
  );
});

test('resolveNonCollidingFilename finds highest trailing number and continues without overwriting', () => {
  const existing = new Set([
    'ali_sheet_01.jpg',
    'ali_sheet_02.jpg',
    'ali_sheet_05.jpg',
    'dsc_100.jpg',
    'dsc_100_1.jpg',
    'dsc_100_9.jpg',
    'portrait.jpg',
  ]);

  // No collision keeps original name
  assert.equal(resolveNonCollidingFilename('sara_sheet_01.jpg', existing), 'sara_sheet_01.jpg');

  // Continues from highest zero-padded trailing number (05 -> 06)
  assert.equal(resolveNonCollidingFilename('Ali_Sheet_01.jpg', existing), 'Ali_Sheet_06.jpg');
  assert.equal(resolveNonCollidingFilename('ali_sheet_02.jpg', existing), 'ali_sheet_06.jpg');

  // Continues highest trailing number cleanly (100 -> 101, 9 -> 10)
  assert.equal(resolveNonCollidingFilename('DSC_100.jpg', existing), 'DSC_101.jpg');
  const sheets = new Set(['event_sheet_1.jpg', 'event_sheet_9.jpg']);
  assert.equal(resolveNonCollidingFilename('Event_Sheet_1.jpg', sheets), 'Event_Sheet_10.jpg');

  // File without numeric suffix gets _01
  assert.equal(resolveNonCollidingFilename('Portrait.jpg', existing), 'Portrait_01.jpg');
});

test('buildContactSheetPages handles independent applyAspectGlobally and applyGridGlobally flags', () => {
  const categories: Category[] = [
    { id: 'c_ali', name: 'Ali', color: '#a6e231', createdAt: 1 },
  ];
  const entries = Array.from({ length: 6 }, (_, i) => ({
    name: `DSC_${9900 + i}.NEF`,
    size: 1000,
    lastModified: i,
  }));
  const photos = pairFilesIntoAssets(entries);
  photos.forEach((p) => {
    p.categoryIds = ['c_ali'];
  });

  const aspect4x5 = ASPECT_RATIO_PRESETS.find((a) => a.id === '4:5')!;
  const aspect16x9 = ASPECT_RATIO_PRESETS.find((a) => a.id === '16:9')!;
  const grid2x2 = GRID_PRESETS.find((g) => g.id === '2x2')!;
  const grid1x2 = GRID_PRESETS.find((g) => g.id === '1x2')!;

  // Sheet 1 has both a per-slide aspect override (16:9) and a per-slide grid override (1x2)
  const slideOverrides = {
    c_ali_sheet_1: {
      aspectPreset: aspect16x9,
      gridPreset: grid1x2,
    },
  };

  // Aspect local (false), Grid global (true) -> Sheet 1 keeps 16:9 aspect, uses grid2x2 (4 photos)
  const aspectLocalGridGlobal = buildContactSheetPages(photos, categories, [], grid2x2, false, {
    defaultAspectPreset: aspect4x5,
    applyAspectGlobally: false,
    applyGridGlobally: true,
    slideOverrides,
  });
  assert.equal(aspectLocalGridGlobal[0].aspectPreset?.id, '16:9');
  assert.equal(aspectLocalGridGlobal[1].aspectPreset?.id, '4:5');

  // Aspect global (true), Grid local (false) -> Sheet 1 keeps 1x2 grid (2 photos), Sheet 2 uses grid2x2 (4 photos)
  const aspectGlobalGridLocal = buildContactSheetPages(photos, categories, [], grid2x2, false, {
    defaultAspectPreset: aspect4x5,
    applyAspectGlobally: true,
    applyGridGlobally: false,
    slideOverrides,
  });
  assert.equal(aspectGlobalGridLocal[0].gridPreset?.id, '1x2');
  assert.equal(aspectGlobalGridLocal[0].photos.length, 2);
  assert.equal(aspectGlobalGridLocal[1].gridPreset?.id, '2x2');
  assert.equal(aspectGlobalGridLocal[1].photos.length, 4);
});

test('scalePresetToResolution preserves aspect ratio across 480p to 8K steps', () => {
  assert.equal(EXPORT_RESOLUTION_STEPS[0].id, '480p');
  assert.equal(EXPORT_RESOLUTION_STEPS[EXPORT_RESOLUTION_STEPS.length - 1].id, '4320p');
  assert.equal(EXPORT_RESOLUTION_STEPS[DEFAULT_EXPORT_RESOLUTION_INDEX].shortLabel, '4K');

  // 16:9 at 1080p -> 1920 x 1080
  assert.deepEqual(scalePresetToResolution(16, 9, 2), { width: 1920, height: 1080 });
  // 16:9 at 4K -> 3840 x 2160
  assert.deepEqual(scalePresetToResolution(3840, 2160, 4), { width: 3840, height: 2160 });
  // 16:9 at 8K -> 7680 x 4320
  assert.deepEqual(scalePresetToResolution(3840, 2160, 6), { width: 7680, height: 4320 });
  // 4:5 at 480p -> 480 x 600
  assert.deepEqual(scalePresetToResolution(2400, 3000, 0), { width: 480, height: 600 });
  // 1:1 at 2K -> 1440 x 1440
  assert.deepEqual(scalePresetToResolution(2700, 2700, 3), { width: 1440, height: 1440 });
  // Extreme portrait ratio capped by maxLongEdge
  const ultraTall = scalePresetToResolution(1, 5, 2);
  assert.ok(ultraTall.height <= EXPORT_RESOLUTION_STEPS[2].maxLongEdge);
  assert.equal(ultraTall.width % 2, 0);
  assert.equal(ultraTall.height % 2, 0);
  // Clamping out-of-range indices
  assert.deepEqual(
    scalePresetToResolution(16, 9, -5),
    scalePresetToResolution(16, 9, 0)
  );
  assert.deepEqual(
    scalePresetToResolution(16, 9, 99),
    scalePresetToResolution(16, 9, EXPORT_RESOLUTION_STEPS.length - 1)
  );
});
