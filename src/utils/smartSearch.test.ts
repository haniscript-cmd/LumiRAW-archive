import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDigitsToAscii,
  parseSmartSearchQuery,
  matchesPhotoSmartSearch,
  matchesFolderSmartSearch,
} from './smartSearch';
import type { PhotoAsset } from '../types/studio';

function makePhoto(id: string, displayFilename: string, extra?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename: displayFilename.replace(/\.[^.]+$/, ''),
    displayFilename,
    format: 'RAW',
    fileSize: 1000,
    lastModified: 1000,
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
    ...extra,
  };
}

test('normalizeDigitsToAscii converts Persian and Arabic-Indic digits', () => {
  assert.equal(normalizeDigitsToAscii('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(normalizeDigitsToAscii('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  assert.equal(normalizeDigitsToAscii('عکس ۰۱۴۲ و ٠١٥٨'), 'عکس 0142 و 0158');
});

test('parseSmartSearchQuery handles single term search cleanly', () => {
  const parsed = parseSmartSearchQuery('DSC_0142');
  assert.equal(parsed.isMultiToken, false);
  assert.deepEqual(parsed.tokens, ['dsc_0142']);
});

test('parseSmartSearchQuery extracts tokens from mixed Persian/English pasted client list', () => {
  const input = `سلام این عکس‌ها رو میخوام:
  ۰۱۴۲، 0158
  DSC_0203 - ۲۱۰۵ و IMG_9911`;
  const parsed = parseSmartSearchQuery(input);
  assert.equal(parsed.isMultiToken, true);
  assert.ok(parsed.tokens.includes('0142'));
  assert.ok(parsed.tokens.includes('0158'));
  assert.ok(parsed.tokens.includes('dsc_0203'));
  assert.ok(parsed.tokens.includes('2105'));
  assert.ok(parsed.tokens.includes('img_9911'));
});

test('matchesPhotoSmartSearch matches ANY token in multi-token mode (OR)', () => {
  const parsed = parseSmartSearchQuery('۰۱۴۲, 0158\nDSC_0203');
  assert.equal(matchesPhotoSmartSearch(makePhoto('1', 'DSC_0142.NEF'), parsed), true);
  assert.equal(matchesPhotoSmartSearch(makePhoto('2', 'IMG_0158.JPG'), parsed), true);
  assert.equal(matchesPhotoSmartSearch(makePhoto('3', 'DSC_0203.ARW'), parsed), true);
  assert.equal(matchesPhotoSmartSearch(makePhoto('4', 'DSC_9999.NEF'), parsed), false);
});

test('matchesFolderSmartSearch matches folder names and relative paths', () => {
  const single = parseSmartSearchQuery('wedding');
  assert.equal(matchesFolderSmartSearch('Wedding Selects', undefined, single), true);
  assert.equal(matchesFolderSmartSearch('Hero', 'Wedding/Hero', single), true);
  assert.equal(matchesFolderSmartSearch('Studio', 'Studio/Day1', single), false);
});
