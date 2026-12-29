import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRelativePathFromRoot,
  isAbsoluteDiskPath,
  joinDiskPaths,
  normalizeDiskPath,
  rehydrateProjectPaths,
} from './pathRehydration';
import { resolvePhotoDiskPath } from './nativeBridge';
import { serializeLumiRawProject, applyLumiRawProjectToPhotos } from './projectFile';
import { reconcileResyncedSourcePhotos } from './projectSources';
import type { PhotoAsset, ProjectSource, StudioProject } from '../types/studio';

function makePhoto(overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id: 'p1',
    basename: 'DSC_0001',
    displayFilename: 'DSC_0001.NEF',
    nefFilename: 'DSC_0001.NEF',
    format: 'RAW',
    fileSize: 25_000_000,
    lastModified: 1730000000000,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm f/1.2',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/500',
      iso: 200,
      dimensions: '8256x5504',
    },
    ...overrides,
  };
}

function makeSource(overrides: Partial<ProjectSource> = {}): ProjectSource {
  return {
    id: 'src_main',
    name: 'Wedding Shoot',
    kind: 'folder',
    enabled: true,
    photoCount: 1,
    addedAt: 1730000000000,
    ...overrides,
  };
}

test('normalizeDiskPath and isAbsoluteDiskPath handle Windows and POSIX paths', () => {
  assert.equal(isAbsoluteDiskPath('C:\\Photos\\Day 1\\a.NEF'), true);
  assert.equal(isAbsoluteDiskPath('D:/Shoot/RAW'), true);
  assert.equal(isAbsoluteDiskPath('\\\\NAS\\Share\\Shoot'), true);
  assert.equal(isAbsoluteDiskPath('/Volumes/SSD/Shoot'), true);
  assert.equal(isAbsoluteDiskPath('Day 1/DSC_0001.NEF'), false);
  assert.equal(isAbsoluteDiskPath(''), false);

  assert.equal(normalizeDiskPath('C:/Photos//Day 1/'), 'C:\\Photos\\Day 1');
  assert.equal(normalizeDiskPath('/Volumes//SSD/Shoot/'), '/Volumes/SSD/Shoot');
});

test('joinDiskPaths and computeRelativePathFromRoot round-trip Windows paths', () => {
  const joined = joinDiskPaths('E:\\Events\\2026\\', 'Day 1/Portraits/DSC_0010.NEF');
  assert.equal(joined, 'E:\\Events\\2026\\Day 1\\Portraits\\DSC_0010.NEF');

  const rel = computeRelativePathFromRoot(
    'e:\\events\\2026',
    'E:\\Events\\2026\\Day 1\\Portraits\\DSC_0010.NEF'
  );
  assert.equal(rel, 'Day 1/Portraits/DSC_0010.NEF');
});

test('rehydrateProjectPaths reconstructs missing/relative filePath from source root + relativePath', () => {
  const sources = [
    makeSource({ id: 'src_root', diskPath: 'F:\\Shoots\\ClientA\\' }),
    makeSource({
      id: 'src_sub',
      parentSourceId: 'src_root',
      relativePath: 'Ceremony',
      name: 'Ceremony',
    }),
  ];

  const photos = [
    makePhoto({
      id: 'p1',
      sourceId: 'src_root',
      relativePath: 'DSC_0001.NEF',
      filePath: undefined,
    }),
    makePhoto({
      id: 'p2',
      sourceId: 'src_sub',
      displayFilename: 'DSC_0002.NEF',
      nefFilename: 'DSC_0002.NEF',
      filePath: 'DSC_0002.NEF', // malformed relative path
    }),
  ];

  const result = rehydrateProjectPaths({ sources, photos });
  assert.ok(result.repairedCount >= 2);
  assert.equal(result.sources[0].rootPath, 'F:\\Shoots\\ClientA');
  assert.equal(result.sources[1].rootPath, 'F:\\Shoots\\ClientA\\Ceremony');
  assert.equal(result.photos[0].filePath, 'F:\\Shoots\\ClientA\\DSC_0001.NEF');
  assert.equal(result.photos[0].nefPath, 'F:\\Shoots\\ClientA\\DSC_0001.NEF');
  assert.equal(result.photos[1].filePath, 'F:\\Shoots\\ClientA\\Ceremony\\DSC_0002.NEF');
});

test('resolvePhotoDiskPath falls back to matching source root + relativePath when direct paths missing', () => {
  const sources = [
    makeSource({ id: 'src_1', rootPath: 'D:\\Catalog\\Shoot1' }),
  ];
  const photo = makePhoto({
    sourceId: 'src_1',
    relativePath: 'Selects/DSC_0001.NEF',
    filePath: '',
    nefPath: '',
  });
  assert.equal(
    resolvePhotoDiskPath(photo, 'any', sources),
    'D:\\Catalog\\Shoot1\\Selects\\DSC_0001.NEF'
  );
});

test('serializeLumiRawProject and applyLumiRawProjectToPhotos persist rootPath and relativePath', () => {
  const source = makeSource({ id: 'src_1', diskPath: 'C:\\Shoots\\Spring' });
  const photo = makePhoto({
    id: 'p1',
    sourceId: 'src_1',
    filePath: 'C:\\Shoots\\Spring\\Portraits\\DSC_0001.NEF',
    nefPath: 'C:\\Shoots\\Spring\\Portraits\\DSC_0001.NEF',
  });
  const project: StudioProject = {
    id: 'proj_1',
    name: 'Spring',
    folderName: 'Spring',
    sources: [source],
    categories: [],
    photos: [photo],
    contactSheetCrops: {},
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    filterMode: 'all',
    viewMode: 'grid',
    focusedPhotoId: null,
    createdAt: 1,
    updatedAt: 2,
  };

  const file = serializeLumiRawProject(project);
  assert.equal(file.sources[0].rootPath, 'C:\\Shoots\\Spring');
  assert.equal(file.photos.DSC_0001.relativePath, 'Portraits/DSC_0001.NEF');

  const stripped = [makePhoto({ id: 'p1', sourceId: 'src_1', filePath: undefined, nefPath: undefined })];
  const restored = applyLumiRawProjectToPhotos(file, stripped);
  assert.equal(restored[0].filePath, 'C:\\Shoots\\Spring\\Portraits\\DSC_0001.NEF');
  assert.equal(restored[0].relativePath, 'Portraits/DSC_0001.NEF');
});

test('reconcileResyncedSourcePhotos re-binds disk paths on existing photos matched by relativePath or filename', () => {
  const existing = [
    makePhoto({
      id: 'p1',
      sourceId: 'src_1',
      categoryIds: ['cat_vip'],
      rating: 5,
      filePath: undefined,
      relativePath: undefined,
    }),
  ];
  const fresh = [
    makePhoto({
      id: 'fresh_1',
      filePath: 'G:\\Restored\\DSC_0001.NEF',
      nefPath: 'G:\\Restored\\DSC_0001.NEF',
      relativePath: 'DSC_0001.NEF',
    }),
  ];

  const res = reconcileResyncedSourcePhotos(existing, fresh, 'src_1', 'Shoot');
  assert.equal(res.preservedCount, 1);
  assert.equal(res.reboundPathCount, 1);
  assert.equal(res.nextPhotos[0].filePath, 'G:\\Restored\\DSC_0001.NEF');
  assert.equal(res.nextPhotos[0].relativePath, 'DSC_0001.NEF');
  assert.deepEqual(res.nextPhotos[0].categoryIds, ['cat_vip']);
  assert.equal(res.nextPhotos[0].rating, 5);
});
