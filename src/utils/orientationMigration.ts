import { PhotoAsset } from '../types/studio';

/**
 * Schema version 2 standardizes EXIF orientation handling across Grid, Loupe,
 * Filmstrip, and Compare using `image-orientation: from-image` and verified
 * `exifOrientation` metadata so legacy projects never display sideways portraits
 * or double-rotate photos.
 */
export const CURRENT_ORIENTATION_SCHEMA_VERSION = 2;

/**
 * Returns true if a restored photo or project record predates schema v2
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
