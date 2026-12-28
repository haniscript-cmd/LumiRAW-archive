import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLumiRawProjectToPhotos,
  parseLumiRawProject,
  sanitizeProjectFilename,
  serializeLumiRawProject,
} from './projectFile';
import { cycleRatingFilter, resolveComparePair } from './exifAndRating';
import { resolvePhotoDiskPath } from './nativeBridge';
import { PhotoAsset, StudioProject } from '../types/studio';

function makePhoto(id: string, basename: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    basename,
    displayFilename: `${basename}.NEF`,
    format: 'RAW',
    fileSize: 1000,
    lastModified: 1700000000000,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon D750',
      lens: '85mm',
      focalLength: '85mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250s',
      iso: 200,
      dimensions: '6016 × 4016',
    },
    ...overrides,
  };
}

test('sanitizeProjectFilename ensures .lumiraw extension and strips invalid chars', () => {
  assert.equal(sanitizeProjectFilename('Shoot: Day 1/2'), 'Shoot_ Day 1_2.lumiraw');
  assert.equal(sanitizeProjectFilename('already.lumiraw'), 'already.lumiraw');
});

test('serializeLumiRawProject & parseLumiRawProject round-trip metadata and paths', () => {
  const proj: StudioProject = {
    id: 'p1',
    name: 'Editorial Shoot',
    description: 'Studio lookbook',
    color: '#A3E635',
    icon: 'camera',
    saveDir: 'C:\\Projects\\Editorial',
    folderName: 'Editorial_Catalog',
    sources: [{ id: 's1', name: 'Card A', kind: 'folder', enabled: true, photoCount: 1, addedAt: 100 }],
    categories: [{ id: 'c1', name: 'Hero', color: '#F59E0B', createdAt: 100 }],
    photos: [
      makePhoto('ph1', 'DSC_001', {
        filePath: 'C:\\Photos\\DSC_001.NEF',
        nefPath: 'C:\\Photos\\DSC_001.NEF',
        jpgPath: 'C:\\Photos\\DSC_001.JPG',
        categoryIds: ['c1'],
        rating: 4,
        rejected: false,
        rotation: 90,
      }),
    ],
    contactSheetCrops: { ph1: { zoom: 1.5, panX: 0.1, panY: -0.2 } },
    selectedCategoryIds: [],
    excludedCategoryIds: ['c1'],
    filterMode: 'all',
    viewMode: 'split',
    focusedPhotoId: 'ph1',
    createdAt: 100,
    updatedAt: 200,
  };

  const serialized = serializeLumiRawProject(proj);
  assert.equal(serialized.format, 'lumiraw-project');
  assert.equal(serialized.version, 1);

  const parsed = parseLumiRawProject(JSON.parse(JSON.stringify(serialized)));
  assert.ok(parsed);
  assert.equal(parsed.project.name, 'Editorial Shoot');
  assert.equal(parsed.project.description, 'Studio lookbook');
  assert.equal(parsed.project.color, '#A3E635');
  assert.equal(parsed.project.icon, 'camera');
  assert.equal(parsed.project.saveDir, 'C:\\Projects\\Editorial');
  assert.equal(parsed.photos.DSC_001.rating, 4);
  assert.equal(parsed.photos.DSC_001.rotation, 90);
  assert.equal(parsed.photos.DSC_001.nefPath, 'C:\\Photos\\DSC_001.NEF');
  assert.equal(parsed.photos.DSC_001.jpgPath, 'C:\\Photos\\DSC_001.JPG');
  assert.deepEqual(parsed.contactSheetCrops.ph1, { zoom: 1.5, panX: 0.1, panY: -0.2 });

  const restored = applyLumiRawProjectToPhotos(parsed, [makePhoto('new_ph', 'DSC_001')]);
  assert.equal(restored[0].rating, 4);
  assert.equal(restored[0].rotation, 90);
  assert.deepEqual(restored[0].categoryIds, ['c1']);
  assert.equal(restored[0].nefPath, 'C:\\Photos\\DSC_001.NEF');
});

test('parseLumiRawProject rejects invalid payloads', () => {
  assert.equal(parseLumiRawProject(null), null);
  assert.equal(parseLumiRawProject({ format: 'other' }), null);
});

test('cycleRatingFilter performs 3-state eq -> gte -> null cycle', () => {
  const s1 = cycleRatingFilter(null, 4);
  assert.deepEqual(s1, { stars: 4, mode: 'eq' });

  const s2 = cycleRatingFilter(s1, 4);
  assert.deepEqual(s2, { stars: 4, mode: 'gte' });

  const s3 = cycleRatingFilter(s2, 4);
  assert.equal(s3, null);

  // Switching to another star starts at exact match (eq)
  assert.deepEqual(cycleRatingFilter(s2, 2), { stars: 2, mode: 'eq' });
  // From unrated starts at eq
  assert.deepEqual(cycleRatingFilter('unrated', 5), { stars: 5, mode: 'eq' });
});

test('resolveComparePair handles 2+ selected, 1 selected, and edge cases', () => {
  assert.deepEqual(resolveComparePair(['a', 'b', 'c'], ['c', 'a']), { leftId: 'a', rightId: 'c' });
  assert.deepEqual(resolveComparePair(['a', 'b', 'c'], ['a']), { leftId: 'a', rightId: 'b' });
  assert.deepEqual(resolveComparePair(['a', 'b', 'c'], ['c']), { leftId: 'c', rightId: 'b' });
  assert.deepEqual(resolveComparePair(['a'], ['a']), { leftId: 'a', rightId: 'a' });
  assert.deepEqual(resolveComparePair([], []), { leftId: null, rightId: null });
});

test('resolvePhotoDiskPath respects preference order', () => {
  const p = { filePath: 'C:\\main.NEF', nefPath: 'C:\\raw.NEF', jpgPath: 'C:\\jpg.JPG' };
  assert.equal(resolvePhotoDiskPath(p, 'jpg'), 'C:\\jpg.JPG');
  assert.equal(resolvePhotoDiskPath(p, 'raw'), 'C:\\raw.NEF');
  assert.equal(resolvePhotoDiskPath(p, 'any'), 'C:\\main.NEF');
});
