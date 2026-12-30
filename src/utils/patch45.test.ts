import test from 'node:test';
import assert from 'node:assert/strict';
import { Category, PhotoAsset, StudioProject } from '../types/studio';
import {
  buildTagBindingsMap,
  computeFileFingerprint,
  computeNextIndexAfterBatchAdvance,
} from './cullingLogic';
import { computeIncrementalResyncDiff } from './projectSources';
import { transferFolderIntoTargetProject } from './gridSelectionAndDrag';
import { computeFaceBoundingBoxCrop } from './faceAvatar';
import { clampWorkerPoolSize } from './nefExtractor';
import { DEFAULT_STUDIO_SETTINGS } from './settingsStore';
import { createPrioritizedQueue } from './thumbQueue';

function makePhoto(overrides: Partial<PhotoAsset> & { id: string; displayFilename: string }): PhotoAsset {
  return {
    id: overrides.id,
    basename: overrides.basename || overrides.displayFilename.replace(/\.[^.]+$/, ''),
    displayFilename: overrides.displayFilename,
    format: overrides.format || 'RAW',
    fileSize: overrides.fileSize ?? 24_000_000,
    lastModified: overrides.lastModified ?? 1_700_000_000_000,
    thumbnailUrl: overrides.thumbnailUrl || '',
    fullResUrl: overrides.fullResUrl || '',
    categoryIds: overrides.categoryIds || [],
    rejected: overrides.rejected ?? false,
    rating: overrides.rating ?? 0,
    rotation: overrides.rotation ?? 0,
    exif: overrides.exif || {
      camera: 'Nikon Z6',
      lens: '50mm',
      focalLength: '50mm',
      iso: 200,
      shutterSpeed: '1/250',
      aperture: 'f/2',
      dimensions: '6016 x 4016',
    },
    filePath: overrides.filePath,
    nefPath: overrides.nefPath,
    jpgPath: overrides.jpgPath,
    relativePath: overrides.relativePath,
    sourceId: overrides.sourceId || 'src_1',
    sourceLabel: overrides.sourceLabel || 'Root',
    rawExtension: overrides.rawExtension,
    exifDateTimeOriginal: overrides.exifDateTimeOriginal,
    fileFingerprint: overrides.fileFingerprint,
  };
}

test('clampWorkerPoolSize allows up to 4 concurrent slots', () => {
  assert.equal(clampWorkerPoolSize(4, 8), 4);
  assert.equal(clampWorkerPoolSize(8, 16), 4);
  assert.equal(clampWorkerPoolSize(undefined, 8), 4);
  assert.equal(clampWorkerPoolSize(undefined, 4), 3);
  assert.equal(clampWorkerPoolSize(2, 8), 2);
});

test('computeFaceBoundingBoxCrop uses tight 1.55x framing biased slightly upward and clamped', () => {
  const crop = computeFaceBoundingBoxCrop(
    { x: 400, y: 200, width: 200, height: 220 },
    1000,
    800
  );
  // Center X should sit at (400 + 100) / 1000 = 0.5
  assert.ok(Math.abs(crop.cx - 0.5) < 0.01);
  // Center Y biased upward (0.43 * height) vs geometric center (0.5)
  const expectedCy = (200 + 220 * 0.43) / 800;
  assert.ok(Math.abs(crop.cy - expectedCy) < 0.02);
  // Desired side = 220 * 1.55 = 341 -> zoom ~= 800 / 341 ~= 2.35
  const expectedZoom = 800 / (220 * 1.55);
  assert.ok(Math.abs(crop.zoom - expectedZoom) < 0.05);
  // Edge face still remains clamped within valid bounds
  const edgeCrop = computeFaceBoundingBoxCrop({ x: 0, y: 0, width: 50, height: 50 }, 500, 500);
  assert.ok(edgeCrop.cx >= 0 && edgeCrop.cx <= 1);
  assert.ok(edgeCrop.cy >= 0 && edgeCrop.cy <= 1);
  assert.ok(edgeCrop.zoom >= 1);
});

test('computeNextIndexAfterBatchAdvance advances past highest index on reverse Shift+Select', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}` }));
  // Reverse selection from 20 up to 15 (focused index 15) must advance to 21, never 16
  const reverseSel = new Set(['p20', 'p19', 'p18', 'p17', 'p16', 'p15']);
  assert.equal(computeNextIndexAfterBatchAdvance(list, reverseSel, 15), 21);

  // At the end of list, clamps cleanly to last index
  assert.equal(computeNextIndexAfterBatchAdvance(list, new Set(['p29', 'p28']), 28), 29);

  // Empty list returns -1
  assert.equal(computeNextIndexAfterBatchAdvance([], new Set(), 0), -1);
});

test('computeFileFingerprint and buildTagBindingsMap remain stable across folder relocation', () => {
  const original = makePhoto({
    id: 'orig_1',
    displayFilename: 'DSC_0421.NEF',
    rawExtension: 'NEF',
    fileSize: 31_457_280,
    lastModified: 1_710_000_111_000,
    filePath: 'D:/ShootA/Day1/DSC_0421.NEF',
    categoryIds: ['cat_bride'],
    rating: 4,
    rotation: 90,
  });
  const relocated = makePhoto({
    id: 'new_1',
    displayFilename: 'DSC_0421.NEF',
    rawExtension: 'NEF',
    fileSize: 31_457_280,
    lastModified: 1_710_000_111_000,
    filePath: 'E:/Archive/Relocated/DSC_0421.NEF',
  });

  const fpA = computeFileFingerprint(original);
  const fpB = computeFileFingerprint(relocated);
  assert.equal(fpA, fpB);

  const bindings = buildTagBindingsMap([original]);
  assert.deepEqual(bindings[fpA], {
    categoryIds: ['cat_bride'],
    rating: 4,
    rejected: false,
    rotation: 90,
  });
});

test('computeIncrementalResyncDiff isolates rejected subfolders/photos and relinks moved tags', () => {
  const kept = makePhoto({
    id: 'p_kept',
    displayFilename: 'DSC_0001.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/Root/DSC_0001.NEF',
    categoryIds: ['cat_vip'],
    rating: 5,
    fileSize: 20_000_000,
    lastModified: 1_700_000_000_000,
  });
  const movedOld = makePhoto({
    id: 'p_old_loc',
    displayFilename: 'DSC_0002.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/Root/OldDir/DSC_0002.NEF',
    relativePath: 'OldDir/DSC_0002.NEF',
    categoryIds: ['cat_ali'],
    rating: 3,
    rejected: false,
    rotation: 270,
    fileSize: 21_000_000,
    lastModified: 1_700_000_000_500,
  });
  const bindings = buildTagBindingsMap([kept, movedOld]);

  const freshMoved = makePhoto({
    id: 'p_fresh_moved',
    displayFilename: 'DSC_0002.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/Root/NewDir/DSC_0002.NEF',
    relativePath: 'NewDir/DSC_0002.NEF',
    fileSize: 21_000_000,
    lastModified: 1_700_000_000_500,
  });
  const inRejectedSub = makePhoto({
    id: 'p_rej_sub',
    displayFilename: 'DSC_0099.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/Root/Rejects/DSC_0099.NEF',
    relativePath: 'Rejects/DSC_0099.NEF',
    fileSize: 19_000_000,
    lastModified: 1_700_000_001_000,
  });
  const explicitlyRejected = makePhoto({
    id: 'p_rej_key',
    displayFilename: 'DSC_0100.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/Root/DSC_0100.NEF',
    fileSize: 18_000_000,
    lastModified: 1_700_000_002_000,
  });

  const diff = computeIncrementalResyncDiff(
    [kept, movedOld],
    [kept, freshMoved, inRejectedSub, explicitlyRejected],
    'src_1',
    'Root',
    {
      rootDiskPath: 'D:/Root',
      pruneMissingInSource: true,
      rejectedSubfolders: ['Rejects'],
      rejectedPhotoKeys: [computeFileFingerprint(explicitlyRejected)],
      tagBindings: bindings,
    }
  );

  assert.equal(diff.excludedByRejection.length, 2);
  assert.equal(diff.newlyAdded.length, 1);
  assert.equal(diff.relinkedByFingerprintCount, 1);
  assert.deepEqual(diff.newlyAdded[0].categoryIds, ['cat_ali']);
  assert.equal(diff.newlyAdded[0].rating, 3);
  assert.equal(diff.newlyAdded[0].rotation, 270);
  assert.equal(diff.removedPhotos.length, 1);
  assert.equal(diff.removedPhotos[0].id, 'p_old_loc');
});

test('transferFolderIntoTargetProject merges tags/categories by name and fileFingerprint across projects', () => {
  const sourceCategories: Category[] = [
    { id: 'src_cat_sara', name: 'Sara', color: '#f59e0b', viewCount: 0, createdAt: 1 },
    { id: 'src_cat_vip', name: 'VIP', color: '#10b981', viewCount: 0, createdAt: 2 },
  ];
  const targetCategories: Category[] = [
    { id: 'tgt_cat_sara', name: 'sara', color: '#f59e0b', viewCount: 0, createdAt: 1 },
  ];
  const sharedPhotoSrc = makePhoto({
    id: 'p_src_1',
    displayFilename: 'DSC_0500.NEF',
    rawExtension: 'NEF',
    filePath: 'D:/ProjA/Selects/DSC_0500.NEF',
    fileSize: 25_000_000,
    lastModified: 1_720_000_000_000,
    sourceId: 'folder_a',
    categoryIds: ['src_cat_sara', 'src_cat_vip'],
    rating: 4,
  });
  const targetExistingPhoto = makePhoto({
    id: 'p_tgt_1',
    displayFilename: 'DSC_0500.NEF',
    rawExtension: 'NEF',
    filePath: 'E:/ProjB/Copy/DSC_0500.NEF',
    fileSize: 25_000_000,
    lastModified: 1_720_000_000_000,
    sourceId: 'folder_b',
    categoryIds: [],
    rating: 2,
  });
  const targetProject: StudioProject = {
    id: 'proj_b',
    name: 'Project B',
    folderName: 'Project_B',
    sources: [{ id: 'folder_b', name: 'Copy', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1, lastSyncedAt: 1 }],
    createdAt: 1,
    updatedAt: 1,
    categories: targetCategories,
    photos: [targetExistingPhoto],
    contactSheetCrops: {},
    viewMode: 'grid',
    filterMode: 'all',
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    focusedPhotoId: null,
  };

  const result = transferFolderIntoTargetProject({
    sourceProjectSources: [
      { id: 'folder_a', name: 'Selects', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1, lastSyncedAt: 1 },
    ],
    sourceProjectPhotos: [sharedPhotoSrc],
    sourceProjectCategories: sourceCategories,
    targetProject,
    folderId: 'folder_a',
  });

  assert.equal(result.skippedDuplicates, 1);
  assert.equal(result.addedPhotosCount, 0);
  assert.equal(result.mergedTagsCount, 2);
  assert.equal(result.nextTargetProject.categories.length, 2);
  const vipCat = result.nextTargetProject.categories.find((c) => c.name === 'VIP');
  assert.ok(vipCat);
  const mergedPhoto = result.nextTargetProject.photos[0];
  assert.ok(mergedPhoto.categoryIds.includes('tgt_cat_sara'));
  assert.ok(mergedPhoto.categoryIds.includes(vipCat!.id));
  assert.equal(mergedPhoto.rating, 4);
});

test('DEFAULT_STUDIO_SETTINGS.promptNewProjectModal defaults to false for instant tab creation', () => {
  assert.equal(DEFAULT_STUDIO_SETTINGS.promptNewProjectModal, false);
});

test('thumbQueue cancelProject allows immediate re-enqueue of same photo ID without zombie promise', async () => {
  const queue = createPrioritizedQueue<string>(2, { perTaskTimeoutMs: 2000 });
  let firstRunCancelled = false;
  const firstPromise = queue.enqueue({
    id: 'photo_1',
    projectId: 'proj_a',
    run: (signal) =>
      new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => {
          firstRunCancelled = true;
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
        setTimeout(() => resolve('stale'), 500);
      }),
  });
  const firstOutcome = firstPromise.catch((err: unknown) => err);

  // Give microtask a tick so task starts
  await new Promise((r) => setTimeout(r, 15));
  queue.cancelProject('proj_a');

  const secondResult = await queue.enqueue({
    id: 'photo_1',
    projectId: 'proj_a',
    run: async () => 'fresh',
  });

  const firstErr = await firstOutcome;
  assert.equal(firstRunCancelled, true);
  assert.ok(firstErr instanceof Error && firstErr.name === 'AbortError');
  assert.equal(secondResult, 'fresh');
});

