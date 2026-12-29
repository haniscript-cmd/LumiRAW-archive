import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraRawExtendScript,
  DEFAULT_EXTERNAL_EDITORS,
  launchExternalEditor,
  normalizeExternalEditors,
  scanExternalEditors,
} from './externalEditors';
import type { PhotoAsset } from '../types/studio';

test('normalizeExternalEditors returns defaults and preserves configured paths', () => {
  const defaults = normalizeExternalEditors(undefined);
  assert.equal(defaults.photoshop.id, 'photoshop');
  assert.equal(defaults.photoshop.detected, false);
  assert.equal(defaults.lightroom.id, 'lightroom');

  const custom = normalizeExternalEditors({
    photoshop: {
      executablePath: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Photoshop.exe',
      source: 'manual',
    },
  });
  assert.equal(custom.photoshop.detected, true);
  assert.equal(custom.photoshop.source, 'manual');
  assert.equal(custom.lightroom.detected, false);
});

test('buildCameraRawExtendScript escapes paths and invokes Adobe Camera Raw Filter', () => {
  const jsx = buildCameraRawExtendScript(['C:\\Photos\\DSC_1234.NEF', 'C:\\Photos\\DSC_1235.JPG']);
  assert.ok(jsx.includes('Adobe Camera Raw Filter'));
  assert.ok(jsx.includes('DSC_1234.NEF'));
  assert.ok(jsx.includes('DSC_1235.JPG'));
  assert.ok(jsx.includes('catch (acrErr)'));
});

test('scanExternalEditors and launchExternalEditor fall back safely without native bridge', async () => {
  const scan = await scanExternalEditors(DEFAULT_EXTERNAL_EDITORS);
  assert.equal(scan.ok, false);
  assert.equal(scan.isWebPreview, true);
  assert.ok(scan.message.includes('desktop app'));

  const samplePhoto: PhotoAsset = {
    id: 'p1',
    basename: 'DSC_1001',
    displayFilename: 'DSC_1001.NEF',
    format: 'NEF',
    fileSize: 1000,
    lastModified: 1,
    thumbnailUrl: 'u',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250s',
      iso: 100,
      dimensions: '6000x4000',
    },
  };

  const launch = await launchExternalEditor(
    'photoshop',
    DEFAULT_EXTERNAL_EDITORS.photoshop,
    [samplePhoto],
    { cameraRawFilter: true }
  );
  assert.equal(launch.ok, false);
  assert.equal(launch.isWebPreview, true);
  assert.ok(launch.message.includes('Adobe Camera Raw Filter'));
});
