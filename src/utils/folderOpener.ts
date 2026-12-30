import { getLumiNative, isElectronEnvironment } from './nativeBridge';

export interface VisualOutputFileItem {
  id: string;
  filename: string;
  folderName: string;
  destinationPath: string;
  previewUrl?: string;
  byteSize?: number;
  badge?: string;
  blob?: Blob;
}

export type NativeBridgeHealthState = 'unknown' | 'alive' | 'dead';

let nativeBridgeHealth: NativeBridgeHealthState = 'unknown';
let nativeBridgeHealthPort: string | null = null;
let heartbeatTimer: number | null = null;

/**
 * Checks if the app is running inside the compiled Windows LumiRaw.exe launcher
 * which provides a local native bridge port for opening Windows Explorer directly.
 */
export function getExeNativeBridgePort(): string | null {
  if (typeof window === 'undefined') return null;
  const fromGlobal = (window as any).__LUMINANCE_BRIDGE_PORT__;
  if (fromGlobal) return String(fromGlobal);
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('bridgePort');
    if (fromQuery && /^\d+$/.test(fromQuery)) {
      return fromQuery;
    }
  } catch {
    // Ignore URL parse errors
  }
  return null;
}

/**
 * Returns the cached liveness state for the active Windows `.EXE` bridge port.
 */
export function getNativeBridgeHealthState(): NativeBridgeHealthState {
  const port = getExeNativeBridgePort();
  if (!port) return 'dead';
  if (nativeBridgeHealthPort !== port) return 'unknown';
  return nativeBridgeHealth;
}

/**
 * Synchronous check used inside `dragstart` and `Ctrl+C` so dead bridge ports
 * do NOT emit unreachable `DownloadURL` links or expire browser user activation.
 */
export function isNativeBridgeAlive(): boolean {
  const port = getExeNativeBridgePort();
  if (!port) return false;
  return nativeBridgeHealthPort === port && nativeBridgeHealth === 'alive';
}

export function setNativeBridgeHealth(port: string, alive: boolean): void {
  nativeBridgeHealthPort = port;
  nativeBridgeHealth = alive ? 'alive' : 'dead';
}

/**
 * Pings `GET /health` on the Windows `.EXE` localhost bridge to keep it alive
 * (when Edge/Chrome delegates to an existing process) and update liveness state.
 */
export async function checkNativeBridgeHealth(timeoutMs = 1500): Promise<boolean> {
  const port = getExeNativeBridgePort();
  if (!port) {
    nativeBridgeHealthPort = null;
    nativeBridgeHealth = 'dead';
    return false;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? window.setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore
        }
      }, timeoutMs)
    : null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    });
    const ok = res.ok;
    setNativeBridgeHealth(port, ok);
    return ok;
  } catch {
    setNativeBridgeHealth(port, false);
    return false;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

/**
 * Starts a lightweight periodic heartbeat against the Windows `.EXE` bridge.
 * Returns a cleanup function.
 */
export function startNativeBridgeHeartbeat(): () => void {
  if (typeof window === 'undefined') return () => {};
  const port = getExeNativeBridgePort();
  if (!port) return () => {};

  void checkNativeBridgeHealth();
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
  }
  heartbeatTimer = window.setInterval(() => {
    void checkNativeBridgeHealth();
  }, 20000);

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      void checkNativeBridgeHealth();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/**
 * Attempts to open the output folder directly in Windows File Explorer (`explorer.exe`)
 * when running inside the standalone Windows `.EXE`.
 * In standard Web browsers, returns `false` immediately without opening a misleading "Choose Folder" dialog.
 */
/**
 * Normalizes a candidate folder path for native Explorer opening.
 * Strips file:// prefixes, collapses mixed slashes, removes bogus leading
 * single-slash relative fragments like "/folder", and trims trailing slashes.
 */
export function normalizeFolderTargetPath(rawTarget: string, platform: 'win32' | 'posix' = 'win32'): string {
  if (!rawTarget || typeof rawTarget !== 'string') return '';
  let trimmed = rawTarget.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      trimmed = decodeURIComponent(parsed.pathname);
      if (platform === 'win32' && /^\/[a-zA-Z]:/.test(trimmed)) {
        trimmed = trimmed.slice(1);
      }
    } catch {
      trimmed = trimmed.replace(/^file:\/+/i, '');
    }
  }
  trimmed = trimmed.replace(/\0/g, '').trim();
  if (!trimmed) return '';
  if (platform === 'win32') {
    trimmed = trimmed.replace(/\//g, '\\');
    if (/^\\[^\\]/.test(trimmed)) {
      trimmed = trimmed.replace(/^\\+/, '');
    }
    if (/^[a-zA-Z]:\\+$/.test(trimmed)) {
      return `${trimmed[0]}:\\`;
    }
    return trimmed.replace(/\\+$/, '');
  }
  return trimmed === '/' ? '/' : trimmed.replace(/\/+$/, '');
}

/**
 * Splits a list of file paths into safe batches (20–25 files) for external editor CLI launches
 * (keeps Windows CreateProcess command-line well under 32,767 chars for Photoshop/ACR).
 */
export function chunkFileList<T>(items: T[], chunkSize = 24): T[][] {
  const size = Math.max(1, Math.min(25, Math.floor(chunkSize) || 24));
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export async function tryOpenNativeFolderInExe(folderLabel: string): Promise<boolean> {
  if (!folderLabel || !folderLabel.trim()) return false;
  const native = getLumiNative();
  if (native) {
    try {
      const opener = native.openFolderInExplorer || native.fs?.openFolderInExplorer;
      if (typeof opener === 'function') {
        return await opener(folderLabel.trim());
      }
      return false;
    } catch {
      return false;
    }
  }
  const port = getExeNativeBridgePort();
  if (!port) return false;
  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/open-folder?path=${encodeURIComponent(folderLabel)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderLabel }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Returns true when running inside the compiled desktop Windows `.EXE` wrapper,
 * Electron desktop wrapper, or a `file:` portable bundle rather than web preview.
 */
export function isDesktopWrapperEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (isElectronEnvironment()) return true;
  if (getExeNativeBridgePort()) return true;
  if ((window as any).__LUMIRAW_DESKTOP__ === true) return true;
  try {
    if (window.location.protocol === 'file:') return true;
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Best-effort native window control calls for Electron and frameless `.EXE` wrappers.
 * Falls back cleanly on close (calling `window.close()`) and returns false if blocked.
 */
export async function tryWindowControl(
  action: 'minimize' | 'maximize' | 'close'
): Promise<boolean> {
  const native = getLumiNative();
  if (native) {
    try {
      if (action === 'minimize') return await native.window.minimize();
      if (action === 'maximize') {
        await native.window.maximize();
        return true;
      }
      return await native.window.close();
    } catch {
      return false;
    }
  }

  const port = getExeNativeBridgePort();
  if (port && isNativeBridgeAlive()) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/window/${action}`, {
        method: 'POST',
      });
      if (res.ok) return true;
    } catch {
      // Fall through to safe fallback below
    }
  }

  if (action === 'close') {
    try {
      window.close();
      // Give browsers that block programmatic tab close a deterministic false return
      if (typeof document !== 'undefined' && !document.hidden) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Reads visual preview entries from a FileSystemDirectoryHandle (1 level of subfolders)
 * so the built-in Web Folder Explorer displays real exported images & folders.
 */
export async function readVisualEntriesFromDirHandle(
  dirHandle: any,
  maxItems = 80
): Promise<VisualOutputFileItem[]> {
  if (!dirHandle || typeof dirHandle.values !== 'function') return [];
  const results: VisualOutputFileItem[] = [];

  const scanDir = async (handle: any, folderLabel: string, depth: number) => {
    if (results.length >= maxItems) return;
    try {
      for await (const entry of handle.values()) {
        if (results.length >= maxItems) break;
        if (entry.kind === 'file') {
          try {
            const file: File = await entry.getFile();
            const isImage =
              /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name) ||
              file.type.startsWith('image/');
            results.push({
              id: `${folderLabel}_${file.name}_${file.lastModified}`,
              filename: file.name,
              folderName: folderLabel,
              destinationPath: `${folderLabel}/${file.name}`,
              previewUrl: isImage ? URL.createObjectURL(file) : undefined,
              byteSize: file.size,
              blob: file,
            });
          } catch {
            // Skip unreadable entry
          }
        } else if (entry.kind === 'directory' && depth < 1) {
          await scanDir(entry, entry.name, depth + 1);
        }
      }
    } catch {
      // Ignore permission or iteration errors
    }
  };

  await scanDir(dirHandle, dirHandle.name || 'Output', 0);
  return results;
}

export interface SafePickerResult {
  handle: any | null;
  status: 'picked' | 'cancelled' | 'unavailable' | 'blocked_iframe' | 'error';
  error?: unknown;
}

/**
 * Detects whether a File System Access API error was caused by running inside
 * a cross-origin iframe or restricted browser subframe context.
 */
export function isCrossOriginIframePickerError(err: any): boolean {
  if (!err) return false;
  const name = String(err.name || '');
  const msg = String(err.message || err).toLowerCase();
  if (name === 'SecurityError') return true;
  if (
    msg.includes('cross origin sub frame') ||
    msg.includes('cross-origin sub frame') ||
    msg.includes('subframe') ||
    msg.includes('not allowed to show a file picker')
  ) {
    return true;
  }
  return false;
}

/**
 * Checks/requests read permission on a FileSystemHandle inside a user gesture.
 * Returns true if readable (or if handle does not expose permission APIs).
 */
export async function ensureHandleReadPermission(
  handle: any,
  requestIfPrompt = false
): Promise<boolean> {
  if (!handle) return false;
  try {
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'read' });
      if (state === 'granted') return true;
      if (state === 'prompt' && requestIfPrompt && typeof handle.requestPermission === 'function') {
        const next = await handle.requestPermission({ mode: 'read' });
        return next === 'granted';
      }
      return state !== 'denied' && !requestIfPrompt;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Prompts the user for a readwrite directory using the File System Access API,
 * returning a structured status so callers can distinguish user cancel vs
 * cross-origin iframe blocks (and seamlessly fall back to browser Downloads).
 */
export async function pickDirectorySafe(
  rememberedHandle?: any | null,
  fallbackId?: string
): Promise<SafePickerResult> {
  const picker = (window as any).showDirectoryPicker;
  if (typeof picker !== 'function') {
    return { handle: null, status: 'unavailable' };
  }

  const opts: Record<string, any> = { mode: 'readwrite' };
  if (fallbackId) opts.id = fallbackId;
  if (rememberedHandle) opts.startIn = rememberedHandle;

  try {
    const handle = await picker(opts);
    return handle ? { handle, status: 'picked' } : { handle: null, status: 'cancelled' };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { handle: null, status: 'cancelled' };
    }
    if (isCrossOriginIframePickerError(err)) {
      return { handle: null, status: 'blocked_iframe', error: err };
    }
    // Retry without startIn if browser rejected the remembered handle (e.g. moved/deleted dir)
    if (rememberedHandle) {
      const retryOpts: Record<string, any> = { mode: 'readwrite' };
      if (fallbackId) retryOpts.id = fallbackId;
      try {
        const handle = await picker(retryOpts);
        return handle ? { handle, status: 'picked' } : { handle: null, status: 'cancelled' };
      } catch (retryErr: any) {
        if (retryErr?.name === 'AbortError') {
          return { handle: null, status: 'cancelled' };
        }
        if (isCrossOriginIframePickerError(retryErr)) {
          return { handle: null, status: 'blocked_iframe', error: retryErr };
        }
        return { handle: null, status: 'error', error: retryErr };
      }
    }
    return { handle: null, status: 'error', error: err };
  }
}

/**
 * Prompts the user for a readwrite directory using the File System Access API,
 * passing the last remembered directory handle as `startIn` so the OS file manager
 * opens directly at the user's previous export folder. Never throws SecurityError
 * in cross-origin iframes (returns null instead).
 */
export async function pickDirectoryWithRememberedStart(
  rememberedHandle?: any | null,
  fallbackId?: string
): Promise<any | null> {
  const res = await pickDirectorySafe(rememberedHandle, fallbackId);
  if (res.status === 'picked') return res.handle;
  if (res.status === 'cancelled' || res.status === 'unavailable' || res.status === 'blocked_iframe') {
    return null;
  }
  return null;
}

/**
 * Opens showSaveFilePicker starting in the last remembered directory when available,
 * returning structured status so iframe blocks never throw uncaught SecurityErrors.
 */
export async function pickSaveFileSafe(
  suggestedName: string,
  rememberedHandle?: any | null,
  fallbackId?: string
): Promise<SafePickerResult> {
  const picker = (window as any).showSaveFilePicker;
  if (typeof picker !== 'function') {
    return { handle: null, status: 'unavailable' };
  }

  const opts: Record<string, any> = {
    suggestedName,
    types: [
      {
        description: 'JPEG Image',
        accept: { 'image/jpeg': ['.jpg', '.jpeg'] },
      },
    ],
  };
  if (fallbackId) opts.id = fallbackId;
  if (rememberedHandle) opts.startIn = rememberedHandle;

  try {
    const handle = await picker(opts);
    return handle ? { handle, status: 'picked' } : { handle: null, status: 'cancelled' };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { handle: null, status: 'cancelled' };
    }
    if (isCrossOriginIframePickerError(err)) {
      return { handle: null, status: 'blocked_iframe', error: err };
    }
    if (rememberedHandle) {
      const retryOpts = { ...opts };
      delete retryOpts.startIn;
      try {
        const handle = await picker(retryOpts);
        return handle ? { handle, status: 'picked' } : { handle: null, status: 'cancelled' };
      } catch (retryErr: any) {
        if (retryErr?.name === 'AbortError') {
          return { handle: null, status: 'cancelled' };
        }
        if (isCrossOriginIframePickerError(retryErr)) {
          return { handle: null, status: 'blocked_iframe', error: retryErr };
        }
        return { handle: null, status: 'error', error: retryErr };
      }
    }
    return { handle: null, status: 'error', error: err };
  }
}

/**
 * Opens showSaveFilePicker starting in the last remembered directory when available.
 * Never throws SecurityError in cross-origin iframes (returns null instead).
 */
export async function pickSaveFileWithRememberedStart(
  suggestedName: string,
  rememberedHandle?: any | null,
  fallbackId?: string
): Promise<any | null> {
  const res = await pickSaveFileSafe(suggestedName, rememberedHandle, fallbackId);
  return res.status === 'picked' ? res.handle : null;
}


