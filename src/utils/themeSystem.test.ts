import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRESET_THEMES,
  detectThemeModeFromPrimary,
  formatThemePairForClipboard,
  generateCustomThemePalette,
  getReadableContrastText,
  getRelativeLuminance,
  hexToHsl,
  hslToHex,
  resolveThemeColors,
} from './themeSystem';
import { DEFAULT_STUDIO_SETTINGS } from './settingsStore';
import { CATEGORY_COLOR_PALETTE } from './cullingLogic';
import { DEFAULT_CATEGORIES } from './sampleStudioGenerator';

test('preset themes include 4 light and 7 dark themes with refined Charcoal & Lime default and Neutral Dark', () => {
  const light = PRESET_THEMES.filter((t) => t.mode === 'light');
  const dark = PRESET_THEMES.filter((t) => t.mode === 'dark');
  assert.equal(light.length, 4);
  assert.equal(dark.length, 7);
  assert.ok(dark.some((t) => t.id === 'dark-lime' && t.primaryHex === '#0F1012' && t.secondaryHex === '#94BA46'));
  assert.ok(dark.some((t) => t.id === 'neutral-dark' && t.primaryHex === '#0F1012' && t.secondaryHex === '#E2E8F0'));
  assert.ok(dark.some((t) => t.id === 'dark-orange'));
  assert.ok(dark.some((t) => t.id === 'dark-blue'));
  assert.ok(dark.some((t) => t.id === 'dark-gray'));
  assert.ok(dark.some((t) => t.id === 'navy-cyan'));
  assert.ok(dark.some((t) => t.id === 'navy-green'));
  assert.ok(light.some((t) => t.id === 'light-ice-blue'));
  assert.ok(light.some((t) => t.id === 'light-orange'));
  assert.ok(light.some((t) => t.id === 'light-gray'));
  assert.ok(light.some((t) => t.id === 'light-green'));
  assert.ok(PRESET_THEMES.every((t) => !('nameFa' in t)));
  assert.equal(DEFAULT_STUDIO_SETTINGS.themeId, 'dark-lime');
  assert.equal(resolveThemeColors('nonexistent', []).primaryHex, '#0F1012');
  assert.equal(resolveThemeColors('nonexistent', []).secondaryHex, '#94BA46');
  assert.equal(CATEGORY_COLOR_PALETTE[0].toLowerCase(), '#a6e231');
  assert.equal(DEFAULT_CATEGORIES[0].color.toLowerCase(), '#a6e231');
});

test('formatThemePairForClipboard outputs primary and secondary hex on two lines', () => {
  assert.equal(formatThemePairForClipboard('#0f1012', '#94ba46'), '#0F1012\n#94BA46');
  assert.equal(formatThemePairForClipboard('fff', '09c'), '#FFFFFF\n#0099CC');
});

test('smart dark/light mode detection responds accurately to primary luminance', () => {
  assert.equal(detectThemeModeFromPrimary('#0F1012'), 'dark');
  assert.equal(detectThemeModeFromPrimary('#121212'), 'dark');
  assert.equal(detectThemeModeFromPrimary('#090A0C'), 'dark');
  assert.equal(detectThemeModeFromPrimary('#0B1324'), 'dark');
  assert.equal(detectThemeModeFromPrimary('#FFFFFF'), 'light');
  assert.equal(detectThemeModeFromPrimary('#F4F8FC'), 'light');
  assert.ok(getRelativeLuminance('#FFFFFF') > getRelativeLuminance('#090A0C'));
});

test('custom theme generator derives matte obsidian surfaces and preserves crisp silver-white accent', () => {
  const limePalette = generateCustomThemePalette('#0F1012', '#94BA46');
  assert.equal(limePalette.mode, 'dark');
  assert.equal(limePalette.cssVars['--st-bg-app'], '#0F1012');
  assert.equal(limePalette.cssVars['--st-bg-bar'], '#141518');
  assert.equal(limePalette.cssVars['--st-bg-elevated'], '#1B1D21');
  assert.equal(limePalette.cssVars['--st-border'], 'rgba(255, 255, 255, 0.07)');
  assert.equal(limePalette.cssVars['--st-accent-contrast'], '#0A0D12');

  const neutralPalette = generateCustomThemePalette('#0F1012', '#E2E8F0');
  assert.equal(neutralPalette.mode, 'dark');
  assert.equal(neutralPalette.cssVars['--st-accent'], '#E2E8F0');
  assert.equal(neutralPalette.cssVars['--st-accent-contrast'], '#0A0D12');

  const darkPalette = generateCustomThemePalette('#0B1520', '#10B981');
  assert.equal(darkPalette.mode, 'dark');
  assert.ok(darkPalette.cssVars['--st-accent']);
  assert.ok(darkPalette.cssVars['--st-accent-hover']);
  assert.ok(darkPalette.cssVars['--st-accent-alt']);
  assert.notEqual(
    darkPalette.cssVars['--st-accent'],
    darkPalette.cssVars['--st-accent-alt']
  );

  const lightPalette = generateCustomThemePalette('#F4F8FC', '#0284C7');
  assert.equal(lightPalette.mode, 'light');
  assert.equal(lightPalette.cssVars['--st-text-primary'], '#0F172A');
  assert.equal(getReadableContrastText('#F8FAFC'), '#0A0D12');
  assert.equal(getReadableContrastText('#0B1324'), '#FFFFFF');
});

test('hex <-> hsl conversion round-trips cleanly', () => {
  const original = '#3B82F6';
  const hsl = hexToHsl(original);
  const back = hslToHex(hsl);
  assert.ok(hsl.h >= 210 && hsl.h <= 225);
  assert.ok(back.startsWith('#') && back.length === 7);
});
