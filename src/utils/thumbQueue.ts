/**
 * Bounded concurrency + viewport-priority task queue for RAW thumbnail extraction.
 * Guarantees at most `maxConcurrency` simultaneous reads/extractions and always
 * schedules prioritized (visible/near-visible) photo IDs ahead of off-screen items.
 */

export interface PrioritizedTask<T> {
  id: string;
  run: (signal: AbortSignal) => Promise<T>;
  priority?: number;
}

export interface PrioritizedQueueController<T> {
  enqueue: (task: PrioritizedTask<T>) => Promise<T>;
  prioritize: (visibleIds: string[]) => void;
  setMaxConcurrency: (limit: number) => void;
  setPaused: (paused: boolean) => void;
  isPaused: () => boolean;
  cancelAll: () => void;
  getStats: () => { active: number; queued: number; maxConcurrency: number; paused: boolean };
}

export function createPrioritizedQueue<T = unknown>(
  maxConcurrency = 3
): PrioritizedQueueController<T> {
  let safeLimit = Math.max(1, Math.min(3, Math.floor(maxConcurrency) || 3));
  let paused = false;
  const pending: Array<{
    id: string;
    run: (signal: AbortSignal) => Promise<T>;
    priority: number;
    seq: number;
    resolve: (val: T) => void;
    reject: (err: unknown) => void;
  }> = [];

  let active = 0;
  let seqCounter = 0;
  let priorityMap = new Map<string, number>();
  const inFlightPromises = new Map<string, Promise<T>>();
  let abortController = new AbortController();

  const sortPending = () => {
    pending.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.seq - b.seq;
    });
  };

  const pump = () => {
    if (paused) return;
    while (active < safeLimit && pending.length > 0) {
      const next = pending.shift();
      if (!next) break;
      active += 1;
      const signal = abortController.signal;
      Promise.resolve()
        .then(() => {
          if (signal.aborted) {
            throw new DOMException('Queue task aborted', 'AbortError');
          }
          return next.run(signal);
        })
        .then(
          (value) => {
            active -= 1;
            inFlightPromises.delete(next.id);
            next.resolve(value);
            pump();
          },
          (err) => {
            active -= 1;
            inFlightPromises.delete(next.id);
            next.reject(err);
            pump();
          }
        );
    }
  };

  return {
    enqueue(task) {
      const existing = inFlightPromises.get(task.id);
      if (existing) return existing;

      const promise = new Promise<T>((resolve, reject) => {
        const mappedPriority = priorityMap.get(task.id);
        const priority =
          typeof task.priority === 'number'
            ? task.priority
            : typeof mappedPriority === 'number'
            ? mappedPriority
            : 0;
        pending.push({
          id: task.id,
          run: task.run,
          priority,
          seq: seqCounter++,
          resolve,
          reject,
        });
        sortPending();
        pump();
      });
      inFlightPromises.set(task.id, promise);
      return promise;
    },

    prioritize(visibleIds) {
      const nextMap = new Map<string, number>();
      const total = visibleIds.length;
      for (let i = 0; i < total; i++) {
        // Higher score for earlier visible items
        nextMap.set(visibleIds[i], 10000 + (total - i));
      }
      priorityMap = nextMap;
      if (pending.length > 1) {
        for (const item of pending) {
          const score = nextMap.get(item.id);
          item.priority = typeof score === 'number' ? score : 0;
        }
        sortPending();
      }
    },

    setMaxConcurrency(limit) {
      safeLimit = Math.max(1, Math.min(3, Math.floor(limit) || 3));
      pump();
    },

    setPaused(nextPaused) {
      paused = Boolean(nextPaused);
      if (!paused) {
        pump();
      }
    },

    isPaused() {
      return paused;
    },

    cancelAll() {
      abortController.abort();
      abortController = new AbortController();
      inFlightPromises.clear();
      const dropped = pending.splice(0, pending.length);
      for (const item of dropped) {
        item.reject(new DOMException('Queue cancelled', 'AbortError'));
      }
    },

    getStats() {
      return {
        active,
        queued: pending.length,
        maxConcurrency: safeLimit,
        paused,
      };
    },
  };
}
