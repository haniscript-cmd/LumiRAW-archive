import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PhotoAsset, ProjectSource, StudioProject } from '../types/studio';
import {
  applyDiskFolderMoveUpdates,
  buildFolderPhotoIndex,
  canMoveFolderIntoTarget,
  deduplicatePhotos,
  getTopLevelResyncRoots,
  normalizeCanonicalDiskPath,
  normPath,
  reconcileResyncedSourcePhotos,
} from './projectSources';
import {
  clearActiveDraggedFolderId,
  getActiveDraggedFolderId,
  setActiveDraggedFolderId,
  transferFolderIntoTargetProject,
} from './gridSelectionAndDrag';
import { computeFilteredPhotos } from './cullingLogic';
import { FULL_RES_CACHE_LIMIT } from './rawPreviewCache';

function makePhoto(overrides: Partial<PhotoAsset> & { id: string; basename: string }): PhotoAsset {
  return {
    id: overrides.id,
    basename: overrides.basename,
    displayFilename: overrides.displayFilename ?? `${overrides.basename}.NEF`,
    format: overrides.format ?? 'RAW',
    fileSize: overrides.fileSize ?? 1024,
    lastModified: overrides.lastModified ?? 1000,
    thumbnailUrl: overrides.thumbnailUrl ?? '',
    fullResUrl: overrides.fullResUrl ?? '',
    categoryIds: overrides.categoryIds ?? [],
    rejected: overrides.rejected ?? false,
    rotation: overrides.rotation ?? 0,
    rating: overrides.rating ?? 0,
    exif: overrides.exif ?? {
      camera: 'Nikon Z6',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250',
      iso: 400,
      dimensions: '6000 × 4000',
    },
    sourceId: overrides.sourceId,
    sourceLabel: overrides.sourceLabel,
    filePath: overrides.filePath,
    nefPath: overrides.nefPath,
    jpgPath: overrides.jpgPath,
    relativePath: overrides.relativePath,
    virtualFolderIds: overrides.virtualFolderIds,
  };
}

function makeSource(overrides: Partial<ProjectSource> & { id: string; name: string }): ProjectSource {
  return {
    id: overrides.id,
    name: overrides.name,
    kind: overrides.kind ?? 'folder',
    enabled: overrides.enabled ?? true,
    addedAt: overrides.addedAt ?? 1000,
    photoCount: overrides.photoCount ?? 0,
    parentSourceId: overrides.parentSourceId,
    relativePath: overrides.relativePath,
    diskPath: overrides.diskPath,
    rootPath: overrides.rootPath,
  };
}

function makeProject(overrides: Partial<StudioProject> & { id: string; name: string }): StudioProject {
  return {
    id: overrides.id,
    name: overrides.name,
    icon: 'folder',
    color: '#A3E635',
    createdAt: 1000,
    updatedAt: 1000,
    folderName: overrides.name,
    photos: overrides.photos ?? [],
    categories: overrides.categories ?? [],
    sources: overrides.sources ?? [],
    contactSheetCrops: {},
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    filterMode: 'all',
    viewMode: 'grid',
    focusedPhotoId: null,
    isDirty: false,
  };
}

describe('Phase 2 & 2.5: Canonical Deduplication & Resync Hygiene', () => {
  it('normalizes Windows paths identically regardless of slashes, casing, dot segments, or trailing slashes', () => {
    const a = normalizeCanonicalDiskPath('D:\\Photos\\Shoot\\Sub\\..\\IMG_0142.NEF');
    const b = normPath('d:/photos/shoot/img_0142.nef');
    const c = normPath('D:\\Photos\\Shoot\\');
    const d = normPath('d:/photos/shoot');
    assert.equal(a, b);
    assert.equal(a, 'd:/photos/shoot/img_0142.nef');
    assert.equal(c, d);
    assert.equal(normPath(''), '');
  });

  it('keeps only top-level root folder sources for single-pass recursive Resync', () => {
    const sources: ProjectSource[] = [
      makeSource({ id: 'rootA', name: 'Shoot', kind: 'folder', diskPath: 'D:\\Shoot' }),
      makeSource({ id: 'nestedRoot', name: 'Selects', kind: 'folder', diskPath: 'D:\\Shoot\\Selects' }),
      makeSource({ id: 'childA', name: 'Day1', kind: 'folder', parentSourceId: 'rootA', diskPath: 'D:\\Shoot\\Day1' }),
      makeSource({ id: 'rootB', name: 'Archive', kind: 'folder', diskPath: 'E:\\Archive' }),
      makeSource({ id: 'virt', name: 'Favorites', kind: 'virtual' }),
    ];

    const roots = getTopLevelResyncRoots(sources);
    assert.deepEqual(roots.map((s) => s.id), ['rootA', 'rootB']);
  });

  it('deduplicatePhotos checks filePath/nefPath/jpgPath and keeps richest user metadata', () => {
    const rawList: PhotoAsset[] = [
      makePhoto({
        id: 'empty_dup',
        basename: 'DSC_0321',
        filePath: 'D:\\Shoot\\DSC_0321.NEF',
        nefPath: 'D:\\Shoot\\DSC_0321.NEF',
        rating: 0,
        categoryIds: [],
      }),
      makePhoto({
        id: 'rich_dup',
        basename: 'DSC_0321',
        filePath: 'd:/shoot/dsc_0321.nef',
        nefPath: 'd:/shoot/dsc_0321.nef',
        rating: 5,
        rejected: false,
        categoryIds: ['cat_client', 'cat_hero'],
        virtualFolderIds: ['virt_picks'],
      }),
    ];

    const cleaned = deduplicatePhotos(rawList);
    assert.equal(cleaned.removedCount, 1);
    assert.equal(cleaned.photos.length, 1);
    assert.equal(cleaned.photos[0].rating, 5);
    assert.deepEqual(cleaned.photos[0].categoryIds, ['cat_client', 'cat_hero']);
    assert.deepEqual(cleaned.photos[0].virtualFolderIds, ['virt_picks']);
  });

  it('prevents root <-> subfolder duplication on Resync, preserves edits, and prunes missing disk files', () => {
    const existing: PhotoAsset[] = [
      makePhoto({
        id: 'p_root_1',
        basename: 'DSC_0001',
        sourceId: 'src_root',
        sourceLabel: 'Root',
        filePath: 'D:\\Shoot\\DSC_0001.NEF',
        nefPath: 'D:\\Shoot\\DSC_0001.NEF',
        rating: 4,
        categoryIds: ['cat_fav'],
      }),
      makePhoto({
        id: 'p_sub_1',
        basename: 'DSC_0142',
        sourceId: 'src_sub',
        sourceLabel: 'Selects',
        filePath: 'D:\\Shoot\\Selects\\DSC_0142.NEF',
        nefPath: 'D:\\Shoot\\Selects\\DSC_0142.NEF',
        rotation: 90,
      }),
      makePhoto({
        id: 'p_deleted',
        basename: 'DSC_9999',
        sourceId: 'src_root',
        sourceLabel: 'Root',
        filePath: 'D:\\Shoot\\DSC_9999.NEF',
        nefPath: 'D:\\Shoot\\DSC_9999.NEF',
      }),
    ];

    const fresh: PhotoAsset[] = [
      makePhoto({
        id: 'f1',
        basename: 'DSC_0001',
        filePath: 'd:/shoot/dsc_0001.nef',
        nefPath: 'd:/shoot/dsc_0001.nef',
      }),
      makePhoto({
        id: 'f2',
        basename: 'DSC_0142',
        filePath: 'd:/shoot/selects/dsc_0142.nef',
        nefPath: 'd:/shoot/selects/dsc_0142.nef',
      }),
      makePhoto({
        id: 'f2_dup',
        basename: 'DSC_0142',
        filePath: 'D:\\Shoot\\Selects\\DSC_0142.NEF',
        nefPath: 'D:\\Shoot\\Selects\\DSC_0142.NEF',
      }),
      makePhoto({
        id: 'f3',
        basename: 'DSC_0200',
        filePath: 'D:\\Shoot\\DSC_0200.NEF',
        nefPath: 'D:\\Shoot\\DSC_0200.NEF',
      }),
    ];

    const res = reconcileResyncedSourcePhotos(existing, fresh, 'src_root', 'Root', {
      pruneMissingInSource: true,
    });

    assert.equal(res.newlyAdded.length, 1);
    assert.equal(res.newlyAdded[0].basename, 'DSC_0200');
    assert.equal(res.prunedCount, 1);
    assert.equal(res.nextPhotos.length, 3);
    assert.equal(res.nextPhotos.some((p) => p.basename === 'DSC_9999'), false);

    const sub = res.nextPhotos.find((p) => p.basename === 'DSC_0142')!;
    assert.equal(sub.sourceId, 'src_sub');
    assert.equal(sub.rotation, 90);

    const root = res.nextPhotos.find((p) => p.basename === 'DSC_0001')!;
    assert.equal(root.rating, 4);
    assert.deepEqual(root.categoryIds, ['cat_fav']);
  });
});

describe('Phase 2.5: Root-to-Root Disk Folder Nesting & Cache Cap', () => {
  it('allows nesting one root disk folder inside another while blocking self and descendant cycles', () => {
    const sources: ProjectSource[] = [
      makeSource({ id: 'rootA', name: 'ProjectA', kind: 'folder', diskPath: 'D:\\ProjectA', rootPath: 'D:\\ProjectA' }),
      makeSource({ id: 'rootB', name: 'ProjectB', kind: 'folder', diskPath: 'D:\\ProjectB', rootPath: 'D:\\ProjectB' }),
      makeSource({ id: 'subB', name: 'SubB', kind: 'folder', parentSourceId: 'rootB', diskPath: 'D:\\ProjectB\\SubB' }),
    ];
    const photos: PhotoAsset[] = [
      makePhoto({
        id: 'pb1',
        basename: 'DSC_1001',
        sourceId: 'rootB',
        filePath: 'D:\\ProjectB\\DSC_1001.NEF',
        nefPath: 'D:\\ProjectB\\DSC_1001.NEF',
      }),
      makePhoto({
        id: 'pb2',
        basename: 'DSC_1002',
        sourceId: 'subB',
        filePath: 'D:\\ProjectB\\SubB\\DSC_1002.NEF',
        nefPath: 'D:\\ProjectB\\SubB\\DSC_1002.NEF',
      }),
    ];

    assert.equal(canMoveFolderIntoTarget(sources, 'rootB', 'rootA').allowed, true);
    assert.equal(canMoveFolderIntoTarget(sources, 'rootB', 'rootB').allowed, false);
    assert.equal(canMoveFolderIntoTarget(sources, 'rootB', 'subB').allowed, false);

    const moved = applyDiskFolderMoveUpdates(
      sources,
      photos,
      'rootB',
      'rootA',
      'D:\\ProjectA\\ProjectB'
    );
    const updatedB = moved.nextSources.find((s) => s.id === 'rootB')!;
    const updatedSubB = moved.nextSources.find((s) => s.id === 'subB')!;
    assert.equal(updatedB.parentSourceId, 'rootA');
    assert.equal(updatedB.diskPath, 'D:\\ProjectA\\ProjectB');
    assert.equal(updatedSubB.diskPath, 'D:\\ProjectA\\ProjectB\\SubB');
    assert.equal(
      moved.nextPhotos.find((p) => p.id === 'pb1')?.filePath,
      'D:\\ProjectA\\ProjectB\\DSC_1001.NEF'
    );
    assert.equal(
      moved.nextPhotos.find((p) => p.id === 'pb2')?.filePath,
      'D:\\ProjectA\\ProjectB\\SubB\\DSC_1002.NEF'
    );
    assert.deepEqual(
      getTopLevelResyncRoots(moved.nextSources).map((s) => s.id),
      ['rootA']
    );
  });

  it('caps Loupe full-res / True-RAW LRU cache strictly to 12 entries', () => {
    assert.equal(FULL_RES_CACHE_LIMIT, 12);
  });
});

describe('Phase 2: Memoized Folder Photo Index', () => {
  it('computes direct/total counts and naturally sorted buckets in one pass', () => {
    const sources: ProjectSource[] = [
      makeSource({ id: 'root', name: 'Root', kind: 'folder', diskPath: 'D:\\Root' }),
      makeSource({ id: 'child', name: 'Child', kind: 'folder', parentSourceId: 'root', diskPath: 'D:\\Root\\Child' }),
      makeSource({ id: 'virt', name: 'Picks', kind: 'virtual' }),
    ];
    const photos: PhotoAsset[] = [
      makePhoto({ id: '1', basename: 'IMG_10', displayFilename: 'IMG_10.JPG', format: 'JPG', sourceId: 'root', virtualFolderIds: ['virt'] }),
      makePhoto({ id: '2', basename: 'IMG_2', displayFilename: 'IMG_2.JPG', format: 'JPG', sourceId: 'root' }),
      makePhoto({ id: '3', basename: 'IMG_1', displayFilename: 'IMG_1.NEF', format: 'RAW', sourceId: 'child', virtualFolderIds: ['virt'] }),
    ];

    const idx = buildFolderPhotoIndex(sources, photos);
    assert.equal(idx.direct.root, 2);
    assert.equal(idx.direct.child, 1);
    assert.equal(idx.total.root, 3);
    assert.equal(idx.total.child, 1);
    assert.equal(idx.direct.virt, 2);
    assert.equal(idx.total.virt, 2);
    assert.deepEqual(
      idx.directBySourceId.get('root')?.map((p) => p.displayFilename),
      ['IMG_2.JPG', 'IMG_10.JPG']
    );
  });
});

describe('Phase 2: Cross-Project Folder Transfer', () => {
  it('clones disk folder hierarchy + photos into target project with collision-free IDs and disk path integrity', () => {
    const srcSources: ProjectSource[] = [
      makeSource({ id: 's1', name: 'Wedding', kind: 'folder', diskPath: 'D:\\Wedding', rootPath: 'D:\\Wedding' }),
      makeSource({ id: 's2', name: 'Ceremony', kind: 'folder', parentSourceId: 's1', diskPath: 'D:\\Wedding\\Ceremony' }),
    ];
    const srcPhotos: PhotoAsset[] = [
      makePhoto({ id: 'p1', basename: 'DSC_0001', sourceId: 's1', filePath: 'D:\\Wedding\\DSC_0001.NEF', nefPath: 'D:\\Wedding\\DSC_0001.NEF' }),
      makePhoto({ id: 'p2', basename: 'DSC_0002', sourceId: 's2', filePath: 'D:\\Wedding\\Ceremony\\DSC_0002.NEF', nefPath: 'D:\\Wedding\\Ceremony\\DSC_0002.NEF' }),
    ];
    const target = makeProject({
      id: 'proj_b',
      name: 'Client Delivery',
      sources: [makeSource({ id: 's1', name: 'Existing', kind: 'folder', diskPath: 'D:\\Other' })],
      photos: [
        makePhoto({ id: 'existing_p1', basename: 'DSC_0001', sourceId: 's1', filePath: 'D:\\Wedding\\DSC_0001.NEF', nefPath: 'D:\\Wedding\\DSC_0001.NEF' }),
      ],
    });

    const out = transferFolderIntoTargetProject({
      sourceProjectSources: srcSources,
      sourceProjectPhotos: srcPhotos,
      targetProject: target,
      folderId: 's1',
    });

    assert.equal(out.rootFolderName, 'Wedding');
    assert.deepEqual(out.transferredSourceIds, ['s1', 's2']);
    assert.equal(out.addedPhotosCount, 1);
    assert.equal(out.skippedDuplicates, 1);
    assert.equal(out.nextTargetProject.sources?.length, 3);
    const clonedWedding = out.nextTargetProject.sources!.find((s) => s.name === 'Wedding')!;
    const clonedCeremony = out.nextTargetProject.sources!.find((s) => s.name === 'Ceremony')!;
    assert.notEqual(clonedWedding.id, 's1');
    assert.equal(clonedCeremony.parentSourceId, clonedWedding.id);
    assert.equal(clonedWedding.diskPath, 'D:\\Wedding');
    assert.equal(clonedCeremony.diskPath, 'D:\\Wedding\\Ceremony');
    assert.equal(out.nextTargetProject.photos.length, 2);
  });

  it('tracks active dragged folder ID cleanly for cross-project tab drop', () => {
    clearActiveDraggedFolderId(0);
    assert.equal(getActiveDraggedFolderId(), null);
    setActiveDraggedFolderId('folder_abc');
    assert.equal(getActiveDraggedFolderId(), 'folder_abc');
    clearActiveDraggedFolderId(0);
    assert.equal(getActiveDraggedFolderId(), null);
  });

  it('clones virtual folder and merges virtualFolderIds for already-present photos', () => {
    const srcSources: ProjectSource[] = [
      makeSource({ id: 'v1', name: 'Album Picks', kind: 'virtual' }),
    ];
    const srcPhotos: PhotoAsset[] = [
      makePhoto({ id: 'vp1', basename: 'DSC_0142', filePath: 'D:\\Shoot\\DSC_0142.NEF', virtualFolderIds: ['v1'] }),
      makePhoto({ id: 'vp2', basename: 'DSC_0158', filePath: 'D:\\Shoot\\DSC_0158.NEF', virtualFolderIds: ['v1'] }),
    ];
    const target = makeProject({
      id: 'proj_c',
      name: 'Retouch',
      photos: [
        makePhoto({ id: 'tp1', basename: 'DSC_0142', filePath: 'D:\\Shoot\\DSC_0142.NEF', virtualFolderIds: [] }),
      ],
    });

    const out = transferFolderIntoTargetProject({
      sourceProjectSources: srcSources,
      sourceProjectPhotos: srcPhotos,
      targetProject: target,
      folderId: 'v1',
    });

    assert.equal(out.addedPhotosCount, 1);
    assert.equal(out.skippedDuplicates, 1);
    const clonedV = out.nextTargetProject.sources!.find((s) => s.name === 'Album Picks')!;
    const mergedPhoto = out.nextTargetProject.photos.find((p) => p.basename === 'DSC_0142')!;
    assert.ok(mergedPhoto.virtualFolderIds?.includes(clonedV.id));
  });
});

describe('Phase 2: Scoped-First Grid Search with Cross-Folder Fallback', () => {
  it('supports Persian/English multi-token list across scoped primary and cross-folder fallback', () => {
    const allPhotos: PhotoAsset[] = [
      makePhoto({ id: 'a', basename: 'DSC_0142', sourceId: 'folderA', sourceLabel: 'Folder A' }),
      makePhoto({ id: 'b', basename: 'DSC_0158', sourceId: 'folderB', sourceLabel: 'Folder B' }),
      makePhoto({ id: 'c', basename: 'DSC_0999', sourceId: 'folderB', sourceLabel: 'Folder B' }),
    ];
    const query = '۰۱۴۲, 0158';
    const primary = computeFilteredPhotos(
      allPhotos.filter((p) => p.sourceId === 'folderA'),
      'all',
      [],
      'ALL',
      query
    );
    const primaryIds = new Set(primary.map((p) => p.id));
    const fallback = computeFilteredPhotos(allPhotos, 'all', [], 'ALL', query).filter(
      (p) => !primaryIds.has(p.id)
    );

    assert.deepEqual(primary.map((p) => p.basename), ['DSC_0142']);
    assert.deepEqual(fallback.map((p) => p.basename), ['DSC_0158']);
  });
});
