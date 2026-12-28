import { PhotoAsset } from '../types/studio';
import {
  extractLargestJpegFromBuffer,
  readJpegDimensions,
  readRawSensorDimensions,
} from './nefExtractor';
import { decodeFullRawSensorToBlob } from './rawConverter';
import { buildLumiMediaUrl, getLumiNative } from './nativeBridge';
import { logDebug, logError, logInfo, logWarn } from './debugLogger';

export type FullResPreviewSource =
  | 'embedded-full'
  | 'paired-jpeg'
  | 'libraw-wasm'
  | 'direct-image'
  | 'lumi-media';

export interface FullResPreviewEntry {
  photoId: string;
  objectUrl: string;
  ownsObjectUrl: boolean;
  bitmap: ImageBitmap | null;
  width: number;
  height: number;
  source: FullResPreviewSource;
}

const PREVIEW_RESOLVE_TIMEOUT_MS = 12000;
const LIBRAW_DECODE_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout after ${ms}ms during ${label}`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Pure check determining whether an embedded JPEG preview genuinely matches full sensor resolution
 * (within 92% on the long edge to allow minor camera aspect/crop padding).
 */
export function isEmbeddedPreviewFullRes(
  embeddedWidth: number,
  embeddedHeight: number,
  sensorWidth: number,
  sensorHeight: number
): boolean {
  if (embeddedWidth <= 0 || embeddedHeight <= 0) return false;
  const embLong = Math.max(embeddedWidth, embeddedHeight);
  const embShort = Math.min(embeddedWidth, embeddedHeight);
  if (sensorWidth <= 0 || sensorHeight <= 0) {
    // Unknown sensor dims: treat >= 2800px long edge as full-resolution preview
    return embLong >= 2800;
  }
  const senLong = Math.max(sensorWidth, sensorHeight);
  const senShort = Math.min(sensorWidth, sensorHeight);
  return embLong >= senLong * 0.92 && embShort >= senShort * 0.9;
}

/**
 * Generic bounded LRU cache with explicit resource cleanup hook so evicted
 * full-resolution `ImageBitmap`s are closed and object URLs are revoked immediately.
 */
export class BoundedFullResCache<T> {
  private map = new Map<string, T>();
  private readonly maxEntries: number;
  private readonly onEvict?: (entry: T, key: string) => void;

  constructor(maxEntries = 6, onEvict?: (entry: T, key: string) => void) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.onEvict = onEvict;
  }

  public get(key: string): T | null {
    const val = this.map.get(key);
    if (val === undefined) return null;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  public has(key: string): boolean {
    return this.map.has(key);
  }

  public set(key: string, value: T): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!;
      this.map.delete(key);
      if (prev !== value) {
        this.onEvict?.(prev, key);
      }
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = this.map.get(oldestKey)!;
        this.map.delete(oldestKey);
        this.onEvict?.(oldest, oldestKey);
      }
    }
    this.map.set(key, value);
  }

  public get size(): number {
    return this.map.size;
  }

  public keys(): string[] {
    return Array.from(this.map.keys());
  }

  public clear(): void {
    for (const [k, v] of this.map.entries()) {
      this.onEvict?.(v, k);
    }
    this.map.clear();
  }
}

const DEFAULT_CACHE_LIMIT = 8;

function disposeEntry(entry: FullResPreviewEntry): void {
  try {
    entry.bitmap?.close();
  } catch {
    // Ignore already-closed bitmap
  }
  if (entry.ownsObjectUrl && entry.objectUrl) {
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // Ignore already-revoked URL
    }
  }
  logDebug('preview', `LRU evicted full-res preview for ${entry.photoId}`, {
    source: entry.source,
    ownedUrl: entry.ownsObjectUrl,
  });
}

const fullResCache = new BoundedFullResCache<FullResPreviewEntry>(
  DEFAULT_CACHE_LIMIT,
  disposeEntry
);
const pendingResolutions = new Map<string, Promise<FullResPreviewEntry | null>>();

function cacheKeyForPhoto(photo: PhotoAsset): string {
  return `${photo.id}|${photo.fileSize}|${photo.lastModified}|${photo.filePath || ''}|${photo.fullResUrl || ''}`;
}

export function getCachedTrueFullResPreview(photo: PhotoAsset): FullResPreviewEntry | null {
  return fullResCache.get(cacheKeyForPhoto(photo));
}

export function getTrueFullResCacheSize(): number {
  return fullResCache.size;
}

export function clearTrueFullResPreviewCache(): void {
  fullResCache.clear();
  pendingResolutions.clear();
}

async function createBitmapFromBlobSafe(blob: Blob): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

async function readDiskBytesViaElectron(diskPath: string | undefined): Promise<Uint8Array | null> {
  if (!diskPath) return null;
  const native = getLumiNative();
  if (!native) return null;
  try {
    const ab = await withTimeout(
      native.fs.readFile(diskPath),
      PREVIEW_RESOLVE_TIMEOUT_MS,
      `fs.readFile(${diskPath})`
    );
    return new Uint8Array(ab);
  } catch (err) {
    logWarn('raw', `Electron fs.readFile failed for ${diskPath}`, err);
    return null;
  }
}

/**
 * Resolves a true 100% native-resolution preview for Loupe, Fullscreen, Compare, and Hold Z.
 * - For JPEG/raster files in Electron: prefers safe `lumi-media://` protocol when diskPath exists.
 * - For RAW files: reads bytes from `nefFile` -> `nefHandle` -> Electron `fs.readFile(diskPath)`;
 *   extracts largest full-sensor embedded JPEG, or falls back to `libraw-wasm` with timeouts.
 * - Never revokes thumbnail URLs owned outside this cache.
 */
export async function resolveTrueFullResPreview(
  photo: PhotoAsset,
  signal?: AbortSignal
): Promise<FullResPreviewEntry | null> {
  if (signal?.aborted) return null;
  const key = cacheKeyForPhoto(photo);
  const hit = fullResCache.get(key);
  if (hit) return hit;

  const pending = pendingResolutions.get(key);
  if (pending) return pending;

  const job = (async (): Promise<FullResPreviewEntry | null> => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const finishLog = (source: FullResPreviewSource, width: number, height: number) => {
      const elapsed = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
      );
      logInfo('preview', `Resolved ${photo.displayFilename} via ${source} (${elapsed}ms)`, {
        photoId: photo.id,
        width,
        height,
      });
    };

    try {
      // 1) Pure JPEG / sample photo — prefer lumi-media:// in Electron, otherwise direct URL
      const isRawFormat =
        photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
      if (!isRawFormat || photo.isSample) {
        const mediaUrl = !photo.isSample ? buildLumiMediaUrl(photo.jpgPath || photo.filePath) : '';
        const directUrl = photo.fullResUrl || mediaUrl || photo.thumbnailUrl;
        if (!directUrl) {
          logWarn('preview', `No direct preview URL available for ${photo.displayFilename}`);
          return null;
        }
        const source: FullResPreviewSource =
          !photo.fullResUrl && mediaUrl ? 'lumi-media' : 'direct-image';
        const entry: FullResPreviewEntry = {
          photoId: photo.id,
          objectUrl: directUrl,
          ownsObjectUrl: false,
          bitmap: null,
          width: 0,
          height: 0,
          source,
        };
        fullResCache.set(key, entry);
        finishLog(source, 0, 0);
        return entry;
      }

      // 2) Resolve paired camera JPEG (Blob or lumi-media:// URL in Electron)
      const pairedDiskPath = photo.jpgPath || '';
      const pairedMediaUrl = buildLumiMediaUrl(pairedDiskPath);
      let pairedJpegBlob: Blob | null = photo.jpgFile || null;
      if (!pairedJpegBlob && photo.jpgHandle && typeof photo.jpgHandle.getFile === 'function') {
        try {
          pairedJpegBlob = await withTimeout(
            photo.jpgHandle.getFile(),
            PREVIEW_RESOLVE_TIMEOUT_MS,
            `jpgHandle.getFile(${photo.displayFilename})`
          );
        } catch {
          pairedJpegBlob = null;
        }
      }

      // 3) Resolve RAW bytes (nefFile -> nefHandle -> Electron fs.readFile)
      let rawBytes: Uint8Array | null = null;
      let rawFile: File | null = photo.nefFile || null;
      if (!rawFile && photo.nefHandle && typeof photo.nefHandle.getFile === 'function') {
        try {
          rawFile = await withTimeout(
            photo.nefHandle.getFile(),
            PREVIEW_RESOLVE_TIMEOUT_MS,
            `nefHandle.getFile(${photo.displayFilename})`
          );
        } catch {
          rawFile = null;
        }
      }

      if (signal?.aborted) return null;
      if (rawFile && rawFile.size > 0) {
        const buffer = await withTimeout(
          rawFile.arrayBuffer(),
          PREVIEW_RESOLVE_TIMEOUT_MS,
          `rawFile.arrayBuffer(${photo.displayFilename})`
        );
        rawBytes = new Uint8Array(buffer);
      } else {
        const rawDiskPath = photo.nefPath || photo.filePath;
        if (rawDiskPath) {
          rawBytes = await readDiskBytesViaElectron(rawDiskPath);
        }
      }

      if (signal?.aborted) return null;
      if (rawBytes && rawBytes.byteLength > 0) {
        const sensorDims = readRawSensorDimensions(rawBytes);
        const extracted = extractLargestJpegFromBuffer(rawBytes);
        const embDims = extracted ? readJpegDimensions(extracted.jpegBytes) : null;

        // Fast path: full-resolution embedded JPEG
        if (
          extracted &&
          embDims &&
          isEmbeddedPreviewFullRes(
            embDims.width,
            embDims.height,
            sensorDims?.width || 0,
            sensorDims?.height || 0
          )
        ) {
          const copy = new Uint8Array(extracted.jpegBytes.byteLength);
          copy.set(extracted.jpegBytes);
          const blob = new Blob([copy], { type: 'image/jpeg' });
          const bitmap = await createBitmapFromBlobSafe(blob);
          const objectUrl = URL.createObjectURL(blob);
          const entry: FullResPreviewEntry = {
            photoId: photo.id,
            objectUrl,
            ownsObjectUrl: true,
            bitmap,
            width: bitmap?.width || embDims.width,
            height: bitmap?.height || embDims.height,
            source: 'embedded-full',
          };
          fullResCache.set(key, entry);
          finishLog('embedded-full', entry.width, entry.height);
          return entry;
        }

        // Next: paired full-res camera JPEG
        if (pairedJpegBlob && pairedJpegBlob.size > 0) {
          const bmp = await createBitmapFromBlobSafe(pairedJpegBlob);
          if (
            bmp &&
            isEmbeddedPreviewFullRes(
              bmp.width,
              bmp.height,
              sensorDims?.width || 0,
              sensorDims?.height || 0
            )
          ) {
            const objectUrl = URL.createObjectURL(pairedJpegBlob);
            const entry: FullResPreviewEntry = {
              photoId: photo.id,
              objectUrl,
              ownsObjectUrl: true,
              bitmap: bmp,
              width: bmp.width,
              height: bmp.height,
              source: 'paired-jpeg',
            };
            fullResCache.set(key, entry);
            finishLog('paired-jpeg', entry.width, entry.height);
            return entry;
          }
          bmp?.close();
        } else if (pairedMediaUrl) {
          const entry: FullResPreviewEntry = {
            photoId: photo.id,
            objectUrl: pairedMediaUrl,
            ownsObjectUrl: false,
            bitmap: null,
            width: 0,
            height: 0,
            source: 'lumi-media',
          };
          fullResCache.set(key, entry);
          finishLog('lumi-media', 0, 0);
          return entry;
        }

        if (signal?.aborted) return null;
        // Fallback: full-resolution LibRaw WASM decode with strict timeout
        try {
          logDebug('raw', `Attempting libraw-wasm full decode for ${photo.displayFilename}`);
          const decoded = await withTimeout(
            decodeFullRawSensorToBlob(rawBytes, 3, 0.98),
            LIBRAW_DECODE_TIMEOUT_MS,
            `libraw-wasm(${photo.displayFilename})`
          );
          const bitmap = await createBitmapFromBlobSafe(decoded.blob);
          const objectUrl = URL.createObjectURL(decoded.blob);
          const entry: FullResPreviewEntry = {
            photoId: photo.id,
            objectUrl,
            ownsObjectUrl: true,
            bitmap,
            width: bitmap?.width || decoded.width,
            height: bitmap?.height || decoded.height,
            source: 'libraw-wasm',
          };
          fullResCache.set(key, entry);
          finishLog('libraw-wasm', entry.width, entry.height);
          return entry;
        } catch (wasmErr) {
          logWarn('raw', `libraw-wasm failed for ${photo.displayFilename}`, wasmErr);
          // Return largest embedded JPEG even if smaller than sensor
          if (extracted) {
            const copy = new Uint8Array(extracted.jpegBytes.byteLength);
            copy.set(extracted.jpegBytes);
            const blob = new Blob([copy], { type: 'image/jpeg' });
            const bitmap = await createBitmapFromBlobSafe(blob);
            const objectUrl = URL.createObjectURL(blob);
            const entry: FullResPreviewEntry = {
              photoId: photo.id,
              objectUrl,
              ownsObjectUrl: true,
              bitmap,
              width: bitmap?.width || embDims?.width || 0,
              height: bitmap?.height || embDims?.height || 0,
              source: 'embedded-full',
            };
            fullResCache.set(key, entry);
            finishLog('embedded-full', entry.width, entry.height);
            return entry;
          }
        }
      }

      // 4) Fallbacks when RAW bytes weren't available
      if (pairedMediaUrl) {
        const entry: FullResPreviewEntry = {
          photoId: photo.id,
          objectUrl: pairedMediaUrl,
          ownsObjectUrl: false,
          bitmap: null,
          width: 0,
          height: 0,
          source: 'lumi-media',
        };
        fullResCache.set(key, entry);
        finishLog('lumi-media', 0, 0);
        return entry;
      }

      const fallbackBlob = pairedJpegBlob || photo.fullBlob;
      if (fallbackBlob && fallbackBlob.size > 0) {
        const bitmap = await createBitmapFromBlobSafe(fallbackBlob);
        const objectUrl = URL.createObjectURL(fallbackBlob);
        const entry: FullResPreviewEntry = {
          photoId: photo.id,
          objectUrl,
          ownsObjectUrl: true,
          bitmap,
          width: bitmap?.width || 0,
          height: bitmap?.height || 0,
          source: pairedJpegBlob ? 'paired-jpeg' : 'embedded-full',
        };
        fullResCache.set(key, entry);
        finishLog(entry.source, entry.width, entry.height);
        return entry;
      }

      logWarn('preview', `No preview source resolved for ${photo.displayFilename}`, {
        photoId: photo.id,
        hasNefFile: Boolean(photo.nefFile),
        hasJpgFile: Boolean(photo.jpgFile),
        filePath: photo.filePath,
      });
      return null;
    } catch (err) {
      logError('preview', `Preview resolution failed for ${photo.displayFilename}`, err);
      return null;
    } finally {
      pendingResolutions.delete(key);
    }
  })();

  pendingResolutions.set(key, job);
  return job;
}
