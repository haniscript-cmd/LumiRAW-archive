import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompareCropAlignmentTransform,
  computeXmpCssFilter,
  detectRenderedEditStem,
  getXmpBasename,
  isPhotoEdited,
  isXmpFilename,
  parseXmpSidecarText,
  partitionMediaAndSidecars,
} from './xmpSidecar';
import type { PhotoAsset } from '../types/studio';

const SAMPLE_XMP = `
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description
      xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
      crs:Exposure2012="+0.85"
      crs:Contrast2012="+20"
      crs:Highlights2012="-35"
      crs:Shadows2012="+40"
      crs:Vibrance="+15"
      crs:Saturation="+10"
      crs:Temperature="6800"
      crs:HasSettings="True"
      crs:HasCrop="True"
      crs:CropTop="0.10"
      crs:CropLeft="0.08"
      crs:CropBottom="0.90"
      crs:CropRight="0.92"
      crs:CropAngle="-2.5"
    />
  </rdf:RDF>
</x:xmpmeta>`;

test('parseXmpSidecarText extracts exposure, tone, temperature, and crop values', () => {
  const parsed = parseXmpSidecarText(SAMPLE_XMP);
  assert.equal(parsed.hasAnyEdit, true);
  assert.equal(parsed.adjustments.exposure, 0.85);
  assert.equal(parsed.adjustments.contrast, 20);
  assert.equal(parsed.adjustments.shadows, 40);
  assert.equal(parsed.adjustments.temperature, 6800);
  assert.equal(parsed.crop.hasCrop, true);
  assert.equal(parsed.crop.hasCustomCrop, true);
  assert.equal(parsed.crop.top, 0.1);
  assert.equal(parsed.crop.left, 0.08);
  assert.equal(parsed.crop.bottom, 0.9);
  assert.equal(parsed.crop.right, 0.92);
  assert.equal(parsed.crop.angleDeg, -2.5);
  assert.ok(parsed.cssFilter.includes('brightness('));
  assert.ok(parsed.cssFilter.includes('contrast('));
  assert.ok(parsed.cssFilter.includes('saturate('));
});

test('computeXmpCssFilter handles neutral and grayscale settings', () => {
  const neutral = parseXmpSidecarText('<rdf:Description crs:HasSettings="False" />');
  assert.equal(neutral.cssFilter, 'none');
  assert.equal(neutral.hasAnyEdit, false);

  const bw = computeXmpCssFilter({
    exposure: 0,
    contrast: 15,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    clarity: 0,
    vibrance: 0,
    saturation: 0,
    grayscale: true,
    hasSettings: true,
  });
  assert.ok(bw.includes('grayscale(1)'));
});

test('computeCompareCropAlignmentTransform aligns original layer with crop & rotation', () => {
  const uncropped = computeCompareCropAlignmentTransform(null);
  assert.equal(uncropped.transform, 'none');
  assert.equal(uncropped.scale, 1);

  const cropped = computeCompareCropAlignmentTransform({
    top: 0.1,
    left: 0.1,
    bottom: 0.9,
    right: 0.9,
    angleDeg: 3.5,
    hasCrop: true,
    hasCustomCrop: true,
  });
  assert.ok(cropped.scale > 1.2);
  assert.ok(cropped.transform.includes('scale('));
  assert.ok(cropped.transform.includes('rotate(3.50deg)'));
  assert.equal(cropped.clipPath, 'inset(10.000% 10.000% 10.000% 10.000%)');
});

test('sidecar and rendered edit filename matching handles double extensions and suffixes', () => {
  assert.equal(isXmpFilename('DSC_1234.xmp'), true);
  assert.equal(isXmpFilename('DSC_1234.NEF.XMP'), true);
  assert.equal(isXmpFilename('DSC_1234.JPG'), false);

  assert.equal(getXmpBasename('DSC_1234.NEF.xmp'), 'dsc_1234');
  assert.equal(getXmpBasename('IMG_0099.xmp'), 'img_0099');

  assert.equal(detectRenderedEditStem('DSC_1234-Edit.jpg'), 'dsc_1234');
  assert.equal(detectRenderedEditStem('IMG_0099_edit.png'), 'img_0099');
  assert.equal(detectRenderedEditStem('DSC_0042-Enhanced.jpg'), 'dsc_0042');
  assert.equal(detectRenderedEditStem('DSC_0042.JPG'), null);

  const partitioned = partitionMediaAndSidecars([
    { name: 'DSC_1234.NEF' },
    { name: 'DSC_1234.xmp' },
    { name: 'DSC_1234-Edit.jpg' },
    { name: 'DSC_5678.JPG' },
    { name: 'DSC_9999-Edit.jpg' }, // Standalone without base photo stays in mediaEntries
  ]);

  assert.equal(partitioned.mediaEntries.length, 3);
  assert.equal(partitioned.xmpByStem.get('dsc_1234')?.name, 'DSC_1234.xmp');
  assert.equal(partitioned.renderedEditByStem.get('dsc_1234')?.name, 'DSC_1234-Edit.jpg');
  assert.equal(partitioned.renderedEditByStem.has('dsc_9999'), false);
});

test('isPhotoEdited recognizes rendered edits and XMP sidecars', () => {
  const base: PhotoAsset = {
    id: 'p1',
    basename: 'DSC_1000',
    displayFilename: 'DSC_1000.NEF',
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
  assert.equal(isPhotoEdited(base), false);
  assert.equal(isPhotoEdited({ ...base, hasXmpSidecar: true }), true);
  assert.equal(isPhotoEdited({ ...base, hasRenderedEdit: true }), true);
  assert.equal(isPhotoEdited({ ...base, isEdited: true }), true);
});
