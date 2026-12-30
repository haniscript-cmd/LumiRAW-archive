/**
 * Bounded concurrency + viewport-priority task queue for RAW thumbnail extraction.
 * Guarantees at most `maxConcurrency` simultaneous reads/extractions and always
 * schedules prioritized (visible/near-visible) photo IDs ahead of off-screen items.
 */

export interface PrioritizedTask<T> {
  id: string;
  projectId?: string;
  signal?: AbortSignal;
  run: (signal: AbortSignal) => Promise<T>;
  priority?: number;
}

export interface PrioritizedQueueOptions {
  /** Per-task safety timeout in milliseconds. Defaults to 8000ms. */
  perTaskTimeoutMs?: number;
  /** Optional hook invoked when a task exceeds perTaskTimeoutMs. */
  onTimeout?: (taskId: string, timeoutMs: number, projectId?: string) => void;
}

export interface PrioritizedQueueController<T> {
  enqueue: (task: PrioritizedTask<T>) => Promise<T>;
  prioritize: (visibleIds: string[]) => void;
  setMaxConcurrency: (limit: number) => void;
  setPaused: (paused: boolean) => void;
  isPaused: () => boolean;
  cancelProject: (projectId: string) => number;
  cancelAll: () => void;
  getStats: () => { active: number; queued: number; maxConcurrency: number; paused: boolean };
}

function makeAbortError(message = 'Queue task aborted'): DOMException {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message) as Error & { name: string };
  err.name = 'AbortError';
  return err as unknown as DOMException;
}

function makeTimeoutError(taskId: string, timeoutMs: number): Error {
  const err = new Error(`Thumbnail task "${taskId}" timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

export function createPrioritizedQueue<T = unknown>(
  maxConcurrency = 4,
  options?: PrioritizedQueueOptions
): PrioritizedQueueController<T> {
  let safeLimit = Math.max(1, Math.min(4, Math.floor(maxConcurrency) || 4));
  const perTaskTimeoutMs =
    typeof options?.perTaskTimeoutMs === 'number' && options.perTaskTimeoutMs > 0
      ? Math.floor(options.perTaskTimeoutMs)
      : 8000;
  const onTimeout = options?.onTimeout;

  let paused = false;
  const pending: Array<{
    id: string;
    projectId?: string;
    externalSignal?: AbortSignal;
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
  const inFlightProjectById = new Map<string, string | undefined>();
  const projectControllers = new Map<string, AbortController>();
  const activeTaskControllers = new Set<{ projectId?: string; controller: AbortController }>();
  let globalAbortController = new AbortController();

  const getProjectController = (projectId: string): AbortController => {
    let ctrl = projectControllers.get(projectId);
    if (!ctrl || ctrl.signal.aborted) {
      ctrl = new AbortController();
      projectControllers.set(projectId, ctrl);
    }
    return ctrl;
  };

  const sortPending = () => {
    pending.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.seq - b.seq;
    });
  };

  const linkAbort = (source: AbortSignal | undefined, target: AbortController): (() => void) => {
    if (!source) return () => {};
    if (source.aborted) {
      if (!target.signal.aborted) target.abort(source.reason);
      return () => {};
    }
    const handler = () => {
      if (!target.signal.aborted) target.abort(source.reason);
    };
    source.addEventListener('abort', handler, { once: true });
    return () => {
      source.removeEventListener('abort', handler);
    };
  };

  const pump = () => {
    if (paused) return;
    while (active < safeLimit && pending.length > 0) {
      const next = pending.shift();
      if (!next) break;

      if (next.externalSignal?.aborted) {
        inFlightPromises.delete(next.id);
        inFlightProjectById.delete(next.id);
        next.reject(makeAbortError('Queue task aborted before start'));
        continue;
      }

      const taskController = new AbortController();
      const projectCtrl = next.projectId ? getProjectController(next.projectId) : undefined;
      const unlinkGlobal = linkAbort(globalAbortController.signal, taskController);
      const unlinkProject = linkAbort(projectCtrl?.signal, taskController);
      const unlinkExternal = linkAbort(next.externalSignal, taskController);

      const activeEntry = { projectId: next.projectId, controller: taskController };
      activeTaskControllers.add(activeEntry);
      active += 1;

      let settled = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      let onTaskAbort: (() => void) | null = null;

      const finish = (outcome: { ok: true; value: T } | { ok: false; err: unknown }) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        if (onTaskAbort) {
          taskController.signal.removeEventListener('abort', onTaskAbort);
          onTaskAbort = null;
        }
        unlinkGlobal();
        unlinkProject();
        unlinkExternal();
        activeTaskControllers.delete(activeEntry);
        active = Math.max(0, active - 1);
        inFlightPromises.delete(next.id);
        inFlightProjectById.delete(next.id);

        if (outcome.ok) {
          next.resolve(outcome.value);
        } else {
          next.reject(outcome.err);
        }

        // Always re-drive the queue unless paused (setPaused(false) will re-trigger pump())
        if (!paused) {
          pump();
        }
      };

      onTaskAbort = () => {
        finish({ ok: false, err: makeAbortError('Queue task aborted') });
      };
      taskController.signal.addEventListener('abort', onTaskAbort, { once: true });

      timeoutHandle = setTimeout(() => {
        if (settled) return;
        try {
          onTimeout?.(next.id, perTaskTimeoutMs, next.projectId);
        } catch {
          // ignore observer errors
        }
        const timeoutErr = makeTimeoutError(next.id, perTaskTimeoutMs);
        // Settle caller with TimeoutError first so onTaskAbort does not mask it as generic AbortError
        finish({ ok: false, err: timeoutErr });
        if (!taskController.signal.aborted) {
          taskController.abort(timeoutErr);
        }
      }, perTaskTimeoutMs);

      Promise.resolve()
        .then(() => {
          if (taskController.signal.aborted) {
            throw makeAbortError('Queue task aborted');
          }
          return next.run(taskController.signal);
        })
        .then(
          (value) => finish({ ok: true, value }),
          (err) => finish({ ok: false, err })
        );
    }
  };

  return {
    enqueue(task) {
      const existing = inFlightPromises.get(task.id);
      if (existing) {
        const existingProj = inFlightProjectById.get(task.id);
        if (existingProj === task.projectId) {
          return existing;
        }
      }

      if (task.signal?.aborted) {
        return Promise.reject(makeAbortError('Queue task aborted before enqueue'));
      }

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
          projectId: task.projectId,
          externalSignal: task.signal,
          run: task.run,
          priority,
          seq: seqCounter++,
          resolve,
          reject,
        });
        inFlightProjectById.set(task.id, task.projectId);
        sortPending();
        pump();
      });
      if (inFlightProjectById.has(task.id)) {
        inFlightPromises.set(task.id, promise);
      }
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
      safeLimit = Math.max(1, Math.min(4, Math.floor(limit) || 4));
      pump();
    },

    setPaused(nextPaused) {
      const wasPaused = paused;
      paused = Boolean(nextPaused);
      if (!paused && (wasPaused || pending.length > 0)) {
        pump();
      }
    },

    isPaused() {
      return paused;
    },

    cancelProject(projectId) {
      if (!projectId) return 0;

      let cancelledCount = 0;
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].projectId === projectId) {
          const [removed] = pending.splice(i, 1);
          inFlightPromises.delete(removed.id);
          inFlightProjectById.delete(removed.id);
          removed.reject(makeAbortError(`Project "${projectId}" cancelled`));
          cancelledCount++;
        }
      }

      for (const entry of Array.from(activeTaskControllers)) {
        if (entry.projectId === projectId && !entry.controller.signal.aborted) {
          cancelledCount++;
          entry.controller.abort(makeAbortError(`Project "${projectId}" cancelled`));
        }
      }

      const ctrl = projectControllers.get(projectId);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort(makeAbortError(`Project "${projectId}" cancelled`));
      }
      projectControllers.delete(projectId);

      return cancelledCount;
    },

    cancelAll() {
      globalAbortController.abort(makeAbortError('Queue cancelled'));
      globalAbortController = new AbortController();
      for (const ctrl of projectControllers.values()) {
        if (!ctrl.signal.aborted) ctrl.abort(makeAbortError('Queue cancelled'));
      }
      projectControllers.clear();
      inFlightPromises.clear();
      inFlightProjectById.clear();
      const dropped = pending.splice(0, pending.length);
      for (const item of dropped) {
        item.reject(makeAbortError('Queue cancelled'));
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
