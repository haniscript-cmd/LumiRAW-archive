import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExifFacetBuckets,
  buildRatingCounts,
  matchesExifFacetFilter,
  matchesRatingFilter,
  parseApertureFStop,
  parseFocalLengthMm,
  parseIsoValue,
  parseShutterSeconds,
  setRatingOnPhotos,
} from './exifAndRating';
import { sortPhotosForGrid } from './workspaceEnhancements';
import { computeFilteredPhotos } from './cullingLogic';
import { Category, PhotoAsset } from '../types/studio';

function makePhoto(id: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.JPG`,
    format: 'JPG',
    fileSize: 1000,
    lastModified: 1000,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    rotation: 0,
    exif: {
      camera: 'Sony A7R V',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250s',
      iso: 100,
      dimensions: '6000 × 4000',
    },
    ...overrides,
  };
}

test('EXIF numeric parsers handle varied camera string formats', () => {
  assert.equal(parseFocalLengthMm('85mm'), 85);
  assert.equal(parseFocalLengthMm('24-70 mm'), 24);
  assert.equal(parseFocalLengthMm('—'), null);

  assert.equal(parseApertureFStop('f/1.4'), 1.4);
  assert.equal(parseApertureFStop('F2.8'), 2.8);
  assert.equal(parseApertureFStop(''), null);

  assert.equal(parseShutterSeconds('1/1000s'), 0.001);
  assert.equal(parseShutterSeconds('1/50'), 0.02);
  assert.equal(parseShutterSeconds('0.5s'), 0.5);
  assert.equal(parseShutterSeconds('2"'), 2);
  assert.equal(parseShutterSeconds('—'), null);

  assert.equal(parseIsoValue(400), 400);
  assert.equal(parseIsoValue('ISO 1600'), 1600);
  assert.equal(parseIsoValue(''), null);
});

test('buildExifFacetBuckets groups camera models by count and numeric facets ascending', () => {
  const photos = [
    makePhoto('p1', { exif: { camera: 'Nikon Z8', lens: '', focalLength: '85mm', aperture: 'f/2.8', shutterSpeed: '1/500s', iso: 400, dimensions: '' } }),
    makePhoto('p2', { exif: { camera: 'Sony A7R V', lens: '', focalLength: '24mm', aperture: 'f/1.4', shutterSpeed: '1/1000s', iso: 100, dimensions: '' } }),
    makePhoto('p3', { exif: { camera: 'Nikon Z8', lens: '', focalLength: '50mm', aperture: 'f/2.0', shutterSpeed: '1/125s', iso: 1600, dimensions: '' } }),
    makePhoto('p4', { rejected: true, exif: { camera: 'Canon R5', lens: '', focalLength: '200mm', aperture: 'f/4.0', shutterSpeed: '1/60s', iso: 3200, dimensions: '' } }),
  ];

  assert.deepEqual(
    buildExifFacetBuckets(photos, 'camera').map((b) => [b.value, b.count]),
    [['Nikon Z8', 2], ['Sony A7R V', 1]]
  );
  assert.deepEqual(
    buildExifFacetBuckets(photos, 'focalLength').map((b) => b.value),
    ['24mm', '50mm', '85mm']
  );
  assert.deepEqual(
    buildExifFacetBuckets(photos, 'iso').map((b) => b.value),
    ['ISO 100', 'ISO 400', 'ISO 1600']
  );
  assert.deepEqual(
    buildExifFacetBuckets(photos, 'shutterSpeed').map((b) => b.value),
    ['1/1000s', '1/500s', '1/125s']
  );
  assert.deepEqual(
    buildExifFacetBuckets(photos, 'aperture').map((b) => b.value),
    ['f/1.4', 'f/2.0', 'f/2.8']
  );
});

test('setRatingOnPhotos supports batch assignment and toggles off on repeat press', () => {
  const photos = [makePhoto('a', { rating: 0 }), makePhoto('b', { rating: 3 })];
  const r1 = setRatingOnPhotos(photos, new Set(['a', 'b']), 5);
  assert.equal(r1.appliedRating, 5);
  assert.deepEqual(r1.updatedPhotos.map((p) => p.rating), [5, 5]);

  const r2 = setRatingOnPhotos(r1.updatedPhotos, new Set(['a', 'b']), 5);
  assert.equal(r2.appliedRating, 0);
  assert.deepEqual(r2.updatedPhotos.map((p) => p.rating), [0, 0]);
});

test('rating counts, rating filter, and EXIF filter work accurately', () => {
  const photos = [
    makePhoto('p0', { rating: 0 }),
    makePhoto('p3', { rating: 3 }),
    makePhoto('p5', { rating: 5, exif: { camera: 'Leica Q3', lens: '', focalLength: '28mm', aperture: 'f/1.7', shutterSpeed: '1/2000s', iso: 200, dimensions: '' } }),
  ];
  const counts = buildRatingCounts(photos);
  assert.equal(counts.unrated, 1);
  assert.equal(counts.exact[3], 1);
  assert.equal(counts.exact[5], 1);
  assert.equal(counts.atLeast[3], 2);

  assert.equal(matchesRatingFilter(photos[0], 'unrated'), true);
  assert.equal(matchesRatingFilter(photos[1], { stars: 3, mode: 'eq' }), true);
  assert.equal(matchesRatingFilter(photos[2], { stars: 3, mode: 'gte' }), true);
  assert.equal(matchesExifFacetFilter(photos[2], { key: 'camera', value: 'Leica Q3' }), true);

  const filtered = computeFilteredPhotos(photos, 'all', [], 'ALL', '', [], { stars: 4, mode: 'gte' }, { key: 'focalLength', value: '28mm' });
  assert.deepEqual(filtered.map((p) => p.id), ['p5']);
});

test('sortPhotosForGrid sorts by rating, camera, focalLength, ISO, shutterSpeed, and aperture', () => {
  const cats: Category[] = [];
  const photos = [
    makePhoto('a', { rating: 2, exif: { camera: 'Sony A7R V', lens: '', focalLength: '85mm', aperture: 'f/2.8', shutterSpeed: '1/250s', iso: 800, dimensions: '' } }),
    makePhoto('b', { rating: 5, exif: { camera: 'Canon R5', lens: '', focalLength: '24mm', aperture: 'f/1.2', shutterSpeed: '1/2000s', iso: 100, dimensions: '' } }),
    makePhoto('c', { rating: 4, exif: { camera: 'Nikon Z8', lens: '', focalLength: '50mm', aperture: 'f/4.0', shutterSpeed: '0.5s', iso: 3200, dimensions: '' } }),
  ];

  assert.deepEqual(sortPhotosForGrid(photos, cats, 'rating', 'desc').map((p) => p.id), ['b', 'c', 'a']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'rating', 'asc').map((p) => p.id), ['a', 'c', 'b']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'camera', 'asc').map((p) => p.id), ['b', 'c', 'a']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'focalLength', 'asc').map((p) => p.id), ['b', 'c', 'a']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'focalLength', 'desc').map((p) => p.id), ['a', 'c', 'b']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'iso', 'asc').map((p) => p.id), ['b', 'a', 'c']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'shutterSpeed', 'asc').map((p) => p.id), ['b', 'a', 'c']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'shutterSpeed', 'desc').map((p) => p.id), ['c', 'a', 'b']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'aperture', 'asc').map((p) => p.id), ['b', 'a', 'c']);
  assert.deepEqual(sortPhotosForGrid(photos, cats, 'aperture', 'desc').map((p) => p.id), ['c', 'a', 'b']);
});
