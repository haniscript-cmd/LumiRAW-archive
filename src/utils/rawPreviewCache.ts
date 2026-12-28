import { PhotoAsset } from '../types/studio';
import {
  extractLargestJpegFromBuffer,
  readJpegDimensions,
  readRawSensorDimensions,
} from './nefExtractor';
import { decodeFullRawSensorToBlob } from './rawConverter';

export type FullResPreviewSource = 'embedded-full' | 'paired-jpeg' | 'libraw-wasm' | 'direct-image';

export interface FullResPreviewEntry {
  photoId: string;
  objectUrl: string;
  ownsObjectUrl: boolean;
  bitmap: ImageBitmap | null;
  width: number;
  height: number;
  source: FullResPreviewSource;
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

const DEFAULT_CACHE_LIMIT = 6;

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
}

const fullResCache = new BoundedFullResCache<FullResPreviewEntry>(
  DEFAULT_CACHE_LIMIT,
  disposeEntry
);
const pendingResolutions = new Map<string, Promise<FullResPreviewEntry | null>>();

function cacheKeyForPhoto(photo: PhotoAsset): string {
  return `${photo.id}|${photo.fileSize}|${photo.lastModified}|${photo.fullResUrl || ''}`;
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

/**
 * Resolves a true 100% native-resolution preview for Loupe, Fullscreen, Compare, and Hold Z.
 * - For RAW files: extracts the largest full-sensor embedded JPEG with zero downscaling caps;
 *   if smaller than sensor dimensions (or missing), falls back to full-res `libraw-wasm` decoding.
 * - Uses a bounded LRU cache (6 decoded bitmaps) that immediately closes/revokes evicted entries.
 */
export async function resolveTrueFullResPreview(
  photo: PhotoAsset
): Promise<FullResPreviewEntry | null> {
  const key = cacheKeyForPhoto(photo);
  const hit = fullResCache.get(key);
  if (hit) return hit;

  const pending = pendingResolutions.get(key);
  if (pending) return pending;

  const job = (async (): Promise<FullResPreviewEntry | null> => {
    try {
      // 1) Pure JPEG / sample photo — return existing full image with zero downscaling
      const isRawFormat =
        photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
      if (!isRawFormat || photo.isSample) {
        const directUrl = photo.fullResUrl || photo.thumbnailUrl;
        if (!directUrl) return null;
        const entry: FullResPreviewEntry = {
          photoId: photo.id,
          objectUrl: directUrl,
          ownsObjectUrl: false,
          bitmap: null,
          width: 0,
          height: 0,
          source: 'direct-image',
        };
        fullResCache.set(key, entry);
        return entry;
      }

      // 2) Resolve paired camera JPEG file if RAW+JPG
      let pairedJpegBlob: Blob | null = photo.jpgFile || null;
      if (!pairedJpegBlob && photo.jpgHandle && typeof photo.jpgHandle.getFile === 'function') {
        try {
          pairedJpegBlob = await photo.jpgHandle.getFile();
        } catch {
          pairedJpegBlob = null;
        }
      }

      // 3) Resolve RAW source file (nefFile or nefHandle)
      let rawFile: File | null = photo.nefFile || null;
      if (!rawFile && photo.nefHandle && typeof photo.nefHandle.getFile === 'function') {
        try {
          rawFile = await photo.nefHandle.getFile();
        } catch {
          rawFile = null;
        }
      }

      // If we have a RAW file, inspect its sensor dimensions & largest embedded JPEG
      if (rawFile && rawFile.size > 0) {
        const buffer = await rawFile.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const sensorDims = readRawSensorDimensions(bytes);
        const extracted = extractLargestJpegFromBuffer(bytes);
        const embDims = extracted ? readJpegDimensions(extracted.jpegBytes) : null;

        // If the embedded JPEG is genuinely full sensor resolution, decode zero-compression directly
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
          return entry;
        }

        // If RAW+JPG has a full-resolution paired camera JPEG, check if it beats the embedded preview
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
            return entry;
          }
          bmp?.close();
        }

        // Seamless fallback: full-resolution LibRaw WASM sensor decode (zero downscaling!)
        try {
          const decoded = await decodeFullRawSensorToBlob(bytes, 3, 0.98);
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
          return entry;
        } catch {
          // If LibRaw WASM cannot decode this exotic variant, still return the largest embedded JPEG if found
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
            return entry;
          }
        }
      }

      // 4) Fallback when RAW file handle isn't attached (e.g. hydrated from IndexedDB):
      // decode paired JPEG or existing fullBlob directly without downscaling caps.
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
        return entry;
      }

      return null;
    } catch {
      return null;
    } finally {
      pendingResolutions.delete(key);
    }
  })();

  pendingResolutions.set(key, job);
  return job;
}
