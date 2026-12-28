import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addItemsToRawQueue,
  buildRawOutputJpegFilename,
  computeQueueSelection,
  formatDurationMs,
  isRawConverterFilename,
  moveQueueItems,
  removeItemsFromRawQueue,
} from './rawConverterQueue';
import { RawQueueItem } from '../types/studio';

function makeItem(id: string, filename: string): RawQueueItem {
  return {
    id,
    filename,
    sourceLabel: 'Test Project',
    sourceKind: 'catalog',
    fileSize: 1024,
    lastModified: 1,
    status: 'pending',
  };
}

test('isRawConverterFilename detects supported RAW formats and rejects non-RAW files', () => {
  assert.equal(isRawConverterFilename('DSC_001.NEF'), true);
  assert.equal(isRawConverterFilename('IMG_4821.cr3'), true);
  assert.equal(isRawConverterFilename('shot.ARW'), true);
  assert.equal(isRawConverterFilename('frame.dng'), true);
  assert.equal(isRawConverterFilename('fuji.RAF'), true);
  assert.equal(isRawConverterFilename('photo.jpg'), false);
  assert.equal(isRawConverterFilename('notes.txt'), false);
  assert.equal(isRawConverterFilename('noext'), false);
});

test('queue add, deduplicate, move, remove, and Explorer-style Ctrl/Shift selection work cleanly', () => {
  const a = makeItem('a', 'A.NEF');
  const b = makeItem('b', 'B.NEF');
  const c = makeItem('c', 'C.NEF');
  const d = makeItem('d', 'D.NEF');

  const added1 = addItemsToRawQueue([], [a, b, c]);
  assert.equal(added1.addedCount, 3);
  assert.equal(added1.skippedDuplicates, 0);

  const added2 = addItemsToRawQueue(added1.nextQueue, [b, d]);
  assert.equal(added2.addedCount, 1);
  assert.equal(added2.skippedDuplicates, 1);
  assert.deepEqual(
    added2.nextQueue.map((i) => i.id),
    ['a', 'b', 'c', 'd']
  );

  // Move to top
  const movedTop = moveQueueItems(added2.nextQueue, new Set(['c', 'd']), 'top');
  assert.deepEqual(
    movedTop.map((i) => i.id),
    ['c', 'd', 'a', 'b']
  );

  // Move to bottom
  const movedBottom = moveQueueItems(movedTop, new Set(['c']), 'bottom');
  assert.deepEqual(
    movedBottom.map((i) => i.id),
    ['d', 'a', 'b', 'c']
  );

  // Remove selected
  const afterRemove = removeItemsFromRawQueue(movedBottom, new Set(['a', 'c']));
  assert.deepEqual(
    afterRemove.map((i) => i.id),
    ['d', 'b']
  );

  // Selection: single, Shift range, Ctrl deselect down to 0
  const s1 = computeQueueSelection(added2.nextQueue, new Set(), null, 'a', {});
  assert.deepEqual(Array.from(s1.selectedIds), ['a']);

  const sRange = computeQueueSelection(
    added2.nextQueue,
    s1.selectedIds,
    s1.anchorId,
    'c',
    { shiftKey: true }
  );
  assert.deepEqual(Array.from(sRange.selectedIds).sort(), ['a', 'b', 'c']);

  const sCtrlOff = computeQueueSelection(
    added2.nextQueue,
    sRange.selectedIds,
    sRange.anchorId,
    'b',
    { ctrlKey: true }
  );
  assert.deepEqual(Array.from(sCtrlOff.selectedIds).sort(), ['a', 'c']);

  const sLastOff = computeQueueSelection(
    added2.nextQueue,
    new Set(['a']),
    'a',
    'a',
    { ctrlKey: true }
  );
  assert.equal(sLastOff.selectedIds.size, 0);
});

test('buildRawOutputJpegFilename and formatDurationMs format outputs properly', () => {
  assert.equal(buildRawOutputJpegFilename('DSC_4821.NEF'), 'DSC_4821.jpg');
  assert.equal(buildRawOutputJpegFilename('my.raw.file.CR3'), 'my.raw.file.jpg');
  assert.equal(buildRawOutputJpegFilename('noext'), 'noext.jpg');

  assert.equal(formatDurationMs(0), '00:00:00');
  assert.equal(formatDurationMs(65_000), '00:01:05');
  assert.equal(formatDurationMs(3_723_000), '01:02:03');
  assert.equal(formatDurationMs(-5), '00:00:00');
});
