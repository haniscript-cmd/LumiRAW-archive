export interface LumiNativeWindowApi {
  minimize: () => Promise<boolean>;
  maximize: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  setFullscreen: (flag: boolean) => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
  close: () => Promise<boolean>;
  confirmClose: () => Promise<boolean>;
  onMaximizedChanged: (callback: (isMaximized: boolean) => void) => () => void;
  onFullscreenChanged: (callback: (isFullscreen: boolean) => void) => () => void;
  onCloseRequested: (callback: () => void) => () => void;
}

export interface LumiNativeScanEntry {
  name: string;
  path: string;
  relativePath: string;
  size: number;
  lastModified: number;
}

export interface LumiNativeFsApi {
  pickDirectory: (defaultPath?: string) => Promise<string | null>;
  pickFiles: (options?: {
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string[]>;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
  scanDirectory: (dirPath: string, recursive?: boolean) => Promise<LumiNativeScanEntry[]>;
  stat: (targetPath: string) => Promise<{
    exists: boolean;
    isFile: boolean;
    isDirectory: boolean;
    size: number;
    mtimeMs: number;
  }>;
  listDir: (dirPath: string) => Promise<
    Array<{ name: string; isDirectory: boolean; isFile: boolean }>
  >;
  readFile: (filePath: string) => Promise<ArrayBuffer>;
  writeFile: (
    filePath: string,
    data: ArrayBuffer | Uint8Array | string
  ) => Promise<{ ok: boolean; path: string }>;
  copyFile: (srcPath: string, destPath: string) => Promise<{ ok: boolean; path: string }>;
  moveFile: (srcPath: string, destPath: string) => Promise<{ ok: boolean; path: string }>;
  deleteFile: (filePath: string) => Promise<{ ok: boolean }>;
  saveProjectDialog: (defaultName?: string, defaultDir?: string) => Promise<string | null>;
  openProjectDialog: (defaultDir?: string) => Promise<string | null>;
}

export interface LumiNativeEditorsApi {
  scan: () => Promise<{ ok: boolean; photoshop: string; lightroom: string }>;
  browse: (editorKind: 'photoshop' | 'lightroom') => Promise<{
    ok: boolean;
    canceled?: boolean;
    path?: string;
  }>;
  launch: (payload: {
    executablePath: string;
    filePaths: string[];
    cameraRawFilter?: boolean;
  }) => Promise<{ ok: boolean; fallback?: boolean; error?: string }>;
}

export interface LumiNativeBridge {
  isElectron: true;
  platform: string;
  getPathForFile: (file: File) => string;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
  window: LumiNativeWindowApi;
  fs: LumiNativeFsApi;
  drag: {
    startNativeDrag: (filePaths: string[]) => void;
  };
  clipboard: {
    copyFiles: (filePaths: string[]) => Promise<{ ok: boolean; count: number }>;
  };
  editors: LumiNativeEditorsApi;
}

declare global {
  interface Window {
    lumiNative?: LumiNativeBridge;
  }
}

export function getLumiNative(): LumiNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = window.lumiNative;
  if (candidate && candidate.isElectron === true) {
    return candidate;
  }
  return null;
}

export function isElectronEnvironment(): boolean {
  return getLumiNative() !== null;
}

export function getFileDiskPath(file: File | undefined | null): string {
  if (!file) return '';
  const native = getLumiNative();
  if (native && typeof native.getPathForFile === 'function') {
    try {
      const p = native.getPathForFile(file);
      if (typeof p === 'string' && p.trim().length > 0) return p.trim();
    } catch {
      // Ignore
    }
  }
  const legacyPath = (file as unknown as { path?: string }).path;
  if (typeof legacyPath === 'string' && legacyPath.trim().length > 0) {
    return legacyPath.trim();
  }
  return '';
}

export interface PhotoPathCarrier {
  filePath?: string;
  nefPath?: string;
  jpgPath?: string;
  editedPath?: string;
  nefFile?: File;
  jpgFile?: File;
  editedFile?: File;
}

export function resolvePhotoDiskPath(
  photo: PhotoPathCarrier | undefined | null,
  prefer: 'jpg' | 'raw' | 'any' = 'any'
): string {
  if (!photo) return '';
  const jpg = (photo.jpgPath || getFileDiskPath(photo.jpgFile) || '').trim();
  const raw = (photo.nefPath || getFileDiskPath(photo.nefFile) || '').trim();
  const main = (photo.filePath || '').trim();
  if (prefer === 'jpg') return jpg || main || raw;
  if (prefer === 'raw') return raw || main || jpg;
  return main || raw || jpg;
}

export function tryStartElectronNativeDrag(filePaths: string[]): boolean {
  const native = getLumiNative();
  if (!native) return false;
  const clean = filePaths.filter((p) => typeof p === 'string' && p.trim().length > 0);
  if (clean.length === 0) return false;
  try {
    native.drag.startNativeDrag(clean);
    return true;
  } catch {
    return false;
  }
}
