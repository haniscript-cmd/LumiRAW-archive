import { Category, FileTypeFilter, PhotoAsset, ProjectSource } from '../types/studio';

const PLACEHOLDER_CAMERA_LABELS = new Set([
  '',
  '—',
  '-',
  'jpeg',
  'jpg',
  'unknown',
  'unknown camera',
  'standard camera',
]);

export function isPlaceholderCameraLabel(label: string | undefined | null): boolean {
  if (!label) return true;
  return PLACEHOLDER_CAMERA_LABELS.has(label.trim().toLowerCase());
}

/**
 * Returns the normalized uppercase RAW extension for a photo (e.g. "NEF", "CR2", "CR3", "ARW", "DNG", "RAF"),
 * or null if the photo is a JPEG-only asset.
 */
export function getPhotoRawExtension(photo: Pick<PhotoAsset, 'format' | 'rawExtension' | 'nefFilename' | 'nefPath' | 'displayFilename' | 'filePath'>): string | null {
  if (photo.format === 'JPG') return null;
  if (photo.rawExtension && photo.rawExtension.trim()) {
    return photo.rawExtension.trim().replace(/^\./, '').toUpperCase();
  }
  const candidate = photo.nefFilename || photo.nefPath || photo.displayFilename || photo.filePath || '';
  const m = candidate.match(/\.([a-z0-9]{2,5})$/i);
  if (m) {
    const ext = m[1].toUpperCase();
    if (ext !== 'JPG' && ext !== 'JPEG' && ext !== 'PNG' && ext !== 'WEBP') {
      return ext;
    }
  }
  return photo.format === 'NEF' ? 'NEF' : 'RAW';
}

export interface FileTypeCounts {
  all: number;
  jpeg: number;
  rawTotal: number;
  rawByExt: Array<{ ext: string; count: number }>;
}

export function computeFileTypeCounts(
  photos: Array<Pick<PhotoAsset, 'format' | 'rawExtension' | 'nefFilename' | 'nefPath' | 'displayFilename' | 'filePath' | 'jpgFilename' | 'jpgPath'>>
): FileTypeCounts {
  let jpeg = 0;
  let rawTotal = 0;
  const rawMap = new Map<string, number>();

  for (const p of photos) {
    const isJpeg =
      p.format === 'JPG' ||
      p.format === 'RAW+JPG' ||
      Boolean(p.jpgFilename || p.jpgPath);
    const rawExt = getPhotoRawExtension(p);
    if (isJpeg && p.format === 'JPG') {
      jpeg++;
    } else if (rawExt) {
      rawTotal++;
      rawMap.set(rawExt, (rawMap.get(rawExt) || 0) + 1);
      if (isJpeg && p.format === 'RAW+JPG') {
        jpeg++;
      }
    } else {
      jpeg++;
    }
  }

  const rawByExt = Array.from(rawMap.entries())
    .map(([ext, count]) => ({ ext, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext));

  return {
    all: photos.length,
    jpeg,
    rawTotal,
    rawByExt,
  };
}

export function matchesFileTypeFilter(
  photo: Pick<PhotoAsset, 'format' | 'rawExtension' | 'nefFilename' | 'nefPath' | 'displayFilename' | 'filePath' | 'jpgFilename' | 'jpgPath'>,
  filter: FileTypeFilter
): boolean {
  if (!filter || filter.kind === 'all') return true;
  if (filter.kind === 'jpeg') {
    return (
      photo.format === 'JPG' ||
      photo.format === 'RAW+JPG' ||
      Boolean(photo.jpgFilename || photo.jpgPath)
    );
  }
  const rawExt = getPhotoRawExtension(photo);
  if (!rawExt) return false;
  if (!filter.ext) return true;
  return rawExt === filter.ext.trim().replace(/^\./, '').toUpperCase();
}

/**
 * Formats the live bottom status bar EXIF readout:
 * `Filename · Camera · Focal Length · Aperture · Shutter · ISO · Dimensions`
 * Skips empty/placeholder values cleanly.
 */
export function formatHoverExifReadout(photo: PhotoAsset | null | undefined): string {
  if (!photo) return '';
  const parts: string[] = [];
  if (photo.displayFilename) parts.push(photo.displayFilename);

  const cam = (photo.exif?.camera || '').trim();
  if (cam && !isPlaceholderCameraLabel(cam)) {
    parts.push(cam);
  }

  const fl = (photo.exif?.focalLength || '').trim();
  if (fl && fl !== '—' && fl !== '-') parts.push(fl);

  const ap = (photo.exif?.aperture || '').trim();
  if (ap && ap !== '—' && ap !== '-') parts.push(ap);

  const sh = (photo.exif?.shutterSpeed || '').trim();
  if (sh && sh !== '—' && sh !== '-') parts.push(sh);

  if (photo.exif?.iso && photo.exif.iso > 0) {
    parts.push(`ISO ${photo.exif.iso}`);
  }

  const dims =
    (photo.exif?.dimensions || '').trim() ||
    (photo.width && photo.height ? `${photo.width} × ${photo.height}` : '');
  if (dims && dims !== '—' && dims !== '-') {
    parts.push(dims);
  }

  return parts.join(' · ');
}

/**
 * Computes deduplicated tag names from detected project folders, skipping any folder names
 * that already exist as categories (case-insensitive) or generic/file-batch sources.
 */
export function computeMissingFolderTagNames(
  sources: ProjectSource[],
  existingCategories: Category[]
): string[] {
  const existingNames = new Set(
    existingCategories.map((c) => c.name.trim().toLowerCase()).filter(Boolean)
  );
  const seen = new Set<string>();
  const missing: string[] = [];

  for (const src of sources) {
    if (src.kind !== 'folder') continue;
    const raw = (src.name || '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (existingNames.has(key) || seen.has(key)) continue;
    seen.add(key);
    missing.push(raw);
  }
  return missing;
}

export function normalizeRelativeSubfolderKey(relPath: string): string {
  return (relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
}

/**
 * Filters discovered subfolder relative paths to only those not already linked as project sources
 * and not previously rejected by the user.
 */
export function computeUnseenSubfolders(
  discoveredRelPaths: string[],
  existingSources: ProjectSource[],
  rejectedRelPaths: string[] = []
): string[] {
  const existingKeys = new Set<string>();
  for (const s of existingSources) {
    if (s.relativePath) {
      existingKeys.add(normalizeRelativeSubfolderKey(s.relativePath));
    }
    if (s.diskPath) {
      existingKeys.add(normalizeRelativeSubfolderKey(s.diskPath));
    }
  }
  const rejectedKeys = new Set(rejectedRelPaths.map(normalizeRelativeSubfolderKey).filter(Boolean));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rel of discoveredRelPaths) {
    const key = normalizeRelativeSubfolderKey(rel);
    if (!key || existingKeys.has(key) || rejectedKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(rel.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
  }
  return out;
}

/**
 * Joins a target directory path and filename preserving Windows backslash or POSIX slash style.
 */
export function joinTargetFilePath(targetDir: string, filename: string): string {
  const cleanDir = (targetDir || '').trim().replace(/[\\/]+$/, '');
  const cleanName = (filename || '').trim().replace(/^[\\/]+/, '');
  if (!cleanDir) return cleanName;
  if (!cleanName) return cleanDir;
  const sep = cleanDir.includes('\\') && !cleanDir.includes('/') ? '\\' : '/';
  return `${cleanDir}${sep}${cleanName}`;
}

/**
 * Extracts width and height from a JPEG header's SOF0/SOF1/SOF2 marker bytes if present.
 */
export function readJpegDimensionsFromBytes(
  bytes: Uint8Array
): { width: number; height: number } | null {
  const len = bytes.length;
  if (len < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 9 < len) {
    if (bytes[pos] !== 0xff) break;
    while (pos < len && bytes[pos] === 0xff) pos++;
    if (pos >= len) break;
    const marker = bytes[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (pos + 1 >= len) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > len) break;
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2
    ) {
      if (pos + 7 <= len) {
        const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
      return null;
    }
    pos += segLen;
  }
  return null;
}

/**
 * Updates a PhotoAsset's path/source metadata after a direct Move or Copy onto a project folder.
 */
export function updatePhotoPathsAfterTransfer(
  photo: PhotoAsset,
  targetSource: ProjectSource,
  newPaths: { filePath?: string; nefPath?: string; jpgPath?: string }
): PhotoAsset {
  return {
    ...photo,
    sourceId: targetSource.id,
    sourceLabel: targetSource.name,
    ...(newPaths.filePath ? { filePath: newPaths.filePath } : {}),
    ...(newPaths.nefPath ? { nefPath: newPaths.nefPath } : {}),
    ...(newPaths.jpgPath ? { jpgPath: newPaths.jpgPath } : {}),
  };
}
