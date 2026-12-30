import type { ProjectSource } from '../types/studio';
import {
  getSourceRootPath,
  isAbsoluteDiskPath,
  normalizeDiskPath,
  reconstructPhotoDiskPathFromSources,
} from './pathRehydration';
import { logWarn } from './debugLogger';

export interface LumiNativeWindowApi {
  minimize: () => Promise<boolean>;
  maximize: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  setFullscreen: (flag: boolean) => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
  close: () => Promise<boolean>;
  confirmClose: () => Promise<boolean>;
  forceClose: () => Promise<boolean>;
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
  revealInExplorer?: (targetPath: string) => Promise<boolean>;
  getDefaultProjectsDir?: () => Promise<string>;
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
  readFileHead?: (filePath: string, maxBytes?: number) => Promise<ArrayBuffer>;
  writeFile: (
    filePath: string,
    data: ArrayBuffer | Uint8Array | string
  ) => Promise<{ ok: boolean; path: string }>;
  copyFile: (srcPath: string, destPath: string) => Promise<{ ok: boolean; path: string }>;
  moveFile: (srcPath: string, destPath: string) => Promise<{ ok: boolean; path: string }>;
  deleteFile: (filePath: string) => Promise<{ ok: boolean }>;
  renameDirectory?: (
    oldPath: string,
    newName: string
  ) => Promise<{ ok: boolean; oldPath?: string; newPath?: string; name?: string; error?: string }>;
  moveDirectory?: (
    srcDirPath: string,
    targetParentDirPath: string
  ) => Promise<{ ok: boolean; oldPath?: string; newPath?: string; error?: string }>;
  checkRemovableDrives?: (paths: string[]) => Promise<string[]>;
  saveProjectDialog: (defaultName?: string, defaultDir?: string) => Promise<string | null>;
  openProjectDialog: (defaultDir?: string) => Promise<string | null>;
}

export interface LumiNativeEditorsApi {
  scan: () => Promise<{ ok: boolean; photoshop: string; lightroom: string }>;
  browse: (editorKind: 'photoshop' | 'lightroom' | 'custom') => Promise<{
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

export interface LumiNativeLogEntry {
  id?: number;
  ts: number;
  source: 'MAIN' | 'RENDERER';
  level: 'debug' | 'info' | 'warn' | 'error';
  category: 'import' | 'preview' | 'raw' | 'window' | 'drag' | 'clipboard' | 'error' | 'app';
  message: string;
  detail?: string;
}

export interface LumiNativeLogsApi {
  append: (entry: LumiNativeLogEntry) => void;
  getAll: () => Promise<LumiNativeLogEntry[]>;
  clear: () => Promise<boolean>;
  openFolder: () => Promise<boolean>;
  exportToFile: (content: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean }>;
  onEntry: (callback: (entry: LumiNativeLogEntry) => void) => () => void;
}

export interface LumiNativeRawThumbResult {
  ok: boolean;
  jpegBytes?: Uint8Array;
  mimeType?: string;
  width?: number;
  height?: number;
  orientation?: number;
  orientationDegrees?: number;
  embeddedHasExifOrientation?: boolean;
  fileSize?: number;
  source?: string;
  exif?: {
    make?: string;
    camera?: string;
    lens?: string;
    shutter?: string;
    aperture?: string;
    iso?: number;
    focalLength?: string;
    dateTaken?: string;
  };
  error?: string;
}

export type LumiUpdateStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'dev-disabled'
  | 'error';

export interface LumiUpdateStatus {
  state: LumiUpdateStatusState;
  currentVersion: string;
  version?: string;
  releaseNotes?: string;
  progressPercent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  message?: string;
  feedUrl?: string;
}

export interface LumiNativeUpdaterApi {
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<LumiUpdateStatus>;
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installUpdateNow: () => Promise<{ ok: boolean; error?: string }>;
  setAutoInstallOnQuit?: (enabled: boolean) => Promise<boolean>;
  onStatus: (callback: (status: LumiUpdateStatus) => void) => () => void;
}

export interface LumiNativeBridge {
  isElectron: true;
  platform: string;
  getPathForFile: (file: File) => string;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
  revealInExplorer?: (targetPath: string) => Promise<boolean>;
  openExternal?: (url: string) => Promise<boolean>;
  window: LumiNativeWindowApi;
  fs: LumiNativeFsApi;
  drag: {
    startNativeDrag: (filePaths: string[]) => void;
  };
  clipboard: {
    copyFiles: (filePaths: string[]) => Promise<{ ok: boolean; count: number; error?: string }>;
  };
  editors: LumiNativeEditorsApi;
  raw?: {
    extractThumb: (filePath: string) => Promise<LumiNativeRawThumbResult>;
    getFullResPreview?: (filePath: string) => Promise<LumiNativeRawThumbResult>;
    readRawForDecode?: (filePath: string) => Promise<{
      ok: boolean;
      rawBytes?: Uint8Array;
      fileSize?: number;
      format?: string;
      error?: string;
    }>;
  };
  dev?: {
    openDevTools: () => Promise<boolean>;
    openUserDataFolder: () => Promise<boolean>;
    reloadWindow: () => Promise<boolean>;
  };
  cache?: {
    getSizeBytes: () => Promise<number>;
    clear: () => Promise<boolean>;
  };
  updater?: LumiNativeUpdaterApi;
  logs?: LumiNativeLogsApi;
  cli?: {
    consumeInitialPaths: () => Promise<string[]>;
    onOpenPath: (callback: (folderPath: string) => void) => () => void;
  };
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
  id?: string;
  sourceId?: string;
  relativePath?: string;
  displayFilename?: string;
  nefFilename?: string;
  jpgFilename?: string;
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
  prefer: 'jpg' | 'raw' | 'any' = 'any',
  sources?: ProjectSource[]
): string {
  if (!photo) return '';
  const jpg = (photo.jpgPath || getFileDiskPath(photo.jpgFile) || '').trim();
  const raw = (photo.nefPath || getFileDiskPath(photo.nefFile) || '').trim();
  const main = (photo.filePath || '').trim();
  const edited = (photo.editedPath || getFileDiskPath(photo.editedFile) || '').trim();

  const direct =
    prefer === 'jpg'
      ? jpg || main || raw || edited
      : prefer === 'raw'
      ? raw || main || jpg || edited
      : main || raw || jpg || edited;

  if (direct && (isAbsoluteDiskPath(direct) || !sources || sources.length === 0)) {
    return direct;
  }

  if (sources && sources.length > 0) {
    const reconstructed = reconstructPhotoDiskPathFromSources(photo, sources, prefer);
    if (reconstructed) return normalizeDiskPath(reconstructed);
  }

  return direct;
}

export function logDiskPathFailure(
  action: string,
  photo: PhotoPathCarrier | undefined | null,
  sources: ProjectSource[] | undefined,
  resolvedPath: string,
  reason: string
): void {
  const source =
    photo?.sourceId && Array.isArray(sources)
      ? sources.find((s) => s.id === photo.sourceId)
      : undefined;
  const rootPath = source ? getSourceRootPath(source, sources) : '';
  logWarn('app', `${action} failed: ${reason}`, {
    photoId: photo?.id || '',
    sourceId: photo?.sourceId || '',
    rootPath,
    resolvedPath: resolvedPath || '',
  });
}

const LOCAL_RASTER_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;

export function buildLumiMediaUrl(diskPath: string | undefined | null): string {
  if (!diskPath || typeof diskPath !== 'string') return '';
  const trimmed = diskPath.trim();
  if (!trimmed || !isElectronEnvironment()) return '';
  if (!LOCAL_RASTER_EXT_RE.test(trimmed)) return '';
  return `lumi-media://local/media?path=${encodeURIComponent(trimmed)}`;
}

const LOCAL_RAW_EXT_RE = /\.(nef|nrw|cr2|cr3|crw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|raw)$/i;

export function buildLumiThumbUrl(diskPath: string | undefined | null): string {
  if (!diskPath || typeof diskPath !== 'string') return '';
  const trimmed = diskPath.trim();
  if (!trimmed || !isElectronEnvironment()) return '';
  if (LOCAL_RASTER_EXT_RE.test(trimmed)) {
    return `lumi-media://local/media?path=${encodeURIComponent(trimmed)}`;
  }
  if (LOCAL_RAW_EXT_RE.test(trimmed)) {
    return `lumi-media://local/thumb?path=${encodeURIComponent(trimmed)}`;
  }
  return '';
}

export function buildLumiFullResUrl(diskPath: string | undefined | null): string {
  if (!diskPath || typeof diskPath !== 'string') return '';
  const trimmed = diskPath.trim();
  if (!trimmed || !isElectronEnvironment()) return '';
  if (LOCAL_RASTER_EXT_RE.test(trimmed)) {
    return `lumi-media://local/media?path=${encodeURIComponent(trimmed)}`;
  }
  if (LOCAL_RAW_EXT_RE.test(trimmed)) {
    return `lumi-media://local/fullres?path=${encodeURIComponent(trimmed)}`;
  }
  return '';
}

export function isLocalRasterPath(diskPath: string | undefined | null): boolean {
  if (!diskPath || typeof diskPath !== 'string') return false;
  return LOCAL_RASTER_EXT_RE.test(diskPath.trim());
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
