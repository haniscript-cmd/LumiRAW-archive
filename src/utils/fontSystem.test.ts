import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FONT_SETTINGS,
  buildApprovedFontSpecJson,
  buildFontStack,
  deriveFontFamilyFromFilename,
  detectFontFormatFromFilename,
  isSupportedFontFilename,
  normalizeSystemFontList,
  sanitizeFontFamilyName,
} from './fontSystem';

test('sanitizeFontFamilyName removes dangerous CSS characters and collapses spaces', () => {
  assert.equal(sanitizeFontFamilyName(`  "Inter';   Bold"  `), 'Inter Bold');
  assert.equal(sanitizeFontFamilyName('JetBrains\\Mono<>'), 'JetBrainsMono');
});

test('normalizeSystemFontList deduplicates case-insensitively, removes @ fonts, and sorts', () => {
  const res = normalizeSystemFontList([
    'Segoe UI',
    '@Yu Gothic',
    'arial',
    'Arial',
    'Cascadia Code',
    '  ',
  ]);
  assert.deepEqual(res, ['arial', 'Cascadia Code', 'Segoe UI']);
});

test('buildFontStack builds valid CSS stacks and falls back to defaults', () => {
  assert.ok(buildFontStack('Vazirmatn', 'sans').startsWith("'Vazirmatn',"));
  assert.ok(buildFontStack('', 'mono').startsWith(`'${DEFAULT_FONT_SETTINGS.mono}',`));
});

test('font filename helpers validate extensions and derive readable family names', () => {
  assert.equal(isSupportedFontFilename('Geist-Regular.woff2'), true);
  assert.equal(isSupportedFontFilename('Inter.TTF'), true);
  assert.equal(isSupportedFontFilename('notes.txt'), false);
  assert.equal(detectFontFormatFromFilename('Custom.otf'), 'opentype');
  assert.equal(detectFontFormatFromFilename('Custom.woff2'), 'woff2');
  assert.equal(deriveFontFamilyFromFilename('Inter_Variable-2026.woff2'), 'Inter Variable 2026');
});

test('buildApprovedFontSpecJson outputs structured font roles and uploaded preview fonts', () => {
  const json = buildApprovedFontSpecJson(
    { brand: 'Playfair Display', sans: 'Plus Jakarta Sans', mono: 'Segoe UI' },
    [{ familyName: 'MyFont', fileName: 'MyFont.ttf', format: 'truetype' }]
  );
  const parsed = JSON.parse(json);
  assert.equal(parsed.app, 'LumiRaw');
  assert.equal(parsed.roles.brand.cssVar, '--font-brand');
  assert.equal(parsed.roles.brand.family, 'Playfair Display');
  assert.equal(parsed.roles.brand.style, 'italic');
  assert.equal(parsed.roles.brand.weight, 600);
  assert.equal(parsed.roles.sans.cssVar, '--font-sans');
  assert.equal(parsed.roles.sans.family, 'Plus Jakarta Sans');
  assert.equal(parsed.roles.mono.cssVar, '--font-mono');
  assert.equal(parsed.roles.mono.family, 'Segoe UI');
  assert.equal(parsed.roles.mono.fontVariantNumeric, 'tabular-nums');
  assert.equal(parsed.uploadedPreviewFonts.length, 1);
});
