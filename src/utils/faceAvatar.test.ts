import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampAvatarCrop,
  computeFaceBoundingBoxCrop,
  computeSmartPortraitCrop,
  computeSquareSourceRect,
  pickDefaultTagAvatarPhoto,
} from './faceAvatar';
import { PhotoAsset } from '../types/studio';

function makePhoto(id: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    basename: id,
    displayFilename: `${id}.JPG`,
    format: 'JPG',
    fileSize: 1000,
    lastModified: 1000,
    thumbnailUrl: `data:image/jpeg;base64,${id}`,
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Sony A7R V',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/1.4',
      shutterSpeed: '1/250s',
      iso: 100,
      dimensions: '4000x6000',
    },
    ...overrides,
  };
}

test('clampAvatarCrop keeps values strictly within valid bounds', () => {
  assert.deepEqual(clampAvatarCrop({ cx: -0.5, cy: 1.8, zoom: 99 }), {
    cx: 0,
    cy: 1,
    zoom: 5,
  });
  assert.deepEqual(clampAvatarCrop({ cx: Number.NaN, cy: Number.POSITIVE_INFINITY, zoom: 0.2 }), {
    cx: 0.5,
    cy: 0.34,
    zoom: 1,
  });
});

test('computeSmartPortraitCrop biases upper-middle differently by aspect ratio', () => {
  const portrait = computeSmartPortraitCrop(800, 1200);
  const landscape = computeSmartPortraitCrop(1600, 900);
  assert.equal(portrait.cx, 0.5);
  assert.ok(portrait.cy < 0.4);
  assert.ok(portrait.zoom > landscape.zoom);
});

test('computeFaceBoundingBoxCrop frames face with headroom inside bounds', () => {
  const crop = computeFaceBoundingBoxCrop({ x: 300, y: 120, width: 200, height: 220 }, 1000, 1000);
  assert.ok(crop.cx > 0.35 && crop.cx < 0.45);
  assert.ok(crop.cy > 0.18 && crop.cy < 0.28);
  assert.ok(crop.zoom >= 1 && crop.zoom <= 5);
});

test('computeSquareSourceRect never exceeds source image dimensions', () => {
  const r1 = computeSquareSourceRect(1000, 600, { cx: 0.0, cy: 0.0, zoom: 2 });
  assert.equal(r1.sx, 0);
  assert.equal(r1.sy, 0);
  assert.equal(r1.sSize, 300);

  const r2 = computeSquareSourceRect(1000, 600, { cx: 1.0, cy: 1.0, zoom: 1.5 });
  assert.ok(r2.sx + r2.sSize <= 1000.001);
  assert.ok(r2.sy + r2.sSize <= 600.001);
  assert.ok(r2.sx >= 0 && r2.sy >= 0);
});

test('pickDefaultTagAvatarPhoto prefers non-rejected higher-rated tagged photo', () => {
  const photos = [
    makePhoto('p1', { categoryIds: ['catA'], rejected: true, rating: 5 }),
    makePhoto('p2', { categoryIds: ['catA'], rating: 2 }),
    makePhoto('p3', { categoryIds: ['catA'], rating: 5 }),
    makePhoto('p4', { categoryIds: ['catB'], rating: 5 }),
  ];
  const picked = pickDefaultTagAvatarPhoto('catA', photos);
  assert.equal(picked?.id, 'p3');
  assert.equal(pickDefaultTagAvatarPhoto('catC', photos), null);
});
