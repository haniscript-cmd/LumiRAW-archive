import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEV_PASSCODE_HASH_HEX,
  formatHeapMb,
  formatPreviewSourceLabel,
  isTrueRawSource,
  shouldTriggerRawDeepZoomUpgrade,
  verifyDeveloperPasscode,
  computeSaltedSha256Hex,
} from './developerMode';

test('DEV_PASSCODE_HASH_HEX is a 64-char lowercase hex SHA-256 digest', () => {
  assert.match(DEV_PASSCODE_HASH_HEX, /^[0-9a-f]{64}$/);
});

test('verifyDeveloperPasscode rejects empty and incorrect passcodes', async () => {
  assert.equal(await verifyDeveloperPasscode(''), false);
  assert.equal(await verifyDeveloperPasscode('wrong-passcode'), false);
  assert.equal(await verifyDeveloperPasscode('123456'), false);
});

test('computeSaltedSha256Hex is deterministic and salt-scoped', async () => {
  const a = await computeSaltedSha256Hex('sample');
  const b = await computeSaltedSha256Hex('sample');
  const c = await computeSaltedSha256Hex('sample2');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('shouldTriggerRawDeepZoomUpgrade triggers only for RAW zoomed > 1x or forced', () => {
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: true,
      zoom: 1,
      fitMode: 'fit',
      alreadyTrueRaw: false,
      forceTrueRaw: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: true,
      zoom: 1.5,
      fitMode: 'fit',
      alreadyTrueRaw: false,
      forceTrueRaw: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: true,
      zoom: 1,
      fitMode: 'actual',
      alreadyTrueRaw: false,
      forceTrueRaw: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: true,
      zoom: 1,
      fitMode: 'fit',
      alreadyTrueRaw: false,
      forceTrueRaw: true,
    }),
    true
  );
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: false,
      zoom: 2,
      fitMode: 'fit',
      alreadyTrueRaw: false,
      forceTrueRaw: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerRawDeepZoomUpgrade({
      isRaw: true,
      zoom: 2,
      fitMode: 'fit',
      alreadyTrueRaw: true,
      forceTrueRaw: true,
    }),
    false
  );
});

test('formatPreviewSourceLabel and isTrueRawSource classify sources accurately', () => {
  assert.equal(isTrueRawSource('libraw-wasm'), true);
  assert.equal(isTrueRawSource('native-libraw'), true);
  assert.equal(isTrueRawSource('embedded-largest'), false);
  assert.equal(formatPreviewSourceLabel('libraw-wasm'), 'True RAW 1:1');
  assert.equal(formatPreviewSourceLabel('embedded-largest'), 'Embedded JPEG');
  assert.equal(formatPreviewSourceLabel('original-file'), 'Original File');
});

test('formatHeapMb formats bytes cleanly and handles missing values', () => {
  assert.equal(formatHeapMb(undefined), 'N/A');
  assert.equal(formatHeapMb(0), 'N/A');
  assert.equal(formatHeapMb(50 * 1024 * 1024), '50.0 MB');
});
