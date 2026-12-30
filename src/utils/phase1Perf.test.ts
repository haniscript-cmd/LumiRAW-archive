import test from 'node:test';
import assert from 'node:assert/strict';
import { clampWorkerPoolSize } from './nefExtractor';
import { createPrioritizedQueue } from './thumbQueue';
import { BoundedFullResCache, withTimeout } from './rawPreviewCache';

test('clampWorkerPoolSize strictly caps pool size to 2-3 reusable workers by default', () => {
  assert.equal(clampWorkerPoolSize(undefined, 16), 3);
  assert.equal(clampWorkerPoolSize(undefined, 8), 3);
  assert.equal(clampWorkerPoolSize(undefined, 6), 3);
  assert.equal(clampWorkerPoolSize(undefined, 4), 2);
  assert.equal(clampWorkerPoolSize(undefined, 2), 2);
  assert.equal(clampWorkerPoolSize(10, 16), 3);
  assert.equal(clampWorkerPoolSize(0, 16), 1);
  assert.equal(clampWorkerPoolSize(2, 16), 2);
});

test('createPrioritizedQueue defaults to 3, clamps maxConcurrency to 3, and pauses/resumes cleanly', async () => {
  const queue = createPrioritizedQueue<number>();
  assert.equal(queue.getStats().maxConcurrency, 3);

  queue.setMaxConcurrency(12);
  assert.equal(queue.getStats().maxConcurrency, 3);

  queue.setPaused(true);
  assert.equal(queue.isPaused(), true);

  const ran: number[] = [];
  const p1 = queue.enqueue({
    id: 't1',
    run: async () => {
      ran.push(1);
      return 1;
    },
  });
  const p2 = queue.enqueue({
    id: 't2',
    run: async () => {
      ran.push(2);
      return 2;
    },
  });

  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(ran, [], 'Paused queue must not start tasks');
  assert.equal(queue.getStats().queued, 2);

  queue.setPaused(false);
  assert.equal(queue.isPaused(), false);
  const results = await Promise.all([p1, p2]);
  assert.deepEqual(results, [1, 2]);
  assert.equal(queue.getStats().active, 0);
  assert.equal(queue.getStats().queued, 0);
});

test('withTimeout rejects promptly on AbortSignal before and during pending work', async () => {
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await assert.rejects(
    () => withTimeout(Promise.resolve('ok'), 5000, 'pre-aborted', alreadyAborted.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );

  const midFlight = new AbortController();
  const neverResolves = new Promise<string>(() => {});
  const start = Date.now();
  setTimeout(() => midFlight.abort(), 20);
  await assert.rejects(
    () => withTimeout(neverResolves, 5000, 'mid-flight', midFlight.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );
  assert.ok(Date.now() - start < 500, 'Abort must settle immediately rather than waiting for timeout');
});

test('BoundedFullResCache synchronously evicts oldest entries and clears all resources', () => {
  const evicted: string[] = [];
  const cache = new BoundedFullResCache<{ url: string }>(3, (entry) => {
    evicted.push(entry.url);
  });

  cache.set('a', { url: 'blob:a' });
  cache.set('b', { url: 'blob:b' });
  cache.set('c', { url: 'blob:c' });
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, []);

  // Touch 'a' so 'b' becomes LRU
  cache.get('a');
  cache.set('d', { url: 'blob:d' });
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, ['blob:b']);

  cache.clear();
  assert.equal(cache.size, 0);
  assert.deepEqual(evicted, ['blob:b', 'blob:c', 'blob:a', 'blob:d']);
});
