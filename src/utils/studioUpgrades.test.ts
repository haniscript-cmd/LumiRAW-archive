import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWatermarkLayout } from './contactSheetRenderer';
import {
  applyCompareTransformDelta,
  resolveCompareSlotIds,
  sanitizeCompareDisplayMode,
} from './exifAndRating';
import {
  BoundedFullResCache,
  computeCrispImageSizing,
  isEmbeddedPreviewFullRes,
} from './rawPreviewCache';
import { ContactSheetWatermarkConfig, PhotoAsset } from '../types/studio';
import { pairFilesIntoAssets } from './cullingLogic';
import { deduplicatePhotos, mergeIncomingSourcePhotos } from './projectSources';
import { DEBUG_LOG_MAX_ENTRIES, createLogRingBuffer } from './debugLogger';

test('computeWatermarkLayout scales proportionally across 1080p, 4K, and 8K', () => {
  const cfg: ContactSheetWatermarkConfig = {
    enabled: true,
    text: '© LumiRaw',
    outline: true,
    fontFamily: 'Playfair Display',
    opacity: 45,
    position: 'bottom-right',
    sizeScale: 1.0,
  };
  const l1080 = computeWatermarkLayout(1920, 1080, cfg);
  const l4k = computeWatermarkLayout(3840, 2160, cfg);
  const l8k = computeWatermarkLayout(7680, 4320, cfg);

  assert.ok(Math.abs(l4k.fontSize / l1080.fontSize - 2) < 0.05);
  assert.ok(Math.abs(l8k.fontSize / l4k.fontSize - 2) < 0.05);
  assert.equal(l1080.textAlign, 'right');
  assert.equal(l1080.textBaseline, 'bottom');
  assert.equal(l1080.alpha, 0.45);
});

test('computeWatermarkLayout defaults to Plus Jakarta Sans and supports per-cell-center', () => {
  const cfg: ContactSheetWatermarkConfig = {
    enabled: true,
    text: 'PROOF',
    outline: true,
    fontFamily: '',
    opacity: 35,
    position: 'per-cell-center',
    sizeScale: 1.0,
  };
  const layout = computeWatermarkLayout(1920, 1080, cfg);
  assert.ok(layout.fontString.includes('"Plus Jakarta Sans"'));
  assert.equal(layout.textAlign, 'center');
  assert.equal(layout.textBaseline, 'middle');
});

test('sanitizeCompareDisplayMode restricts Overlay strictly to 2-photo mode', () => {
  assert.equal(sanitizeCompareDisplayMode('overlay', 2), 'overlay');
  assert.equal(sanitizeCompareDisplayMode('overlay', 3), 'side-by-side');
  assert.equal(sanitizeCompareDisplayMode('overlay', 4), 'side-by-side');
  assert.equal(sanitizeCompareDisplayMode('side-by-side', 2), 'side-by-side');
});

test('resolveCompareSlotIds fills 2, 3, and 4 slots preserving existing choices', () => {
  const vis = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(resolveCompareSlotIds(vis, ['a', 'c'], 2), ['a', 'c']);
  assert.deepEqual(resolveCompareSlotIds(vis, ['a', 'c'], 3), ['a', 'c', 'd']);
  assert.deepEqual(resolveCompareSlotIds(vis, ['a', 'c', null, null], 4), ['a', 'c', 'd', 'e']);
  assert.deepEqual(resolveCompareSlotIds([], ['a', 'b'], 2), [null, null]);
});

test('applyCompareTransformDelta syncs offsets and isolates Ctrl override', () => {
  const initial = [
    { zoom: 2, pan: { x: 10, y: -5 } },
    { zoom: 2, pan: { x: 40, y: 20 } }, // intentionally offset by (+30, +25)
  ];

  // With Ctrl override, only slot 0 shifts
  const afterCtrl = applyCompareTransformDelta(
    initial,
    0,
    { zoom: 2, pan: { x: 25, y: 5 } },
    true,
    true
  );
  assert.deepEqual(afterCtrl[0].pan, { x: 25, y: 5 });
  assert.deepEqual(afterCtrl[1].pan, { x: 40, y: 20 });

  // After releasing Ctrl, synced pan moves BOTH slots by the same delta (+10, -10) preserving offset
  const afterSync = applyCompareTransformDelta(
    afterCtrl,
    0,
    { zoom: 2, pan: { x: 35, y: -5 } },
    true,
    false
  );
  assert.deepEqual(afterSync[0].pan, { x: 35, y: -5 });
  assert.deepEqual(afterSync[1].pan, { x: 50, y: 10 });
});

test('isEmbeddedPreviewFullRes detects downscaled previews vs full sensor resolution', () => {
  // Sony A7IV style: 7008x4672 sensor, 1616x1080 embedded JPEG -> NOT full res!
  assert.equal(isEmbeddedPreviewFullRes(1616, 1080, 7008, 4672), false);
  // Nikon Z8 style: 8256x5504 sensor, 8256x5504 embedded JPEG -> full res!
  assert.equal(isEmbeddedPreviewFullRes(8256, 5504, 8256, 5504), true);
  // Orientation-swapped portrait preview vs landscape sensor dimensions
  assert.equal(isEmbeddedPreviewFullRes(4000, 6000, 6000, 4000), true);
  // Unknown sensor dimensions: >= 2800px long edge qualifies
  assert.equal(isEmbeddedPreviewFullRes(1600, 1067, 0, 0), false);
  assert.equal(isEmbeddedPreviewFullRes(4000, 2667, 0, 0), true);
});

test('BoundedFullResCache enforces LRU cap and invokes onEvict on eviction & clear', () => {
  const evicted: string[] = [];
  const cache = new BoundedFullResCache<{ id: string }>(3, (v) => evicted.push(v.id));

  cache.set('a', { id: 'a' });
  cache.set('b', { id: 'b' });
  cache.set('c', { id: 'c' });
  assert.equal(cache.size, 3);

  // Touch 'a' so 'b' becomes least-recently-used
  assert.equal(cache.get('a')?.id, 'a');
  cache.set('d', { id: 'd' });
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, ['b']);
  assert.equal(cache.get('b'), null);

  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(evicted.length, 4);
});

test('pairFilesIntoAssets deduplicates identical paths and generates globally unique IDs', () => {
  const batchA = pairFilesIntoAssets([
    { name: 'DSC_0662.NEF', size: 25000000, lastModified: 1000, diskPath: 'D:\\Shoot\\DSC_0662.NEF' },
    { name: 'DSC_0662.NEF', size: 25000000, lastModified: 1000, diskPath: 'd:/shoot/DSC_0662.NEF' },
    { name: 'DSC_0663.NEF', size: 26000000, lastModified: 2000, diskPath: 'D:\\Shoot\\DSC_0663.NEF' },
  ]);
  assert.equal(batchA.length, 2);

  const batchB = pairFilesIntoAssets([
    { name: 'DSC_0662.NEF', size: 25000000, lastModified: 1000, diskPath: 'D:\\Shoot2\\DSC_0662.NEF' },
  ]);
  assert.equal(batchB.length, 1);
  assert.notEqual(batchA[0].id, batchB[0].id);

  // Cross-source merge skips exact same normalized diskPath
  const mergedDup = mergeIncomingSourcePhotos(
    batchA as PhotoAsset[],
    [
      {
        ...batchA[0],
        id: 'dup_other_id',
        filePath: 'd:/shoot/DSC_0662.NEF',
      },
    ],
    'src_second',
    'Second Source'
  );
  assert.equal(mergedDup.skippedDuplicates, 1);
  assert.equal(mergedDup.addedAssets.length, 0);

  // deduplicatePhotos collapses duplicate IDs and normalized disk paths
  const deduped = deduplicatePhotos([
    batchA[0],
    { ...batchA[0] },
    { ...batchA[1], id: 'other_id', filePath: 'd:/shoot/DSC_0663.NEF' },
    batchB[0],
  ]);
  assert.equal(deduped.photos.length, 3);
  assert.equal(deduped.removedCount, 1);
});

test('createLogRingBuffer enforces bounded cap of 800 entries and evicts oldest', () => {
  const buf = createLogRingBuffer(DEBUG_LOG_MAX_ENTRIES);
  for (let i = 0; i < DEBUG_LOG_MAX_ENTRIES + 25; i++) {
    buf.push({
      ts: 1000 + i,
      source: i % 2 === 0 ? 'MAIN' : 'RENDERER',
      level: 'info',
      category: 'preview',
      message: `entry-${i}`,
    });
  }
  assert.equal(buf.size(), DEBUG_LOG_MAX_ENTRIES);
  const all = buf.getAll();
  assert.equal(all[0].message, 'entry-25');
  assert.equal(all[all.length - 1].message, `entry-${DEBUG_LOG_MAX_ENTRIES + 24}`);
});

test('computeCrispImageSizing uses explicit pixel dimensions when zoomed above 1x or in 1:1 actual mode', () => {
  // Fit 1x: keeps responsive layout with cssScale = 1
  const fit1x = computeCrispImageSizing({
    zoom: 1,
    fitMode: 'fit',
    natW: 6000,
    natH: 4000,
    viewW: 1200,
    viewH: 800,
    isRot90: false,
    dpr: 1,
  });
  assert.equal(fit1x.usesExplicitSize, false);
  assert.equal(fit1x.cssScale, 1);

  // Fit 2.5x: sizes explicitly to 3000x2000 with cssScale = 1 (prevents blurry GPU texture upscaling)
  const fitZoom = computeCrispImageSizing({
    zoom: 2.5,
    fitMode: 'fit',
    natW: 6000,
    natH: 4000,
    viewW: 1200,
    viewH: 800,
    isRot90: false,
    dpr: 1,
  });
  assert.equal(fitZoom.usesExplicitSize, true);
  assert.equal(fitZoom.cssScale, 1);
  assert.equal(fitZoom.width, 3000);
  assert.equal(fitZoom.height, 2000);
  assert.equal(fitZoom.maxWidth, 'none');

  // Actual 1:1 with DPR 2: maps 6000x4000 native pixels to 3000x2000 CSS pixels
  const actualDpr2 = computeCrispImageSizing({
    zoom: 1,
    fitMode: 'actual',
    natW: 6000,
    natH: 4000,
    viewW: 1200,
    viewH: 800,
    isRot90: false,
    dpr: 2,
  });
  assert.equal(actualDpr2.usesExplicitSize, true);
  assert.equal(actualDpr2.cssScale, 1);
  assert.equal(actualDpr2.width, 3000);
  assert.equal(actualDpr2.height, 2000);
});

