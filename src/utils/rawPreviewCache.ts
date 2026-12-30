import { PhotoAsset } from '../types/studio';
import {
  extractLargestJpegFromBuffer,
  readJpegDimensions,
  readRawSensorDimensions,
} from './nefExtractor';
import { decodeFullRawSensorToBlob } from './rawConverter';
import { buildLumiMediaUrl, getLumiNative } from './nativeBridge';
import { logDebug, logError, logInfo, logWarn } from './debugLogger';
import { bakeUprightImageBlob, PREVIEW_JPEG_QUALITY } from './imageBaking';

export type FullResPreviewSource =
  | 'embedded-full'
  | 'embedded-largest'
  | 'original-file'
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
  decodeMs?: number;
}

const PREVIEW_RESOLVE_TIMEOUT_MS = 12000;
const LIBRAW_DECODE_TIMEOUT_MS = 15000;

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException(`Aborted before ${label}`, 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException(`Aborted during ${label}`, 'AbortError'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timeout after ${ms}ms during ${label}`));
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(signal.aborted ? null : val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) resolve(null);
        else reject(err);
      }
    );
  });
}

/**
 * Off-thread image decode helper so Loupe never swaps in an undecoded URL or flashes black.
 */
export async function decodeImageOffThread(
  url: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!url || signal?.aborted) return false;
  if (typeof Image === 'undefined') return true;
  const img = new Image();
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  if (signal?.aborted) return false;
  try {
    if (typeof img.decode === 'function') {
      await raceWithAbort(img.decode(), signal);
    } else {
      await raceWithAbort(
        new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Image load failed'));
        }),
        signal
      );
    }
    return !signal?.aborted;
  } catch {
    return false;
  } finally {
    // Release detached decoded image backing buffer immediately
    img.onload = null;
    img.onerror = null;
    img.src = '';
  }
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

// Strict LRU cap of 5 entries (active photo + immediate neighbors) so Electron renderer/GPU RAM stays lean.
// Evicted Blob URLs and ImageBitmaps are released immediately.
export const FULL_RES_CACHE_LIMIT = 5;
const DEFAULT_CACHE_LIMIT = FULL_RES_CACHE_LIMIT;

export interface CrispImageSizingResult {
  width?: number;
  height?: number;
  maxWidth?: 'none';
  maxHeight?: 'none';
  cssScale: number;
  usesExplicitSize: boolean;
}

/**
 * Pure sizing math that prevents Chromium blurry GPU-texture upscaling when zooming above 1x.
 * Instead of scaling a small fit-sized raster layer with CSS `scale(zoom)`, computes exact
 * layout dimensions (`fitW * zoom` x `fitH * zoom`) with `cssScale = 1` so Chromium always
 * samples directly from the full native-resolution image bitmap.
 */
export function computeCrispImageSizing(params: {
  zoom: number;
  fitMode: 'fit' | 'fill' | 'actual';
  natW: number;
  natH: number;
  viewW: number;
  viewH: number;
  isRot90: boolean;
  dpr: number;
}): CrispImageSizingResult {
  const { zoom, fitMode, natW, natH, viewW, viewH, isRot90 } = params;
  const dpr = params.dpr > 0 ? params.dpr : 1;

  if (fitMode === 'actual' && natW > 0 && natH > 0) {
    return {
      width: Math.max(1, Math.round((natW * zoom) / dpr)),
      height: Math.max(1, Math.round((natH * zoom) / dpr)),
      maxWidth: 'none',
      maxHeight: 'none',
      cssScale: 1,
      usesExplicitSize: true,
    };
  }

  if (fitMode === 'fill' && viewW > 0 && viewH > 0) {
    if (natW > 0 && natH > 0) {
      const dispNatW = isRot90 ? natH : natW;
      const dispNatH = isRot90 ? natW : natH;
      const coverScale = Math.max(viewW / dispNatW, viewH / dispNatH);
      return {
        width: Math.max(1, Math.ceil(natW * coverScale * zoom)),
        height: Math.max(1, Math.ceil(natH * coverScale * zoom)),
        maxWidth: 'none',
        maxHeight: 'none',
        cssScale: 1,
        usesExplicitSize: true,
      };
    }
    return {
      width: Math.max(1, Math.ceil((isRot90 ? viewH : viewW) * zoom)),
      height: Math.max(1, Math.ceil((isRot90 ? viewW : viewH) * zoom)),
      maxWidth: 'none',
      maxHeight: 'none',
      cssScale: 1,
      usesExplicitSize: true,
    };
  }

  // Fit mode zoomed above 1x: size explicitly so Chromium never upscales a cached 1x texture
  if (fitMode === 'fit' && zoom > 1.005 && natW > 0 && natH > 0 && viewW > 0 && viewH > 0) {
    const dispNatW = isRot90 ? natH : natW;
    const dispNatH = isRot90 ? natW : natH;
    const fitScale = Math.min(viewW / dispNatW, viewH / dispNatH);
    if (Number.isFinite(fitScale) && fitScale > 0) {
      return {
        width: Math.max(1, Math.round(natW * fitScale * zoom)),
        height: Math.max(1, Math.round(natH * fitScale * zoom)),
        maxWidth: 'none',
        maxHeight: 'none',
        cssScale: 1,
        usesExplicitSize: true,
      };
    }
  }

  return {
    cssScale: zoom * (fitMode === 'fit' && isRot90 ? 0.72 : 1),
    usesExplicitSize: false,
  };
}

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
const trueRawCache = new BoundedFullResCache<FullResPreviewEntry>(
  DEFAULT_CACHE_LIMIT,
  disposeEntry
);
const pendingResolutions = new Map<string, Promise<FullResPreviewEntry | null>>();
const pendingByPhotoId = new Map<string, Promise<FullResPreviewEntry | null>>();
const pendingTrueRawResolutions = new Map<string, Promise<FullResPreviewEntry | null>>();

function cacheKeyForPhoto(photo: PhotoAsset): string {
  return `${photo.id}|${photo.fileSize}|${photo.lastModified}|${photo.filePath || ''}|${photo.fullResUrl || ''}`;
}

export function getCachedTrueFullResPreview(photo: PhotoAsset): FullResPreviewEntry | null {
  return fullResCache.get(cacheKeyForPhoto(photo));
}

export function getCachedTrueRawPreview(photo: PhotoAsset): FullResPreviewEntry | null {
  return trueRawCache.get(cacheKeyForPhoto(photo));
}

export function getTrueFullResCacheSize(): number {
  return fullResCache.size;
}

export function getTrueRawCacheSize(): number {
  return trueRawCache.size;
}

export function clearTrueRawCache(): void {
  trueRawCache.clear();
  pendingTrueRawResolutions.clear();
}

export function clearTrueFullResPreviewCache(): void {
  fullResCache.clear();
  pendingResolutions.clear();
  pendingByPhotoId.clear();
  clearTrueRawCache();
}

async function createBitmapFromBlobSafe(blob: Blob): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

async function readDiskBytesViaElectron(
  diskPath: string | undefined,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  if (!diskPath || signal?.aborted) return null;
  const native = getLumiNative();
  if (!native) return null;
  try {
    const ab = await withTimeout(
      native.fs.readFile(diskPath),
      PREVIEW_RESOLVE_TIMEOUT_MS,
      `fs.readFile(${diskPath})`,
      signal
    );
    if (signal?.aborted) return null;
    return new Uint8Array(ab);
  } catch (err) {
    if (!signal?.aborted) {
      logWarn('raw', `Electron fs.readFile failed for ${diskPath}`, err);
    }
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

  const pending = pendingResolutions.get(key) || pendingByPhotoId.get(photo.id);
  if (pending) return raceWithAbort(pending, signal);

  let job!: Promise<FullResPreviewEntry | null>;
  job = (async (): Promise<FullResPreviewEntry | null> => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const finishLog = (source: FullResPreviewSource, width: number, height: number, bytes?: number) => {
      const elapsed = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
      );
      const dimsLabel = width > 0 && height > 0 ? `${width}x${height}` : 'native';
      const kbLabel = bytes && bytes > 0 ? `, ${Math.round(bytes / 1024)} KB` : '';
      logInfo('preview', `Full-res ${photo.displayFilename} [${dimsLabel}${kbLabel}] via ${source} (${elapsed}ms)`, {
        photoId: photo.id,
        width,
        height,
        source,
      });
    };

    try {
      // 1) Pure JPEG / PNG / WebP / sample photo — serve original untouched file directly via lumi-media://
      const isRawFormat =
        photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
      if (!isRawFormat || photo.isSample) {
        const mediaUrl = !photo.isSample ? buildLumiMediaUrl(photo.jpgPath || photo.filePath) : '';
        const directUrl = mediaUrl || photo.fullResUrl || photo.thumbnailUrl;
        if (!directUrl) {
          logWarn('preview', `No direct preview URL available for ${photo.displayFilename}`);
          return null;
        }
        const source: FullResPreviewSource = mediaUrl ? 'original-file' : 'direct-image';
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
      const rawDiskPath = photo.nefPath || photo.filePath || '';

      // 2b) Electron Fast Path: call raw:getFullResPreview IPC directly so we extract ONLY
      //     the single largest displayable embedded JPEG in main process (never transferring
      //     40-60 MB RAW files across IPC into Renderer RAM!).
      const native = getLumiNative();
      if (native?.raw?.getFullResPreview && rawDiskPath) {
        try {
          const ipcRes = await withTimeout(
            native.raw.getFullResPreview(rawDiskPath),
            PREVIEW_RESOLVE_TIMEOUT_MS,
            `raw:getFullResPreview(${photo.displayFilename})`,
            signal
          );
          if (signal?.aborted) return null;
          if (ipcRes && ipcRes.ok && ipcRes.jpegBytes && ipcRes.jpegBytes.byteLength > 0) {
            const bytes =
              ipcRes.jpegBytes instanceof Uint8Array
                ? ipcRes.jpegBytes
                : new Uint8Array(ipcRes.jpegBytes);
            const embDims =
              ipcRes.width && ipcRes.height && ipcRes.width > 0 && ipcRes.height > 0
                ? { width: ipcRes.width, height: ipcRes.height }
                : readJpegDimensions(bytes);
            const embLong = embDims ? Math.max(embDims.width, embDims.height) : 0;

            // If this is a RAW+JPG pair and the embedded preview is clearly smaller than a
            // full-res paired camera JPEG, serve the untouched original paired JPEG directly.
            if (pairedMediaUrl && embLong > 0 && embLong < 2800) {
              const entry: FullResPreviewEntry = {
                photoId: photo.id,
                objectUrl: pairedMediaUrl,
                ownsObjectUrl: false,
                bitmap: null,
                width: 0,
                height: 0,
                source: 'original-file',
              };
              fullResCache.set(key, entry);
              finishLog('original-file', 0, 0);
              return entry;
            }

            let previewBlob: Blob;
            let finalW = embDims?.width || 0;
            let finalH = embDims?.height || 0;
            const rawDeg = (((ipcRes.orientationDegrees || 0) % 360) + 360) % 360;
            const needsUprightBake = rawDeg !== 0 && !ipcRes.embeddedHasExifOrientation;
            if (needsUprightBake) {
              const baked = await bakeUprightImageBlob(bytes, {
                orientationDegrees: rawDeg,
                embeddedHasExifOrientation: Boolean(ipcRes.embeddedHasExifOrientation),
                maxLongEdge: 0,
                quality: PREVIEW_JPEG_QUALITY,
              });
              if (signal?.aborted) return null;
              previewBlob = baked.blob;
              if (baked.width > 0 && baked.height > 0) {
                finalW = baked.width;
                finalH = baked.height;
              }
            } else {
              const copy = new Uint8Array(bytes.byteLength);
              copy.set(bytes);
              previewBlob = new Blob([copy], { type: ipcRes.mimeType || 'image/jpeg' });
            }
            const objectUrl = URL.createObjectURL(previewBlob);
            const entry: FullResPreviewEntry = {
              photoId: photo.id,
              objectUrl,
              ownsObjectUrl: true,
              bitmap: null,
              width: finalW,
              height: finalH,
              source:
                ipcRes.source === 'original-file' ? 'original-file' : 'embedded-largest',
              decodeMs: Math.round(
                (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
              ),
            };
            fullResCache.set(key, entry);
            finishLog(entry.source, entry.width, entry.height, previewBlob.size);
            return entry;
          }
        } catch (ipcErr) {
          logWarn('raw', `raw:getFullResPreview failed for ${photo.displayFilename}`, ipcErr);
        }
      }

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

      // 3) Resolve RAW bytes (nefFile -> nefHandle -> Electron fs.readFile fallback)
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
          `rawFile.arrayBuffer(${photo.displayFilename})`,
          signal
        );
        rawBytes = new Uint8Array(buffer);
      } else {
        const rawDiskPath = photo.nefPath || photo.filePath;
        if (rawDiskPath) {
          rawBytes = await readDiskBytesViaElectron(rawDiskPath, signal);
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
          if (signal?.aborted) {
            bitmap?.close();
            return null;
          }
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
            decodeFullRawSensorToBlob(rawBytes, 3, 0.98, signal),
            LIBRAW_DECODE_TIMEOUT_MS,
            `libraw-wasm(${photo.displayFilename})`,
            signal
          );
          if (signal?.aborted) return null;
          const bitmap = await createBitmapFromBlobSafe(decoded.blob);
          if (signal?.aborted) {
            bitmap?.close();
            return null;
          }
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
          if (signal?.aborted) return null;
          logWarn('raw', `libraw-wasm failed for ${photo.displayFilename}`, wasmErr);
          // Return largest embedded JPEG even if smaller than sensor
          if (extracted) {
            const copy = new Uint8Array(extracted.jpegBytes.byteLength);
            copy.set(extracted.jpegBytes);
            const blob = new Blob([copy], { type: 'image/jpeg' });
            const bitmap = await createBitmapFromBlobSafe(blob);
            if (signal?.aborted) {
              bitmap?.close();
              return null;
            }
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

      if (signal?.aborted) return null;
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
        if (signal?.aborted) {
          bitmap?.close();
          return null;
        }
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
      if (pendingByPhotoId.get(photo.id) === job) {
        pendingByPhotoId.delete(photo.id);
      }
    }
  })();

  pendingResolutions.set(key, job);
  pendingByPhotoId.set(photo.id, job);
  return job;
}

/**
 * On-demand true RAW sensor demosaic via LibRaw WASM for deep zoom (`scale > 1.0`)
 * or Developer Force True RAW testing. Stored in a dedicated bounded LRU (cap = 4)
 * that immediately revokes evicted Blob URLs to keep RAM tightly bounded.
 */
export async function resolveTrueRawDemosaicPreview(
  photo: PhotoAsset,
  signal?: AbortSignal
): Promise<FullResPreviewEntry | null> {
  if (signal?.aborted) return null;
  const isRawFormat =
    photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
  if (!isRawFormat || photo.isSample) return null;

  const key = cacheKeyForPhoto(photo);
  const hit = trueRawCache.get(key);
  if (hit) return hit;

  const pending = pendingTrueRawResolutions.get(key);
  if (pending) return raceWithAbort(pending, signal);

  const job = (async (): Promise<FullResPreviewEntry | null> => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      let rawBytes: Uint8Array | null = null;
      const rawDiskPath = photo.nefPath || photo.filePath || '';
      const native = getLumiNative();

      // 1) Try Electron validated RAW read IPC (logs in main process & checks size cap)
      if (native?.raw?.readRawForDecode && rawDiskPath) {
        try {
          const res = await withTimeout(
            native.raw.readRawForDecode(rawDiskPath),
            PREVIEW_RESOLVE_TIMEOUT_MS,
            `raw:readRawForDecode(${photo.displayFilename})`,
            signal
          );
          if (signal?.aborted) return null;
          if (res?.ok && res.rawBytes && res.rawBytes.byteLength > 0) {
            rawBytes =
              res.rawBytes instanceof Uint8Array
                ? res.rawBytes
                : new Uint8Array(res.rawBytes);
          }
        } catch (err) {
          if (!signal?.aborted) {
            logWarn('raw', `raw:readRawForDecode failed for ${photo.displayFilename}`, err);
          }
        }
      }

      // 2) Fallback to File / FileSystemHandle / fs.readFile
      if (!rawBytes && photo.nefFile && photo.nefFile.size > 0) {
        const ab = await withTimeout(
          photo.nefFile.arrayBuffer(),
          PREVIEW_RESOLVE_TIMEOUT_MS,
          `nefFile.arrayBuffer(${photo.displayFilename})`,
          signal
        );
        rawBytes = new Uint8Array(ab);
      } else if (!rawBytes && photo.nefHandle && typeof photo.nefHandle.getFile === 'function') {
        const f = await withTimeout<File>(
          photo.nefHandle.getFile(),
          PREVIEW_RESOLVE_TIMEOUT_MS,
          `nefHandle.getFile(${photo.displayFilename})`,
          signal
        );
        const ab = await withTimeout<ArrayBuffer>(
          f.arrayBuffer(),
          PREVIEW_RESOLVE_TIMEOUT_MS,
          `nefHandle.arrayBuffer(${photo.displayFilename})`,
          signal
        );
        rawBytes = new Uint8Array(ab);
      } else if (!rawBytes && rawDiskPath) {
        rawBytes = await readDiskBytesViaElectron(rawDiskPath, signal);
      }

      if (signal?.aborted || !rawBytes || rawBytes.byteLength === 0) {
        return null;
      }

      logInfo('raw', `Starting true RAW demosaic for ${photo.displayFilename}`);
      const decoded = await withTimeout(
        decodeFullRawSensorToBlob(rawBytes, 3, 0.96, signal),
        LIBRAW_DECODE_TIMEOUT_MS + 10000,
        `true-raw-demosaic(${photo.displayFilename})`,
        signal
      );
      if (signal?.aborted) {
        return null;
      }

      const objectUrl = URL.createObjectURL(decoded.blob);
      const decodeMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
      );
      const entry: FullResPreviewEntry = {
        photoId: photo.id,
        objectUrl,
        ownsObjectUrl: true,
        bitmap: null,
        width: decoded.width,
        height: decoded.height,
        source: 'libraw-wasm',
        decodeMs,
      };
      trueRawCache.set(key, entry);
      logInfo(
        'preview',
        `True RAW 1:1 ready for ${photo.displayFilename} [${decoded.width}x${decoded.height}] in ${decodeMs}ms`,
        { photoId: photo.id, width: decoded.width, height: decoded.height, decodeMs }
      );
      return entry;
    } catch (err) {
      logWarn('raw', `True RAW demosaic failed for ${photo.displayFilename}`, err);
      return null;
    } finally {
      pendingTrueRawResolutions.delete(key);
    }
  })();

  pendingTrueRawResolutions.set(key, job);
  return job;
}
