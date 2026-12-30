import { PhotoAsset } from '../types/studio';

/**
 * Schema version 3 bakes outer TIFF IFD0 EXIF orientation (0x0112) directly into
 * upright JPEG pixels (orientation = 1) and downscales Grid/Filmstrip thumbnails
 * to <=420px long edge so legacy sideways Nikon .NEF thumbnails auto-invalidate
 * and re-extract cleanly on startup / project restore.
 */
export const CURRENT_ORIENTATION_SCHEMA_VERSION = 3;

/**
 * Returns true if a restored photo or project record predates schema v3
 * or lacks verified `exifOrientation` metadata.
 */
export function orientationNeedsMigration(
  photo: Pick<PhotoAsset, 'orientationSchemaVersion' | 'exifOrientation' | 'isSample'>,
  projectSchemaVersion?: number
): boolean {
  if (photo.isSample) return false;
  const effectiveVersion =
    typeof photo.orientationSchemaVersion === 'number'
      ? photo.orientationSchemaVersion
      : typeof projectSchemaVersion === 'number'
      ? projectSchemaVersion
      : 1;
  if (effectiveVersion < CURRENT_ORIENTATION_SCHEMA_VERSION) {
    return true;
  }
  return !(typeof photo.exifOrientation === 'number' && photo.exifOrientation >= 1 && photo.exifOrientation <= 8);
}

/**
 * Maps TIFF/EXIF Orientation tag (1..8) to clockwise rotation degrees.
 */
export function exifTagToDegrees(orientationTag?: number): number {
  switch (orientationTag) {
    case 3:
    case 4:
      return 180;
    case 6:
    case 5:
      return 90;
    case 8:
    case 7:
      return 270;
    default:
      return 0;
  }
}

/**
 * Computes safe display rotation avoiding double-rotation when Chromium already
 * honors EXIF orientation via `image-orientation: from-image`.
 */
export function resolveSafePhotoRotation(params: {
  existingRotation?: number;
  hasSavedUserRotation: boolean;
  exifOrientationDegrees: number;
  imageHasExifOrientation: boolean;
}): number {
  const {
    existingRotation = 0,
    hasSavedUserRotation,
    exifOrientationDegrees,
    imageHasExifOrientation,
  } = params;
  const normalizedExisting = ((existingRotation % 360) + 360) % 360;
  if (imageHasExifOrientation) {
    // Browser applies EXIF orientation automatically via image-orientation: from-image.
    // Keep only explicit user rotation (avoid double-applying EXIF rotation).
    return hasSavedUserRotation ? normalizedExisting : 0;
  }
  if (hasSavedUserRotation) return normalizedExisting;
  return ((exifOrientationDegrees % 360) + 360) % 360;
}

/**
 * Flags legacy photo records restored from older sessions / .lumiraw files so
 * auto-heal invalidates stale cached thumbnails and re-reads EXIF orientation on the fly.
 */
export function markLegacyOrientationPhotos(
  photos: PhotoAsset[],
  projectSchemaVersion?: number
): { photos: PhotoAsset[]; migratedCount: number } {
  let migratedCount = 0;
  const next = photos.map((photo) => {
    if (!orientationNeedsMigration(photo, projectSchemaVersion)) {
      return photo;
    }
    migratedCount++;
    return {
      ...photo,
      needsOrientationRefresh: true,
    };
  });
  return { photos: migratedCount > 0 ? next : photos, migratedCount };
}

const RASTER_EXT_RE = /\.(jpe?g|png|webp|heic|heif|tiff?|bmp|gif)$/i;

/**
 * Extracts the basename (filename with extension) from a Windows or POSIX disk path.
 */
function diskBasename(filePath?: string): string {
  if (!filePath || typeof filePath !== 'string') return '';
  const norm = filePath.trim().replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

/**
 * Repairs catalog records whose `format` is RAW/NEF/RAW+JPG and which carry a real
 * RAW file reference (`nefPath` or `nefFilename`), yet whose `displayFilename` was
 * wrongly overwritten to `.jpg`/`.jpeg` by an earlier cross-folder resync bug.
 */
export function repairCorruptedRawFilenames(
  photos: PhotoAsset[]
): { photos: PhotoAsset[]; repairedCount: number } {
  let repairedCount = 0;
  const next = photos.map((photo) => {
    const fmt = (photo.format || '').toUpperCase();
    const isRawAsset = fmt === 'RAW' || fmt === 'NEF' || fmt === 'RAW+JPG';
    if (!isRawAsset) return photo;

    const rawCandidate = (photo.nefFilename || diskBasename(photo.nefPath)).trim();
    if (!rawCandidate || RASTER_EXT_RE.test(rawCandidate)) return photo;

    if (!RASTER_EXT_RE.test(photo.displayFilename || '')) {
      return photo;
    }

    const dotIdx = rawCandidate.lastIndexOf('.');
    const ext = dotIdx > 0 ? rawCandidate.slice(dotIdx + 1).toUpperCase() : photo.rawExtension;
    repairedCount++;
    return {
      ...photo,
      displayFilename: rawCandidate,
      nefFilename: photo.nefFilename || rawCandidate,
      ...(ext && !photo.rawExtension ? { rawExtension: ext } : {}),
    };
  });
  return { photos: repairedCount > 0 ? next : photos, repairedCount };
}

