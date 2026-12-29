import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDiskFolderMoveUpdates,
  applyDiskFolderRenameUpdates,
  assignPhotosToVirtualFolder,
  canMoveFolderIntoTarget,
  computeFolderTreeCounts,
  createVirtualFolder,
  filterPhotosByFolderIds,
  getDirectPhotosInFolder,
  getVirtualFolderPath,
  moveVirtualFolderInTree,
  removeProjectSource,
  syncSourcePhotoCounts,
} from './projectSources';
import { applyLumiRawProjectToPhotos, serializeLumiRawProject } from './projectFile';
import type { PhotoAsset, ProjectSource, StudioProject } from '../types/studio';

function makePhoto(id: string, filePath: string, sourceId = 'src_real'): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.NEF`,
    nefFilename: `${id}.NEF`,
    format: 'RAW',
    filePath,
    relativePath: `${id}.NEF`,
    sourceId,
    sourceLabel: 'Real Shoot',
    fileSize: 10_000_000,
    lastModified: 1_700_000_000_000,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250',
      iso: 100,
      dimensions: '8256x5504',
    },
  };
}

const realSource: ProjectSource = {
  id: 'src_real',
  name: 'Real Shoot',
  kind: 'folder',
  enabled: true,
  photoCount: 2,
  addedAt: 1,
  diskPath: 'D:\\Photos\\RealShoot',
  rootPath: 'D:\\Photos\\RealShoot',
};

test('virtual folder creation, nesting, metadata-only assign, counts, and non-destructive delete', () => {
  const parent = createVirtualFolder('Favorites', undefined, [realSource]);
  assert.equal(parent.kind, 'virtual');
  assert.equal(parent.relativePath, 'Favorites');

  const child = createVirtualFolder('Album Picks', parent.id, [realSource, parent]);
  assert.equal(child.parentSourceId, parent.id);
  assert.equal(getVirtualFolderPath(child, [realSource, parent, child]), 'Favorites/Album Picks');

  const sources = [realSource, parent, child];
  let photos = [
    makePhoto('DSC_1', 'D:\\Photos\\RealShoot\\DSC_1.NEF'),
    makePhoto('DSC_2', 'D:\\Photos\\RealShoot\\DSC_2.NEF'),
  ];

  // Assign DSC_1 to both parent and child -> real filePath and sourceId stay untouched!
  let res = assignPhotosToVirtualFolder(photos, ['DSC_1'], parent.id);
  assert.equal(res.addedCount, 1);
  res = assignPhotosToVirtualFolder(res.nextPhotos, ['DSC_1'], child.id);
  assert.equal(res.addedCount, 1);
  res = assignPhotosToVirtualFolder(res.nextPhotos, ['DSC_2'], child.id);
  photos = res.nextPhotos;

  assert.equal(photos[0].filePath, 'D:\\Photos\\RealShoot\\DSC_1.NEF');
  assert.equal(photos[0].sourceId, 'src_real');
  assert.deepEqual(photos[0].virtualFolderIds, [parent.id, child.id]);

  // Filtering by parent virtual folder includes child and deduplicates DSC_1
  const filteredParent = filterPhotosByFolderIds(photos, sources, [parent.id], true);
  assert.equal(filteredParent.length, 2);

  // Direct-only filtering by parent shows only DSC_1
  const filteredDirect = filterPhotosByFolderIds(photos, sources, [parent.id], false);
  assert.equal(filteredDirect.length, 1);
  assert.equal(filteredDirect[0].id, 'DSC_1');

  // Rollup counts deduplicate DSC_1 in parent virtual folder
  const counts = computeFolderTreeCounts(sources, photos);
  assert.equal(counts.direct[parent.id], 1);
  assert.equal(counts.direct[child.id], 2);
  assert.equal(counts.total[parent.id], 2);
  assert.equal(counts.total[realSource.id], 2);

  // syncSourcePhotoCounts tracks virtual counts accurately
  const synced = syncSourcePhotoCounts(sources, photos);
  assert.equal(synced.find((s) => s.id === parent.id)?.photoCount, 1);
  assert.equal(synced.find((s) => s.id === child.id)?.photoCount, 2);

  // Deleting parent virtual folder cascades to child virtual folder, NEVER deletes photos!
  const removed = removeProjectSource(sources, photos, parent.id);
  assert.equal(removed.removedCount, 0);
  assert.equal(removed.nextPhotos.length, 2);
  assert.equal(removed.nextSources.length, 1);
  assert.equal(removed.nextSources[0].id, 'src_real');
  assert.equal(removed.nextPhotos[0].virtualFolderIds, undefined);
  assert.equal(removed.nextPhotos[0].filePath, 'D:\\Photos\\RealShoot\\DSC_1.NEF');
});

test('virtual folders and virtualFolderIds round-trip cleanly through .lumiraw serialization', () => {
  const vf = createVirtualFolder('Web Delivery', undefined, [realSource]);
  const photo = {
    ...makePhoto('DSC_9', 'D:\\Photos\\RealShoot\\DSC_9.NEF'),
    virtualFolderIds: [vf.id],
  };
  const project: StudioProject = {
    id: 'proj_1',
    name: 'Test',
    folderName: 'RealShoot',
    sources: [realSource, vf],
    categories: [],
    photos: [photo],
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    filterMode: 'all',
    viewMode: 'grid',
    thumbnailSize: 180,
    focusedPhotoId: null,
    contactSheetCrops: {},
    createdAt: 1,
    updatedAt: 2,
  };

  const file = serializeLumiRawProject(project);
  assert.equal(file.sources.find((s) => s.id === vf.id)?.kind, 'virtual');
  assert.deepEqual(file.photos.DSC_9.virtualFolderIds, [vf.id]);

  const restored = applyLumiRawProjectToPhotos(file, [makePhoto('DSC_9', '')]);
  assert.deepEqual(restored[0].virtualFolderIds, [vf.id]);
  assert.equal(restored[0].filePath, 'D:\\Photos\\RealShoot\\DSC_9.NEF');
});

test('canMoveFolderIntoTarget guards self, same-parent, cycles, and disk/virtual mismatch', () => {
  const vfParent = createVirtualFolder('Clients', undefined, [realSource]);
  const vfChild = createVirtualFolder('Hero', vfParent.id, [realSource, vfParent]);
  const vfOther = createVirtualFolder('Archive', undefined, [realSource, vfParent, vfChild]);
  const diskSub: ProjectSource = {
    id: 'src_sub',
    name: 'Sub',
    kind: 'folder',
    enabled: true,
    photoCount: 1,
    addedAt: 2,
    parentSourceId: 'src_real',
    diskPath: 'D:\\Photos\\RealShoot\\Sub',
    rootPath: 'D:\\Photos\\RealShoot\\Sub',
    relativePath: 'Sub',
  };
  const sources = [realSource, diskSub, vfParent, vfChild, vfOther];

  assert.deepEqual(canMoveFolderIntoTarget(sources, vfParent.id, vfParent.id), {
    allowed: false,
    reason: 'self',
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, vfChild.id, vfParent.id), {
    allowed: false,
    reason: 'same-parent',
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, vfParent.id, vfChild.id), {
    allowed: false,
    reason: 'cycle',
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, vfParent.id, realSource.id), {
    allowed: false,
    reason: 'incompatible',
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, diskSub.id, vfOther.id), {
    allowed: false,
    reason: 'incompatible',
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, vfChild.id, null), {
    allowed: true,
  });
  assert.deepEqual(canMoveFolderIntoTarget(sources, vfChild.id, vfOther.id), {
    allowed: true,
  });
});

test('moveVirtualFolderInTree updates parentSourceId and descendant relativePaths', () => {
  const vfA = createVirtualFolder('A', undefined, []);
  const vfB = createVirtualFolder('B', vfA.id, [vfA]);
  const vfC = createVirtualFolder('C', undefined, [vfA, vfB]);

  const movedIn = moveVirtualFolderInTree([vfA, vfB, vfC], vfA.id, vfC.id);
  assert.equal(movedIn.find((s) => s.id === vfA.id)?.parentSourceId, vfC.id);
  assert.equal(movedIn.find((s) => s.id === vfA.id)?.relativePath, 'C/A');
  assert.equal(movedIn.find((s) => s.id === vfB.id)?.relativePath, 'C/A/B');

  const movedRoot = moveVirtualFolderInTree(movedIn, vfB.id, null);
  assert.equal(movedRoot.find((s) => s.id === vfB.id)?.parentSourceId, undefined);
  assert.equal(movedRoot.find((s) => s.id === vfB.id)?.relativePath, 'B');
});

test('applyDiskFolderMoveUpdates and applyDiskFolderRenameUpdates rebase paths and mark isRenamed', () => {
  const child: ProjectSource = {
    id: 'src_child',
    name: 'Ceremony',
    kind: 'folder',
    enabled: true,
    photoCount: 1,
    addedAt: 2,
    parentSourceId: 'src_real',
    diskPath: 'D:\\Photos\\RealShoot\\Ceremony',
    rootPath: 'D:\\Photos\\RealShoot\\Ceremony',
    relativePath: 'Ceremony',
  };
  const dest: ProjectSource = {
    id: 'src_dest',
    name: 'Sorted',
    kind: 'folder',
    enabled: true,
    photoCount: 0,
    addedAt: 3,
    diskPath: 'D:\\Photos\\Sorted',
    rootPath: 'D:\\Photos\\Sorted',
  };
  const photos = [
    makePhoto('P1', 'D:\\Photos\\RealShoot\\P1.NEF', 'src_real'),
    makePhoto('P2', 'D:\\Photos\\RealShoot\\Ceremony\\P2.NEF', 'src_child'),
  ];

  assert.equal(getDirectPhotosInFolder(photos, realSource).length, 1);
  assert.equal(getDirectPhotosInFolder(photos, realSource)[0].id, 'P1');

  const moved = applyDiskFolderMoveUpdates(
    [realSource, child, dest],
    photos,
    'src_child',
    'src_dest',
    'D:\\Photos\\Sorted\\Ceremony'
  );
  assert.equal(moved.nextSources.find((s) => s.id === 'src_child')?.parentSourceId, 'src_dest');
  assert.equal(
    moved.nextPhotos.find((p) => p.id === 'P2')?.filePath,
    'D:\\Photos\\Sorted\\Ceremony\\P2.NEF'
  );

  const renamed = applyDiskFolderRenameUpdates(
    moved.nextSources,
    moved.nextPhotos,
    'src_child',
    'Main Ceremony',
    'D:\\Photos\\Sorted\\Main Ceremony'
  );
  const renamedSrc = renamed.nextSources.find((s) => s.id === 'src_child');
  assert.equal(renamedSrc?.name, 'Main Ceremony');
  assert.equal(renamedSrc?.isRenamed, true);
  assert.equal(
    renamed.nextPhotos.find((p) => p.id === 'P2')?.filePath,
    'D:\\Photos\\Sorted\\Main Ceremony\\P2.NEF'
  );
});

