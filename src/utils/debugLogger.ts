export type DebugLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type DebugLogSource = 'MAIN' | 'RENDERER';
export type DebugLogCategory =
  | 'import'
  | 'preview'
  | 'raw'
  | 'window'
  | 'drag'
  | 'clipboard'
  | 'error'
  | 'app';

export interface DebugLogEntry {
  id: number;
  ts: number;
  source: DebugLogSource;
  level: DebugLogLevel;
  category: DebugLogCategory;
  message: string;
  detail?: string;
}

export const DEBUG_LOG_MAX_ENTRIES = 800;

export const DEBUG_LOG_CATEGORIES: readonly DebugLogCategory[] = [
  'import',
  'preview',
  'raw',
  'window',
  'drag',
  'clipboard',
  'error',
  'app',
] as const;

export interface LogRingBuffer {
  push: (entry: Omit<DebugLogEntry, 'id'> & { id?: number }) => DebugLogEntry;
  getAll: () => DebugLogEntry[];
  clear: () => void;
  size: () => number;
}

export function createLogRingBuffer(maxSize = DEBUG_LOG_MAX_ENTRIES): LogRingBuffer {
  const safeMax = Math.max(10, Math.floor(maxSize));
  let entries: DebugLogEntry[] = [];
  let nextId = 1;

  return {
    push(entry) {
      const normalized: DebugLogEntry = {
        id: typeof entry.id === 'number' && Number.isFinite(entry.id) ? entry.id : nextId++,
        ts: typeof entry.ts === 'number' && Number.isFinite(entry.ts) ? entry.ts : Date.now(),
        source: entry.source === 'MAIN' ? 'MAIN' : 'RENDERER',
        level:
          entry.level === 'debug' ||
          entry.level === 'info' ||
          entry.level === 'warn' ||
          entry.level === 'error'
            ? entry.level
            : 'info',
        category: DEBUG_LOG_CATEGORIES.includes(entry.category) ? entry.category : 'app',
        message: String(entry.message ?? ''),
        detail: entry.detail ? String(entry.detail).slice(0, 4000) : undefined,
      };
      if (normalized.id >= nextId) {
        nextId = normalized.id + 1;
      }
      entries.push(normalized);
      if (entries.length > safeMax) {
        entries = entries.slice(entries.length - safeMax);
      }
      return normalized;
    },
    getAll() {
      return entries.slice();
    },
    clear() {
      entries = [];
    },
    size() {
      return entries.length;
    },
  };
}

const ringBuffer = createLogRingBuffer(DEBUG_LOG_MAX_ENTRIES);
const listeners = new Set<() => void>();
let notifyScheduled = false;
let globalHandlersInstalled = false;

function scheduleNotify(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      notifyScheduled = false;
      listeners.forEach((fn) => {
        try {
          fn();
        } catch {
          // Ignore subscriber errors
        }
      });
    });
  } else {
    notifyScheduled = false;
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber errors
      }
    });
  }
}

function getNativeLogsApi() {
  if (typeof window === 'undefined') return null;
  const native = (window as unknown as {
    lumiNative?: {
      isElectron?: boolean;
      logs?: {
        append: (entry: {
          ts: number;
          source: DebugLogSource;
          level: DebugLogLevel;
          category: DebugLogCategory;
          message: string;
          detail?: string;
        }) => void;
        getAll: () => Promise<Array<{
          id?: number;
          ts: number;
          source: DebugLogSource;
          level: DebugLogLevel;
          category: DebugLogCategory;
          message: string;
          detail?: string;
        }>>;
        clear: () => Promise<boolean>;
        flushNow?: () => Promise<{ ok: boolean; path?: string }>;
        openFolder: () => Promise<boolean>;
        exportToFile: (content: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean }>;
        onEntry: (callback: (entry: {
          id?: number;
          ts: number;
          source: DebugLogSource;
          level: DebugLogLevel;
          category: DebugLogCategory;
          message: string;
          detail?: string;
        }) => void) => () => void;
      };
    };
  }).lumiNative;
  if (native && native.isElectron === true && native.logs) {
    return native.logs;
  }
  return null;
}

export function serializeLogDetail(detail: unknown): string | undefined {
  if (detail === undefined || detail === null) return undefined;
  if (typeof detail === 'string') return detail.trim() || undefined;
  if (detail instanceof Error) {
    return detail.stack || `${detail.name}: ${detail.message}`;
  }
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

export function logEvent(
  level: DebugLogLevel,
  category: DebugLogCategory,
  message: string,
  detail?: unknown,
  source: DebugLogSource = 'RENDERER'
): DebugLogEntry {
  const serialized = serializeLogDetail(detail);
  const entry = ringBuffer.push({
    ts: Date.now(),
    source,
    level,
    category,
    message,
    detail: serialized,
  });
  scheduleNotify();

  if (source === 'RENDERER') {
    const api = getNativeLogsApi();
    if (api) {
      try {
        api.append({
          ts: entry.ts,
          source: entry.source,
          level: entry.level,
          category: entry.category,
          message: entry.message,
          detail: entry.detail,
        });
      } catch {
        // Avoid recursive logging failures
      }
    }
  }
  return entry;
}

export function logDebug(category: DebugLogCategory, message: string, detail?: unknown): DebugLogEntry {
  return logEvent('debug', category, message, detail, 'RENDERER');
}

export function logInfo(category: DebugLogCategory, message: string, detail?: unknown): DebugLogEntry {
  return logEvent('info', category, message, detail, 'RENDERER');
}

export function logWarn(category: DebugLogCategory, message: string, detail?: unknown): DebugLogEntry {
  return logEvent('warn', category, message, detail, 'RENDERER');
}

export function logError(category: DebugLogCategory, message: string, detail?: unknown): DebugLogEntry {
  return logEvent('error', category, message, detail, 'RENDERER');
}

export function getLogEntries(): DebugLogEntry[] {
  return ringBuffer.getAll();
}

export function subscribeLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function clearLogs(): Promise<void> {
  ringBuffer.clear();
  scheduleNotify();
  const api = getNativeLogsApi();
  if (api) {
    try {
      await api.clear();
    } catch {
      // Ignore
    }
  }
}

export function formatLocalTimestamp(ts: number = Date.now()): string {
  const d = new Date(ts);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
}

export function formatLocalFileStamp(ts: number = Date.now()): string {
  const d = new Date(ts);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;
}

export function formatLogLine(entry: DebugLogEntry): string {
  const localTs = formatLocalTimestamp(entry.ts);
  const lvl = entry.level.toUpperCase().padEnd(5, ' ');
  const src = entry.source.padEnd(8, ' ');
  const cat = entry.category.toUpperCase().padEnd(9, ' ');
  const base = `[${localTs}] [${src}] [${lvl}] [${cat}] ${entry.message}`;
  return entry.detail ? `${base} | ${entry.detail.replace(/\s+/g, ' ').trim()}` : base;
}

export function formatLogsAsText(entries?: DebugLogEntry[]): string {
  const list = entries ?? ringBuffer.getAll();
  const header = [
    'LumiRaw Beta Diagnostics Log',
    `Generated: ${formatLocalTimestamp()}`,
    `Entries: ${list.length}`,
    `Platform: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'Node'}`,
    '------------------------------------------------------------',
  ];
  return [...header, ...list.map(formatLogLine)].join('\n');
}

export async function copyAllLogs(entries?: DebugLogEntry[]): Promise<boolean> {
  const text = formatLogsAsText(entries);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export async function exportLogsToTxt(entries?: DebugLogEntry[]): Promise<{
  ok: boolean;
  path?: string;
  canceled?: boolean;
}> {
  const text = formatLogsAsText(entries);
  const api = getNativeLogsApi();
  if (api) {
    try {
      return await api.exportToFile(text);
    } catch {
      return { ok: false };
    }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { ok: false };
  }
  try {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = formatLocalFileStamp();
    a.download = `lumiraw-diagnostics-${stamp}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function openLogsFolder(): Promise<boolean> {
  const api = getNativeLogsApi();
  if (!api) return false;
  try {
    return await api.openFolder();
  } catch {
    return false;
  }
}

export async function flushSessionLogsNow(): Promise<{ ok: boolean; path?: string }> {
  const api = getNativeLogsApi();
  if (!api || typeof api.flushNow !== 'function') return { ok: false };
  try {
    return await api.flushNow();
  } catch {
    return { ok: false };
  }
}

export function installGlobalErrorHandlers(): () => void {
  if (typeof window === 'undefined' || globalHandlersInstalled) {
    return () => {};
  }
  globalHandlersInstalled = true;

  const onError = (event: ErrorEvent) => {
    logError(
      'error',
      event.message || 'Uncaught window error',
      event.error instanceof Error
        ? event.error
        : `${event.filename || 'unknown'}:${event.lineno || 0}:${event.colno || 0}`
    );
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    logError('error', 'Unhandled promise rejection', event.reason);
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  let unsubscribeMain = () => {};
  const api = getNativeLogsApi();
  if (api) {
    void api
      .getAll()
      .then((initial) => {
        if (!Array.isArray(initial)) return;
        for (const item of initial) {
          ringBuffer.push({
            ts: item.ts,
            source: item.source || 'MAIN',
            level: item.level || 'info',
            category: item.category || 'app',
            message: item.message,
            detail: item.detail,
          });
        }
        scheduleNotify();
      })
      .catch(() => {});

    unsubscribeMain = api.onEntry((item) => {
      if (!item || item.source !== 'MAIN') return;
      ringBuffer.push({
        ts: item.ts,
        source: 'MAIN',
        level: item.level || 'info',
        category: item.category || 'app',
        message: item.message,
        detail: item.detail,
      });
      scheduleNotify();
    });
  }

  logInfo('app', 'Beta diagnostics logger initialized', {
    electron: Boolean(api),
  });

  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    unsubscribeMain();
    globalHandlersInstalled = false;
  };
}
