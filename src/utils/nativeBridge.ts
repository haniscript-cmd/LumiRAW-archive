export interface LumiNativeWindowApi {
  minimize: () => Promise<boolean>;
  maximize: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  close: () => Promise<boolean>;
  onMaximizedChanged: (callback: (isMaximized: boolean) => void) => () => void;
}

export interface LumiNativeFsApi {
  pickDirectory: (defaultPath?: string) => Promise<string | null>;
  pickFiles: (options?: {
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string[]>;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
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
