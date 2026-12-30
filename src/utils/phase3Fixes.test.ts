import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLocalFileStamp, formatLocalTimestamp } from './debugLogger';
import { computeDragToZoomScale, sanitizeCompareDisplayMode } from './exifAndRating';
import { chunkFileList, normalizeFolderTargetPath } from './folderOpener';

test('formatLocalTimestamp uses local system timezone without trailing Z', () => {
  const sample = new Date(2026, 11, 30, 14, 25, 10, 42);
  const formatted = formatLocalTimestamp(sample.getTime());
  assert.equal(formatted, '2026-12-30 14:25:10.042');
  assert.equal(formatted.endsWith('Z'), false);

  const fileStamp = formatLocalFileStamp(sample.getTime());
  assert.equal(fileStamp, '2026-12-30_14-25-10');
  assert.equal(fileStamp.includes(':'), false);
});

test('sanitizeCompareDisplayMode allows ab-flip and overlay strictly in 2-photo mode', () => {
  assert.equal(sanitizeCompareDisplayMode('ab-flip', 2), 'ab-flip');
  assert.equal(sanitizeCompareDisplayMode('ab-flip', 3), 'side-by-side');
  assert.equal(sanitizeCompareDisplayMode('ab-flip', 4), 'side-by-side');
  assert.equal(sanitizeCompareDisplayMode('overlay', 2), 'overlay');
  assert.equal(sanitizeCompareDisplayMode('overlay', 3), 'side-by-side');
  assert.equal(sanitizeCompareDisplayMode('side-by-side', 4), 'side-by-side');
});

test('chunkFileList splits large Photoshop batches into safe chunks <= 25 (no 32-file cap)', () => {
  const files = Array.from({ length: 76 }, (_, i) => `C:\\Photos\\DSC_${i + 1}.NEF`);
  const batches = chunkFileList(files, 24);
  assert.deepEqual(
    batches.map((b) => b.length),
    [24, 24, 24, 4]
  );
  assert.deepEqual(batches.flat(), files);
  assert.equal(chunkFileList(files, 50)[0].length, 25);
  assert.deepEqual(chunkFileList([], 24), []);
});

test('normalizeFolderTargetPath handles mixed slashes, file URLs, drive roots, and /folder fragments', () => {
  assert.equal(normalizeFolderTargetPath('C:/Users/Alice/Photos/', 'win32'), 'C:\\Users\\Alice\\Photos');
  assert.equal(normalizeFolderTargetPath('C:\\', 'win32'), 'C:\\');
  assert.equal(normalizeFolderTargetPath('file:///D:/Shoot%202026/Selects/', 'win32'), 'D:\\Shoot 2026\\Selects');
  assert.equal(normalizeFolderTargetPath('/folder', 'win32'), 'folder');
  assert.equal(normalizeFolderTargetPath('/Exports/Day1/', 'win32'), 'Exports\\Day1');
  assert.equal(normalizeFolderTargetPath('/Users/alice/Exports/', 'posix'), '/Users/alice/Exports');
  assert.equal(normalizeFolderTargetPath('   ', 'win32'), '');
});

test('computeDragToZoomScale zooms in on right/up drag and clamps cleanly to [1, 8]', () => {
  assert.equal(computeDragToZoomScale(1, 0, 0), 1);
  const zoomedRight = computeDragToZoomScale(1, 150, 0);
  const zoomedUp = computeDragToZoomScale(1, 0, -150);
  assert.ok(zoomedRight > 2.0 && zoomedRight < 4.0);
  assert.equal(zoomedRight, zoomedUp);

  const clampedMax = computeDragToZoomScale(1, 2000, -2000);
  assert.equal(clampedMax, 8);

  const clampedMin = computeDragToZoomScale(1, -500, 500);
  assert.equal(clampedMin, 1);

  const zoomedOutFromHigh = computeDragToZoomScale(3, -100, 0);
  assert.ok(zoomedOutFromHigh < 3 && zoomedOutFromHigh >= 1);
});
