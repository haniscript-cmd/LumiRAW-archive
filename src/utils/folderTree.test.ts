import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFolderTreeCounts,
  createProjectSource,
  filterPhotosByFolderSelection,
  groupScannedEntriesBySubfolder,
  resolveSourceDiskPath,
} from './projectSources';
import {
  joinProjectFilePath,
  parseLumiRawProject,
  sanitizeProjectFilename,
  serializeLumiRawProject,
} from './projectFile';
import { PhotoAsset, StudioProject } from '../types/studio';

function makePhoto(id: string, sourceId: string): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.NEF`,
    format: 'NEF',
    fileSize: 0,
    lastModified: 0,
    thumbnailUrl: '',
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm f/1.8',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250',
      iso: 200,
      dimensions: '8256x5504',
    },
    categoryIds: [],
    rejected: false,
    rating: 0,
    rotation: 0,
    sourceId,
  };
}

test('filterPhotosByFolderSelection handles All, direct-only, and includeSubfolders', () => {
  const root = createProjectSource({ id: 'root', name: 'Wedding', kind: 'folder', diskPath: 'D:\\Wedding' });
  const day1 = createProjectSource({
    id: 'day1',
    name: 'Day 1',
    kind: 'folder',
    parentSourceId: 'root',
    relativePath: 'Day 1',
  });
  const portraits = createProjectSource({
    id: 'portraits',
    name: 'Portraits',
    kind: 'folder',
    parentSourceId: 'day1',
    relativePath: 'Day 1/Portraits',
  });
  const sources = [root, day1, portraits];
  const photos = [
    makePhoto('p1', 'root'),
    makePhoto('p2', 'day1'),
    makePhoto('p3', 'portraits'),
    makePhoto('p4', 'portraits'),
  ];

  assert.equal(filterPhotosByFolderSelection(photos, sources, null, true).length, 4);
  assert.deepEqual(
    filterPhotosByFolderSelection(photos, sources, 'root', false).map((p) => p.id),
    ['p1']
  );
  assert.deepEqual(
    filterPhotosByFolderSelection(photos, sources, 'root', true).map((p) => p.id),
    ['p1', 'p2', 'p3', 'p4']
  );
  assert.deepEqual(
    filterPhotosByFolderSelection(photos, sources, 'day1', true).map((p) => p.id),
    ['p2', 'p3', 'p4']
  );
  assert.deepEqual(
    filterPhotosByFolderSelection(photos, sources, 'day1', false).map((p) => p.id),
    ['p2']
  );
});

test('computeFolderTreeCounts computes direct and recursive rollup counts accurately', () => {
  const root = createProjectSource({ id: 'r', name: 'Shoot', kind: 'folder' });
  const subA = createProjectSource({ id: 'a', name: 'A', kind: 'folder', parentSourceId: 'r' });
  const subB = createProjectSource({ id: 'b', name: 'B', kind: 'folder', parentSourceId: 'a' });
  const sources = [root, subA, subB];
  const photos = [makePhoto('1', 'r'), makePhoto('2', 'a'), makePhoto('3', 'b'), makePhoto('4', 'b')];

  const counts = computeFolderTreeCounts(sources, photos);
  assert.equal(counts.direct.r, 1);
  assert.equal(counts.direct.a, 1);
  assert.equal(counts.direct.b, 2);
  assert.equal(counts.total.r, 4);
  assert.equal(counts.total.a, 3);
  assert.equal(counts.total.b, 2);
});

test('resolveSourceDiskPath joins nested relative paths cleanly on Windows and POSIX', () => {
  const winRoot = createProjectSource({ id: 'w0', name: 'Root', kind: 'folder', diskPath: 'E:\\Shoots\\Autumn\\' });
  const winChild = createProjectSource({
    id: 'w1',
    name: 'Selects',
    kind: 'folder',
    parentSourceId: 'w0',
    relativePath: 'Day 1/Selects',
  });
  assert.equal(resolveSourceDiskPath(winChild, [winRoot, winChild]), 'E:\\Shoots\\Autumn\\Day 1\\Selects');

  const posixRoot = createProjectSource({ id: 'p0', name: 'Root', kind: 'folder', diskPath: '/Volumes/SSD/Autumn/' });
  const posixChild = createProjectSource({
    id: 'p1',
    name: 'Raw',
    kind: 'folder',
    parentSourceId: 'p0',
    relativePath: 'Card A/Raw',
  });
  assert.equal(resolveSourceDiskPath(posixChild, [posixRoot, posixChild]), '/Volumes/SSD/Autumn/Card A/Raw');
});

test('groupScannedEntriesBySubfolder separates root files and nested subfolders with disk paths', () => {
  const res = groupScannedEntriesBySubfolder(
    'D:\\Clients\\Editorial',
    [
      { name: 'DSC_0001.NEF', path: 'D:\\Clients\\Editorial\\DSC_0001.NEF', relativePath: 'DSC_0001.NEF', size: 100, lastModified: 1 },
      { name: 'DSC_0002.CR3', path: 'D:\\Clients\\Editorial\\Studio\\DSC_0002.CR3', relativePath: 'Studio/DSC_0002.CR3', size: 200, lastModified: 2 },
      { name: 'DSC_0002.xmp', path: 'D:\\Clients\\Editorial\\Studio\\DSC_0002.xmp', relativePath: 'Studio/DSC_0002.xmp', size: 10, lastModified: 2 },
      { name: 'notes.txt', path: 'D:\\Clients\\Editorial\\notes.txt', relativePath: 'notes.txt', size: 5, lastModified: 3 },
    ],
    (ext) => ['NEF', 'CR3', 'JPG', 'XMP'].includes(ext)
  );
  assert.equal(res.rootFolderName, 'Editorial');
  assert.equal(res.rootEntries.length, 1);
  assert.equal(res.subfolders.length, 1);
  assert.equal(res.subfolders[0].name, 'Studio');
  assert.equal(res.subfolders[0].diskPath, 'D:\\Clients\\Editorial\\Studio');
  assert.equal(res.subfolders[0].photoCount, 1);
  assert.equal(res.subfolders[0].nativeEntries.length, 2);
});

test('sanitizeProjectFilename and joinProjectFilePath produce clean .lumiraw paths', () => {
  assert.equal(sanitizeProjectFilename('Autumn: Shoot / 2026*'), 'Autumn_ Shoot _ 2026_.lumiraw');
  assert.equal(sanitizeProjectFilename('MyProject.lumiraw'), 'MyProject.lumiraw');
  assert.equal(
    joinProjectFilePath('C:\\Users\\Ali\\Documents\\LumiRAW Projects\\', 'Wedding: Sara'),
    'C:\\Users\\Ali\\Documents\\LumiRAW Projects\\Wedding_ Sara.lumiraw'
  );
  assert.equal(
    joinProjectFilePath('/Users/ali/Documents/LumiRAW Projects', 'Studio'),
    '/Users/ali/Documents/LumiRAW Projects/Studio.lumiraw'
  );
});

test('serializeLumiRawProject and parseLumiRawProject round-trip source diskPath and parentSourceId', () => {
  const proj: StudioProject = {
    id: 'p_1',
    name: 'Test Project',
    folderName: 'Test_Project',
    sources: [
      createProjectSource({ id: 's1', name: 'Root', kind: 'folder', diskPath: 'D:\\Root' }),
      createProjectSource({ id: 's2', name: 'Sub', kind: 'folder', parentSourceId: 's1', relativePath: 'Sub', diskPath: 'D:\\Root\\Sub' }),
    ],
    categories: [],
    photos: [],
    contactSheetCrops: {},
    viewMode: 'split',
    filterMode: 'all',
    selectedCategoryIds: [],
    excludedCategoryIds: [],
    focusedPhotoId: null,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const parsed = parseLumiRawProject(serializeLumiRawProject(proj));
  assert.ok(parsed);
  assert.equal(parsed.sources[0].diskPath, 'D:\\Root');
  assert.equal(parsed.sources[1].parentSourceId, 's1');
  assert.equal(parsed.sources[1].diskPath, 'D:\\Root\\Sub');
});
