import test from 'node:test';
import assert from 'node:assert/strict';
import { PhotoAsset } from '../types/studio';
import {
  applyHistoryCommand,
  createEmptyProjectHistory,
  CullingHistoryMap,
  formatHistoryFeedback,
  MAX_CULLING_HISTORY_STEPS,
  popRedoCommand,
  popUndoCommand,
  pushHistoryCommand,
  resolveRapidTagPlacement,
  stripBlobsFromPhoto,
} from './cullingHistory';

function makePhoto(id: string, basename: string, overrides?: Partial<PhotoAsset>): PhotoAsset {
  return {
    id,
    basename,
    displayFilename: `${basename}.JPG`,
    format: 'JPG',
    categoryIds: [],
    rejected: false,
    rotation: 0,
    rating: 0,
    fileSize: 0,
    lastModified: 0,
    exif: {
      camera: 'Nikon Z6 II',
      lens: '50mm f/1.8',
      focalLength: '50mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/250',
      iso: 200,
      dimensions: '6000 × 4000',
    },
    thumbnailUrl: `blob:thumb-${id}`,
    fullResUrl: `blob:full-${id}`,
    ...overrides,
  };
}

test('pushHistoryCommand isolates stacks per project, clears redo, and caps at 100 steps', () => {
  let map: CullingHistoryMap = { p1: createEmptyProjectHistory() };
  for (let i = 0; i < MAX_CULLING_HISTORY_STEPS + 15; i++) {
    map = pushHistoryCommand(map, 'p1', {
      type: 'reject',
      entries: [{ photoId: `ph_${i}`, before: false, after: true }],
      timestamp: i,
    });
  }
  assert.equal(map.p1.undoStack.length, MAX_CULLING_HISTORY_STEPS);
  assert.equal(map.p1.undoStack[0].type === 'reject' && map.p1.undoStack[0].entries[0].photoId, 'ph_15');

  // Other project stack remains isolated
  map = pushHistoryCommand(map, 'p2', {
    type: 'rating',
    entries: [{ photoId: 'x1', before: 0, after: 4 }],
    timestamp: 999,
  });
  assert.equal(map.p2.undoStack.length, 1);

  // Undo moves item to redo; new command clears redo
  const popped = popUndoCommand(map, 'p1');
  assert.ok(popped.command);
  assert.equal(popped.nextMap.p1.redoStack.length, 1);

  const afterNew = pushHistoryCommand(popped.nextMap, 'p1', {
    type: 'rotate',
    entries: [{ photoId: 'r1', before: 0, after: 90 }],
    timestamp: 1000,
  });
  assert.equal(afterNew.p1.redoStack.length, 0);
});

test('applyHistoryCommand reverts and reapplies reject, rating, rotate, and tag diffs cleanly', () => {
  let photos = [makePhoto('a', 'DSC_001', { categoryIds: ['c1'] }), makePhoto('b', 'DSC_002')];

  const rejectCmd = {
    type: 'reject' as const,
    entries: [
      { photoId: 'a', before: false, after: true },
      { photoId: 'b', before: false, after: true },
    ],
    timestamp: 1,
  };
  photos = applyHistoryCommand(photos, rejectCmd, 'redo').updatedPhotos;
  assert.deepEqual(photos.map((p) => p.rejected), [true, true]);
  photos = applyHistoryCommand(photos, rejectCmd, 'undo').updatedPhotos;
  assert.deepEqual(photos.map((p) => p.rejected), [false, false]);
  assert.equal(formatHistoryFeedback(rejectCmd, 'undo'), 'Undid Reject (2 photos)');

  const ratingCmd = {
    type: 'rating' as const,
    entries: [{ photoId: 'a', before: 0, after: 5 }],
    appliedRating: 5,
    timestamp: 2,
  };
  photos = applyHistoryCommand(photos, ratingCmd, 'redo').updatedPhotos;
  assert.equal(photos[0].rating, 5);
  assert.equal(formatHistoryFeedback(ratingCmd, 'redo'), 'Redid Rating 5★');
  photos = applyHistoryCommand(photos, ratingCmd, 'undo').updatedPhotos;
  assert.equal(photos[0].rating, 0);

  const rotateCmd = {
    type: 'rotate' as const,
    entries: [{ photoId: 'b', before: 0, after: 90 }],
    deltaDegrees: 90,
    timestamp: 3,
  };
  photos = applyHistoryCommand(photos, rotateCmd, 'redo').updatedPhotos;
  assert.equal(photos[1].rotation, 90);
  photos = applyHistoryCommand(photos, rotateCmd, 'undo').updatedPhotos;
  assert.equal(photos[1].rotation, 0);

  const tagCmd = {
    type: 'tag' as const,
    entries: [{ photoId: 'a', before: ['c1'], after: ['c1', 'c2'] }],
    tagName: 'Amin',
    timestamp: 4,
  };
  photos = applyHistoryCommand(photos, tagCmd, 'redo').updatedPhotos;
  assert.deepEqual(photos[0].categoryIds, ['c1', 'c2']);
  assert.equal(formatHistoryFeedback(tagCmd, 'redo'), 'Redid Tag: Amin');
  photos = applyHistoryCommand(photos, tagCmd, 'undo').updatedPhotos;
  assert.deepEqual(photos[0].categoryIds, ['c1']);
});

test('stripBlobsFromPhoto omits binary blobs and delete history restores/re-deletes cleanly', () => {
  const fakeBlob = new Blob(['x'], { type: 'application/octet-stream' });
  const rich = makePhoto('d1', 'DSC_010', {
    nefFile: fakeBlob as any,
    jpgFile: fakeBlob as any,
    fullBlob: fakeBlob,
    thumbBlob: fakeBlob,
    categoryIds: ['c1'],
  });
  const stripped = stripBlobsFromPhoto(rich) as any;
  assert.equal('nefFile' in stripped, false);
  assert.equal('jpgFile' in stripped, false);
  assert.equal('fullBlob' in stripped, false);
  assert.equal('thumbBlob' in stripped, false);
  assert.deepEqual(stripped.categoryIds, ['c1']);

  const delCmd = {
    type: 'delete' as const,
    snapshots: [stripped],
    timestamp: 10,
  };
  const remaining = [makePhoto('d2', 'DSC_020')];
  const restored = applyHistoryCommand(remaining, delCmd, 'undo');
  assert.deepEqual(
    restored.updatedPhotos.map((p) => p.id),
    ['d1', 'd2']
  );
  assert.equal(restored.cannotRestoreOsDeleted, false);
  assert.equal(formatHistoryFeedback(delCmd, 'undo'), 'Restored 1 deleted photo');

  const redone = applyHistoryCommand(restored.updatedPhotos, delCmd, 'redo');
  assert.deepEqual(
    redone.updatedPhotos.map((p) => p.id),
    ['d2']
  );

  // OS-level trash deletion refuses auto-restore with clear message
  const osDelCmd = { ...delCmd, osDeleted: true };
  const osUndo = applyHistoryCommand(remaining, osDelCmd, 'undo');
  assert.equal(osUndo.cannotRestoreOsDeleted, true);
  assert.equal(osUndo.updatedPhotos.length, 1);
  assert.match(formatHistoryFeedback(osDelCmd, 'undo'), /cannot be auto-restored/i);
});

test('popRedoCommand round-trips cleanly with popUndoCommand', () => {
  let map = pushHistoryCommand({}, 'projA', {
    type: 'reject',
    entries: [{ photoId: 'p1', before: false, after: true }],
    timestamp: 1,
  });
  const u = popUndoCommand(map, 'projA');
  assert.equal(u.command?.type, 'reject');
  assert.equal(u.nextMap.projA.undoStack.length, 0);
  assert.equal(u.nextMap.projA.redoStack.length, 1);

  const r = popRedoCommand(u.nextMap, 'projA');
  assert.equal(r.command?.type, 'reject');
  assert.equal(r.nextMap.projA.undoStack.length, 1);
  assert.equal(r.nextMap.projA.redoStack.length, 0);
});

test('resolveRapidTagPlacement implements Cases A, B, and C dynamically', () => {
  // Case A: Split view + single photo selected -> centered over Grid column, Loupe sharp
  assert.equal(
    resolveRapidTagPlacement({ viewMode: 'split', isFullscreen: false, selectedCount: 1 }),
    'split-grid-center'
  );
  // Case B: Pure Grid or multi-selection -> centered over catalog workspace
  assert.equal(
    resolveRapidTagPlacement({ viewMode: 'grid', isFullscreen: false, selectedCount: 1 }),
    'workspace-center'
  );
  assert.equal(
    resolveRapidTagPlacement({ viewMode: 'split', isFullscreen: false, selectedCount: 4 }),
    'workspace-center'
  );
  // Case C: Full-width Loupe or Fullscreen -> docked along left edge
  assert.equal(
    resolveRapidTagPlacement({ viewMode: 'loupe', isFullscreen: false, selectedCount: 1 }),
    'loupe-left-edge'
  );
  assert.equal(
    resolveRapidTagPlacement({ viewMode: 'compare', isFullscreen: true, selectedCount: 2 }),
    'loupe-left-edge'
  );
});
