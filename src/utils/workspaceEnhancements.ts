import {
  Category,
  GlobalSearchFilter,
  GridSortBy,
  GridSortDir,
  PhotoAsset,
  StudioProject,
} from '../types/studio';
import {
  normalizeCameraModel,
  parseApertureFStop,
  parseFocalLengthMm,
  parseIsoValue,
  parseShutterSeconds,
} from './exifAndRating';
import { matchesPhotoSmartSearch, parseSmartSearchQuery } from './smartSearch';

export const MIN_GRID_COLUMNS = 1;
export const MAX_GRID_COLUMNS = 10;

export const MIN_JUSTIFIED_ASPECT = 9 / 16; // 0.5625 — full 9:16 fits without crop
export const MAX_JUSTIFIED_ASPECT = 16 / 9; // 1.7778 — full 16:9 fits without crop

export function clampGridColumns(cols: number): number {
  return Math.max(MIN_GRID_COLUMNS, Math.min(MAX_GRID_COLUMNS, Math.round(cols)));
}

/**
 * Maps the 1..10 column scale smoothly to a Lightroom justified target row height.
 * Fewer columns => taller hero rows; more columns => tighter contact rows.
 */
export function getJustifiedTargetRowHeight(cols: number): number {
  const c = clampGridColumns(cols);
  // 1 col -> 440px, 2 -> 330px, 3 -> 260px, ..., 10 -> 88px
  const map: Record<number, number> = {
    1: 440,
    2: 330,
    3: 260,
    4: 215,
    5: 180,
    6: 152,
    7: 132,
    8: 114,
    9: 100,
    10: 88,
  };
  return map[c] ?? 215;
}

/**
 * Maps the 1..10 column scale smoothly to Windows Explorer-style List row height.
 */
export function getListRowHeight(cols: number): number {
  const c = clampGridColumns(cols);
  const map: Record<number, number> = {
    1: 124,
    2: 108,
    3: 94,
    4: 82,
    5: 72,
    6: 64,
    7: 56,
    8: 50,
    9: 44,
    10: 38,
  };
  return map[c] ?? 64;
}

/**
 * Parses pixel dimensions from EXIF (e.g. "6000 × 4000" or "4000x6000"),
 * swaps width/height when rotated 90°/270°, and clamps extreme ratios to [9:16, 16:9].
 */
export function parseClampedAspectRatio(
  dimensions: string | undefined,
  rotation = 0,
  fallback = 1.5
): number {
  let ratio = fallback;
  if (dimensions) {
    const m = dimensions.match(/(\d+)\s*[x×X]\s*(\d+)/);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      if (w > 0 && h > 0) {
        ratio = w / h;
      }
    }
  }
  const normalizedRot = ((rotation % 360) + 360) % 360;
  if (normalizedRot === 90 || normalizedRot === 270) {
    ratio = 1 / ratio;
  }
  return Math.max(MIN_JUSTIFIED_ASPECT, Math.min(MAX_JUSTIFIED_ASPECT, ratio));
}

/**
 * Resolves the effective aspect ratio for a photo using:
 * 1) explicit photo.aspectRatio
 * 2) natural photo.width / photo.height
 * 3) parsed exif.dimensions
 * 4) 1.5 fallback
 * Swaps width/height when rotated 90° or 270°.
 */
export function resolvePhotoAspectRatio(
  photo: Pick<PhotoAsset, 'width' | 'height' | 'aspectRatio' | 'exif' | 'rotation'>
): number {
  let ratio: number | null = null;
  if (
    typeof photo.aspectRatio === 'number' &&
    Number.isFinite(photo.aspectRatio) &&
    photo.aspectRatio > 0.05 &&
    photo.aspectRatio < 20
  ) {
    ratio = photo.aspectRatio;
  } else if (
    typeof photo.width === 'number' &&
    typeof photo.height === 'number' &&
    photo.width > 0 &&
    photo.height > 0
  ) {
    ratio = photo.width / photo.height;
  }

  if (ratio !== null) {
    const normalizedRot = (((photo.rotation || 0) % 360) + 360) % 360;
    if (normalizedRot === 90 || normalizedRot === 270) {
      ratio = 1 / ratio;
    }
    return Math.max(MIN_JUSTIFIED_ASPECT, Math.min(MAX_JUSTIFIED_ASPECT, ratio));
  }

  return parseClampedAspectRatio(photo.exif?.dimensions, photo.rotation || 0);
}

export interface JustifiedLayoutItem {
  photo: PhotoAsset;
  index: number;
  top: number;
  left: number;
  width: number;
  height: number;
  rowIndex: number;
}

export interface JustifiedLayoutResult {
  items: JustifiedLayoutItem[];
  totalHeight: number;
}

/**
 * Computes a Lightroom-style justified horizontal row layout where photos preserve
 * their natural aspect ratio (clamped to [9:16, 16:9]) and fill every row flush
 * to both left and right edges with minimal wasted space.
 */
export function buildJustifiedLayout(params: {
  photos: PhotoAsset[];
  containerWidth: number;
  targetRowHeight: number;
  gap?: number;
  padding?: number;
}): JustifiedLayoutResult {
  const { photos, containerWidth, targetRowHeight, gap = 6, padding = 10 } = params;
  if (photos.length === 0 || containerWidth <= 0) {
    return { items: [], totalHeight: 0 };
  }

  const usableWidth = Math.max(120, containerWidth - padding * 2);
  const safeTargetH = Math.max(72, targetRowHeight);

  const items: JustifiedLayoutItem[] = [];
  let rowPhotos: Array<{ photo: PhotoAsset; index: number; ratio: number }> = [];
  let rowRatioSum = 0;
  let currentTop = padding;
  let rowIndex = 0;

  const flushRow = (isLastRow: boolean) => {
    if (rowPhotos.length === 0) return;
    const totalGap = gap * (rowPhotos.length - 1);
    const availableForPhotos = Math.max(60, usableWidth - totalGap);

    // Exact height to fill the row cleanly edge-to-edge
    let rowHeight = availableForPhotos / rowRatioSum;
    // Prevent a lonely last row with 1-2 photos from blowing up into giant posters
    if (isLastRow && rowHeight > safeTargetH * 1.25) {
      rowHeight = safeTargetH;
    }
    rowHeight = Math.round(rowHeight);

    let cursorX = padding;
    const fillFullWidth = !isLastRow || availableForPhotos / rowRatioSum <= safeTargetH * 1.25;

    for (let i = 0; i < rowPhotos.length; i++) {
      const entry = rowPhotos[i];
      const isLastInRow = i === rowPhotos.length - 1;
      let w = Math.round(entry.ratio * rowHeight);
      if (isLastInRow && fillFullWidth) {
        w = Math.max(40, padding + usableWidth - cursorX);
      } else {
        w = Math.max(40, w);
      }
      items.push({
        photo: entry.photo,
        index: entry.index,
        top: currentTop,
        left: cursorX,
        width: w,
        height: rowHeight,
        rowIndex,
      });
      cursorX += w + gap;
    }

    currentTop += rowHeight + gap;
    rowIndex++;
    rowPhotos = [];
    rowRatioSum = 0;
  };

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    const ratio = resolvePhotoAspectRatio(photo);
    rowPhotos.push({ photo, index: i, ratio });
    rowRatioSum += ratio;

    const totalGap = gap * (rowPhotos.length - 1);
    const idealRowWidth = rowRatioSum * safeTargetH + totalGap;

    if (idealRowWidth >= usableWidth) {
      flushRow(false);
    }
  }
  flushRow(true);

  return {
    items,
    totalHeight: Math.max(0, currentTop - gap + padding),
  };
}

export function findIntersectingRectItems(
  items: Array<{ photo: PhotoAsset; left: number; top: number; width: number; height: number }>,
  box: { left: number; top: number; right: number; bottom: number }
): string[] {
  const hits: string[] = [];
  for (const item of items) {
    const r = item.left + item.width;
    const b = item.top + item.height;
    if (item.left < box.right && r > box.left && item.top < box.bottom && b > box.top) {
      hits.push(item.photo.id);
    }
  }
  return hits;
}

const filenameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Fast natural-order comparison that avoids Intl.Collator overhead for common
 * camera filenames like DSC_2615.NEF / IMG_4801.CR3 while falling back to
 * Intl.Collator for arbitrary Unicode strings.
 */
function parseSimpleNaturalKey(name: string): { prefix: string; num: number; suffix: string } | null {
  const m = name.match(/^([A-Za-z0-9_\- ]*?)(\d+)([^0-9]*)$/);
  if (!m) return null;
  return {
    prefix: m[1].toLowerCase(),
    num: Number(m[2]),
    suffix: m[3].toLowerCase(),
  };
}

function compareNaturalFast(
  aName: string,
  aKey: { prefix: string; num: number; suffix: string } | null,
  bName: string,
  bKey: { prefix: string; num: number; suffix: string } | null
): number {
  if (aKey && bKey) {
    if (aKey.prefix !== bKey.prefix) {
      return aKey.prefix < bKey.prefix ? -1 : 1;
    }
    if (aKey.num !== bKey.num) {
      return aKey.num - bKey.num;
    }
    if (aKey.suffix !== bKey.suffix) {
      return aKey.suffix < bKey.suffix ? -1 : 1;
    }
    return 0;
  }
  return filenameCollator.compare(aName, bName);
}

export function sortPhotosForGrid(
  photos: PhotoAsset[],
  categories: Category[],
  sortBy: GridSortBy,
  sortDir: GridSortDir
): PhotoAsset[] {
  if (photos.length <= 1) return photos;
  const dir = sortDir === 'asc' ? 1 : -1;

  if (sortBy === 'filename') {
    const decorated = photos.map((photo) => ({
      photo,
      name: photo.displayFilename,
      nat: parseSimpleNaturalKey(photo.displayFilename),
    }));
    decorated.sort((a, b) => compareNaturalFast(a.name, a.nat, b.name, b.nat) * dir);
    return decorated.map((d) => d.photo);
  }

  if (sortBy === 'date') {
    const decorated = photos.map((photo) => ({
      photo,
      ts: photo.lastModified || 0,
      name: photo.displayFilename,
      nat: parseSimpleNaturalKey(photo.displayFilename),
    }));
    decorated.sort((a, b) => {
      const diff = a.ts - b.ts;
      if (diff !== 0) return diff * dir;
      return compareNaturalFast(a.name, a.nat, b.name, b.nat);
    });
    return decorated.map((d) => d.photo);
  }

  if (sortBy === 'rating') {
    const decorated = photos.map((photo) => ({
      photo,
      rating: Math.max(0, Math.min(5, Math.round(photo.rating || 0))),
      name: photo.displayFilename,
      nat: parseSimpleNaturalKey(photo.displayFilename),
    }));
    decorated.sort((a, b) => {
      const diff = a.rating - b.rating;
      if (diff !== 0) return diff * dir;
      return compareNaturalFast(a.name, a.nat, b.name, b.nat);
    });
    return decorated.map((d) => d.photo);
  }

  if (sortBy === 'camera') {
    const decorated = photos.map((photo) => {
      const cam = normalizeCameraModel(photo.exif?.camera);
      return {
        photo,
        cam,
        camLower: cam.toLowerCase(),
        name: photo.displayFilename,
        nat: parseSimpleNaturalKey(photo.displayFilename),
      };
    });
    decorated.sort((a, b) => {
      if (!a.camLower && b.camLower) return 1;
      if (a.camLower && !b.camLower) return -1;
      if (a.camLower && b.camLower && a.camLower !== b.camLower) {
        return filenameCollator.compare(a.cam, b.cam) * dir;
      }
      return compareNaturalFast(a.name, a.nat, b.name, b.nat);
    });
    return decorated.map((d) => d.photo);
  }

  if (
    sortBy === 'focalLength' ||
    sortBy === 'iso' ||
    sortBy === 'shutterSpeed' ||
    sortBy === 'aperture'
  ) {
    const decorated = photos.map((photo) => {
      let num: number | null = null;
      if (sortBy === 'focalLength') num = parseFocalLengthMm(photo.exif?.focalLength);
      else if (sortBy === 'iso') num = parseIsoValue(photo.exif?.iso);
      else if (sortBy === 'shutterSpeed') num = parseShutterSeconds(photo.exif?.shutterSpeed);
      else num = parseApertureFStop(photo.exif?.aperture);
      return {
        photo,
        num,
        name: photo.displayFilename,
        nat: parseSimpleNaturalKey(photo.displayFilename),
      };
    });
    decorated.sort((a, b) => {
      if (a.num === null && b.num !== null) return 1;
      if (a.num !== null && b.num === null) return -1;
      if (a.num !== null && b.num !== null && a.num !== b.num) {
        return (a.num - b.num) * dir;
      }
      return compareNaturalFast(a.name, a.nat, b.name, b.nat);
    });
    return decorated.map((d) => d.photo);
  }

  // Sort by primary tag name (untagged grouped at the end in asc, or start in desc)
  // Precompute each photo's primary tag key ONCE in O(N) instead of inside the comparator.
  const catNameById = new Map<string, string>();
  const catLowerById = new Map<string, string>();
  for (const c of categories) {
    catNameById.set(c.id, c.name);
    catLowerById.set(c.id, c.name.toLowerCase());
  }

  const decorated = photos.map((photo) => {
    let primaryTag = '';
    let primaryTagLower = '';
    const ids = photo.categoryIds;
    if (ids && ids.length > 0) {
      for (let i = 0; i < ids.length; i++) {
        const lower = catLowerById.get(ids[i]);
        if (lower && (!primaryTagLower || lower < primaryTagLower)) {
          primaryTagLower = lower;
          primaryTag = catNameById.get(ids[i]) || lower;
        }
      }
    }
    return {
      photo,
      tag: primaryTag,
      tagLower: primaryTagLower,
      name: photo.displayFilename,
      nat: parseSimpleNaturalKey(photo.displayFilename),
    };
  });

  decorated.sort((a, b) => {
    if (!a.tagLower && b.tagLower) return sortDir === 'asc' ? 1 : -1;
    if (a.tagLower && !b.tagLower) return sortDir === 'asc' ? -1 : 1;
    if (a.tagLower && b.tagLower && a.tagLower !== b.tagLower) {
      return filenameCollator.compare(a.tag, b.tag) * dir;
    }
    return compareNaturalFast(a.name, a.nat, b.name, b.nat);
  });
  return decorated.map((d) => d.photo);
}

export interface GlobalSearchProjectHit {
  project: StudioProject;
  isActive: boolean;
}

export interface GlobalSearchPhotoHit {
  photo: PhotoAsset;
  projectId: string;
  projectName: string;
  isActiveProject: boolean;
  matchedTags: string[];
}

export interface GlobalSearchTagHit {
  category: Category;
  projectId: string;
  projectName: string;
  isActiveProject: boolean;
  photoCount: number;
}

export interface GlobalSearchResults {
  projects: GlobalSearchProjectHit[];
  photos: GlobalSearchPhotoHit[];
  tags: GlobalSearchTagHit[];
  totalCount: number;
}

/**
 * Searches globally across all projects (current & adjacent) returning grouped results
 * strictly ordered: 1) Projects, 2) Photos, 3) Created Tags.
 */
export function computeGlobalSearchResults(
  projects: StudioProject[],
  activeProjectId: string,
  rawQuery: string,
  filter: GlobalSearchFilter = 'all',
  limits?: { projects?: number; photos?: number; tags?: number }
): GlobalSearchResults {
  const parsed = parseSmartSearchQuery(rawQuery);
  const q = rawQuery.trim().toLowerCase();
  if (!q || parsed.tokens.length === 0) {
    return { projects: [], photos: [], tags: [], totalCount: 0 };
  }

  const maxProjects = limits?.projects ?? 10;
  const maxPhotos = limits?.photos ?? 24;
  const maxTags = limits?.tags ?? 16;

  const projectHits: GlobalSearchProjectHit[] = [];
  const photoHits: GlobalSearchPhotoHit[] = [];
  const tagHits: GlobalSearchTagHit[] = [];

  // Order projects with active project first so current results float naturally
  const orderedProjects = [...projects].sort((a, b) => {
    if (a.id === activeProjectId) return -1;
    if (b.id === activeProjectId) return 1;
    return 0;
  });

  if (filter === 'all' || filter === 'projects') {
    for (const proj of orderedProjects) {
      if (proj.name.toLowerCase().includes(q)) {
        projectHits.push({ project: proj, isActive: proj.id === activeProjectId });
        if (projectHits.length >= maxProjects) break;
      }
    }
  }

  if (filter === 'all' || filter === 'photos') {
    for (const proj of orderedProjects) {
      const catNameById = new Map<string, string>();
      for (const c of proj.categories || []) {
        catNameById.set(c.id, c.name);
      }

      for (const photo of proj.photos || []) {
        const tagNames = (photo.categoryIds || [])
          .map((id) => catNameById.get(id))
          .filter((n): n is string => Boolean(n));

        const nameMatch = matchesPhotoSmartSearch(photo, parsed);
        const cameraMatch = !parsed.isMultiToken && (photo.exif?.camera || '').toLowerCase().includes(q);
        const matchedTags = !parsed.isMultiToken
          ? tagNames.filter((t) => t.toLowerCase().includes(q))
          : [];

        if (nameMatch || cameraMatch || matchedTags.length > 0) {
          photoHits.push({
            photo,
            projectId: proj.id,
            projectName: proj.name,
            isActiveProject: proj.id === activeProjectId,
            matchedTags,
          });
          if (photoHits.length >= maxPhotos) break;
        }
      }
      if (photoHits.length >= maxPhotos) break;
    }
  }

  if (filter === 'all' || filter === 'tags') {
    for (const proj of orderedProjects) {
      for (const cat of proj.categories || []) {
        if (cat.name.toLowerCase().includes(q)) {
          const photoCount = (proj.photos || []).filter(
            (p) => !p.rejected && (p.categoryIds || []).includes(cat.id)
          ).length;
          tagHits.push({
            category: cat,
            projectId: proj.id,
            projectName: proj.name,
            isActiveProject: proj.id === activeProjectId,
            photoCount,
          });
          if (tagHits.length >= maxTags) break;
        }
      }
      if (tagHits.length >= maxTags) break;
    }
  }

  return {
    projects: projectHits,
    photos: photoHits,
    tags: tagHits,
    totalCount: projectHits.length + photoHits.length + tagHits.length,
  };
}
