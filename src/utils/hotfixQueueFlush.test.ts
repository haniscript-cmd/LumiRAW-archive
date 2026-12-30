import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrioritizedQueue } from './thumbQueue';
import { flushSessionWithTimeout } from './sessionStorage';
import { deduplicatePhotos } from './projectSources';
import type { PhotoAsset } from '../types/studio';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makePhoto(overrides: Partial<PhotoAsset> & { id: string; basename: string }): PhotoAsset {
  return {
    id: overrides.id,
    basename: overrides.basename,
    displayFilename: overrides.displayFilename || `${overrides.basename}.NEF`,
    format: overrides.format || 'NEF',
    fileSize: overrides.fileSize ?? 0,
    lastModified: overrides.lastModified ?? 0,
    categoryIds: overrides.categoryIds || [],
    rejected: overrides.rejected ?? false,
    rating: overrides.rating || 0,
    rotation: overrides.rotation || 0,
    thumbnailUrl: overrides.thumbnailUrl || '',
    fullResUrl: overrides.fullResUrl || '',
    filePath: overrides.filePath,
    nefPath: overrides.nefPath,
    jpgPath: overrides.jpgPath,
    exif: overrides.exif || {
      camera: '',
      lens: '',
      focalLength: '',
      aperture: '',
      shutterSpeed: '',
      iso: 100,
      dimensions: '',
    },
  };
}

describe('thumbQueue anti-stall watchdog & project-scoped cancellation', () => {
  it('frees a stalled worker slot after perTaskTimeoutMs and completes subsequent tasks', async () => {
    const timedOut: Array<{ id: string; ms: number; projectId?: string }> = [];
    const queue = createPrioritizedQueue<string>(1, {
      perTaskTimeoutMs: 40,
      onTimeout: (id, ms, projectId) => timedOut.push({ id, ms, projectId }),
    });

    const stalled = queue.enqueue({
      id: 'stalled_nef',
      projectId: 'proj_a',
      run: () => new Promise<string>(() => {}), // never settles
    });

    const next = queue.enqueue({
      id: 'healthy_nef',
      projectId: 'proj_a',
      run: async () => 'ok',
    });

    await assert.rejects(() => stalled, /timed out after 40ms/i);
    assert.equal(await next, 'ok');
    assert.equal(timedOut.length, 1);
    assert.equal(timedOut[0].id, 'stalled_nef');
    assert.equal(timedOut[0].projectId, 'proj_a');
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().queued, 0);
  });

  it('cancels only the targeted project without disturbing another project', async () => {
    const queue = createPrioritizedQueue<string>(1, { perTaskTimeoutMs: 2000 });
    let projAAborted = false;

    const projATask1 = queue.enqueue({
      id: 'a1',
      projectId: 'proj_a',
      run: (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            projAAborted = true;
            reject(new Error('aborted'));
          });
        }),
    });
    const projATask1Settled = projATask1.then(
      () => ({ ok: true as const }),
      (err) => ({ ok: false as const, err })
    );

    const projATask2 = queue.enqueue({
      id: 'a2',
      projectId: 'proj_a',
      run: async () => 'should-not-run',
    });
    const projATask2Settled = projATask2.then(
      () => ({ ok: true as const }),
      (err) => ({ ok: false as const, err })
    );

    const projBTask = queue.enqueue({
      id: 'b1',
      projectId: 'proj_b',
      run: async () => 'proj-b-ok',
    });

    // Let microtask start a1 so we verify active mid-flight abort + pending drop
    await Promise.resolve();
    const cancelled = queue.cancelProject('proj_a');
    assert.ok(cancelled >= 2);

    const r1 = await projATask1Settled;
    const r2 = await projATask2Settled;
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, false);
    assert.equal(projAAborted, true);
    assert.equal(await projBTask, 'proj-b-ok');
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().queued, 0);
  });

  it('cleanly drains pending tasks after pause -> active finishes -> resume', async () => {
    const queue = createPrioritizedQueue<string>(1, { perTaskTimeoutMs: 1000 });
    const order: string[] = [];

    const first = queue.enqueue({
      id: 't1',
      projectId: 'p1',
      run: async () => {
        await sleep(25);
        order.push('t1');
        return 't1';
      },
    });

    const second = queue.enqueue({
      id: 't2',
      projectId: 'p1',
      run: async () => {
        order.push('t2');
        return 't2';
      },
    });

    queue.setPaused(true);
    assert.equal(await first, 't1');
    await sleep(20);
    // Still paused, t2 must wait
    assert.deepEqual(order, ['t1']);

    queue.setPaused(false);
    assert.equal(await second, 't2');
    assert.deepEqual(order, ['t1', 't2']);
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().queued, 0);
  });
});

describe('session restore deduplication & bounded quit flush', () => {
  it('collapses legacy duplicate records sharing the same canonical disk path', () => {
    const photos: PhotoAsset[] = [
      makePhoto({
        id: 'old_id_1',
        basename: 'DSC_0364',
        filePath: 'D:\\Shoot\\RAW\\DSC_0364.NEF',
        nefPath: 'D:\\Shoot\\RAW\\DSC_0364.NEF',
        categoryIds: ['cat_fav'],
        rating: 4,
      }),
      makePhoto({
        id: 'new_id_2',
        basename: 'DSC_0364',
        filePath: 'd:/shoot/raw/dsc_0364.nef',
        nefPath: 'd:/shoot/raw/dsc_0364.nef',
        categoryIds: ['cat_pick'],
        thumbnailUrl: 'blob:http://localhost/thumb-364',
      }),
      makePhoto({
        id: 'unique_365',
        basename: 'DSC_0365',
        filePath: 'D:\\Shoot\\RAW\\DSC_0365.NEF',
        nefPath: 'D:\\Shoot\\RAW\\DSC_0365.NEF',
      }),
    ];

    const res = deduplicatePhotos(photos);
    assert.equal(res.removedCount, 1);
    assert.equal(res.photos.length, 2);
    const merged = res.photos.find((p) => p.basename === 'DSC_0364');
    assert.ok(merged);
    assert.equal(merged!.thumbnailUrl, 'blob:http://localhost/thumb-364');
    assert.ok(merged!.categoryIds.includes('cat_fav'));
    assert.ok(merged!.categoryIds.includes('cat_pick'));
  });

  it('bounds hung session flush promises to timeoutMs', async () => {
    const start = Date.now();
    const hung = flushSessionWithTimeout(new Promise<boolean>(() => {}), 45, false);
    const res = await hung;
    const elapsed = Date.now() - start;
    assert.equal(res.completed, false);
    assert.equal(res.value, false);
    assert.ok(elapsed >= 35 && elapsed < 500, `Expected bounded timeout, got ${elapsed}ms`);

    const fast = await flushSessionWithTimeout(Promise.resolve(true), 200, false);
    assert.equal(fast.completed, true);
    assert.equal(fast.value, true);
  });
});
