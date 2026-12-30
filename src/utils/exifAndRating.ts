import {
  ExifFacetFilter,
  ExifFacetKey,
  GridSortBy,
  PhotoAsset,
  RatingFilter,
} from '../types/studio';

const EMPTY_VALUE_SET = new Set(['', '—', '-', 'unknown', 'n/a', 'none', 'jpeg', 'jpg']);

function cleanText(raw?: string): string {
  const s = (raw || '').trim();
  if (!s || EMPTY_VALUE_SET.has(s.toLowerCase())) return '';
  return s;
}

/**
 * Parses focal length text (e.g. "85mm", "50 mm", "24-70mm") to a numeric mm value.
 */
export function parseFocalLengthMm(raw?: string): number | null {
  const s = cleanText(raw);
  if (!s) return null;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses aperture text (e.g. "f/1.4", "F2.8", "1.8") to a numeric f-stop value.
 */
export function parseApertureFStop(raw?: string): number | null {
  const s = cleanText(raw);
  if (!s) return null;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses shutter speed text (e.g. "1/1000s", "1/60", "0.5s", "2\"", "30") into seconds.
 * Faster shutter speeds yield smaller numbers (e.g. 1/4000s = 0.00025 < 1/60s = 0.01667 < 2s = 2).
 */
export function parseShutterSeconds(raw?: string): number | null {
  const s = cleanText(raw).toLowerCase().replace(/sec(onds?)?|s|″|"/g, '').trim();
  if (!s) return null;
  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
    return null;
  }
  const num = Number(s);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Parses ISO value (e.g. 160, "ISO 800") into a positive integer.
 */
export function parseIsoValue(raw?: number | string): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  }
  const s = cleanText(raw);
  if (!s) return null;
  const m = s.match(/(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * Normalizes a camera model string for grouping and sorting.
 */
export function normalizeCameraModel(raw?: string): string {
  const s = cleanText(raw);
  if (!s) return '';
  return s.replace(/\s+/g, ' ');
}

/**
 * Extracts a canonical display label for a given EXIF facet on a photo, or null if absent.
 */
export function getExifFacetValue(key: ExifFacetKey, photo: PhotoAsset): string | null {
  const exif = photo.exif;
  if (!exif) return null;
  switch (key) {
    case 'camera': {
      const cam = normalizeCameraModel(exif.camera);
      return cam || null;
    }
    case 'focalLength': {
      const mm = parseFocalLengthMm(exif.focalLength);
      if (mm === null) return null;
      return Number.isInteger(mm) ? `${mm}mm` : `${mm}mm`;
    }
    case 'iso': {
      const iso = parseIsoValue(exif.iso);
      if (iso === null) return null;
      return `ISO ${iso}`;
    }
    case 'shutterSpeed': {
      const raw = cleanText(exif.shutterSpeed);
      if (!raw || parseShutterSeconds(raw) === null) return null;
      return raw.endsWith('s') || raw.includes('"') ? raw : `${raw}s`;
    }
    case 'aperture': {
      const f = parseApertureFStop(exif.aperture);
      if (f === null) return null;
      return `f/${Number.isInteger(f) ? f.toFixed(1) : f}`;
    }
    default:
      return null;
  }
}

export interface ExifFacetBucket {
  value: string;
  count: number;
  numericKey: number;
}

/**
 * Builds grouped counts for a single EXIF facet in one O(N) pass over non-rejected photos.
 * Camera models are sorted by descending photo count (then name).
 * Exposure/lens facets (focal length, ISO, shutter, aperture) are sorted numerically ascending.
 */
export function buildExifFacetBuckets(
  photos: PhotoAsset[],
  key: ExifFacetKey
): ExifFacetBucket[] {
  const map = new Map<string, ExifFacetBucket>();
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (p.rejected) continue;
    const val = getExifFacetValue(key, p);
    if (!val) continue;
    const existing = map.get(val);
    if (existing) {
      existing.count++;
    } else {
      let numKey = 0;
      if (key === 'focalLength') numKey = parseFocalLengthMm(val) ?? Number.MAX_SAFE_INTEGER;
      else if (key === 'iso') numKey = parseIsoValue(val) ?? Number.MAX_SAFE_INTEGER;
      else if (key === 'shutterSpeed') numKey = parseShutterSeconds(val) ?? Number.MAX_SAFE_INTEGER;
      else if (key === 'aperture') numKey = parseApertureFStop(val) ?? Number.MAX_SAFE_INTEGER;
      map.set(val, { value: val, count: 1, numericKey: numKey });
    }
  }
  const list = Array.from(map.values());
  if (key === 'camera') {
    list.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' });
    });
  } else {
    list.sort((a, b) => {
      if (a.numericKey !== b.numericKey) return a.numericKey - b.numericKey;
      return a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' });
    });
  }
  return list;
}

/**
 * Counts star ratings (1..5) and unrated (0) across non-rejected photos in a single O(N) pass.
 */
export function buildRatingCounts(photos: PhotoAsset[]): {
  unrated: number;
  exact: Record<number, number>;
  atLeast: Record<number, number>;
} {
  let unrated = 0;
  const exact: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const atLeast: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (p.rejected) continue;
    const r = Math.max(0, Math.min(5, Math.round(p.rating || 0)));
    if (r === 0) {
      unrated++;
    } else {
      exact[r]++;
      for (let s = 1; s <= r; s++) atLeast[s]++;
    }
  }
  return { unrated, exact, atLeast };
}

export function matchesRatingFilter(photo: PhotoAsset, filter: RatingFilter): boolean {
  if (!filter) return true;
  const r = Math.max(0, Math.min(5, Math.round(photo.rating || 0)));
  if (filter === 'unrated') return r === 0;
  if (filter.mode === 'gte') return r >= filter.stars;
  return r === filter.stars;
}

export function matchesExifFacetFilter(photo: PhotoAsset, filter: ExifFacetFilter): boolean {
  if (!filter) return true;
  return getExifFacetValue(filter.key, photo) === filter.value;
}

/**
 * Sets a star rating (0..5) on one or more target photos.
 * If `toggleOffIfAllMatch` is true and every target photo already has `rating > 0`, clears them to 0.
 */
export function setRatingOnPhotos(
  photos: PhotoAsset[],
  targetPhotoIds: Set<string> | string[],
  desiredRating: number,
  toggleOffIfAllMatch = true
): { updatedPhotos: PhotoAsset[]; appliedRating: number } {
  const idSet = targetPhotoIds instanceof Set ? targetPhotoIds : new Set(targetPhotoIds);
  if (idSet.size === 0) return { updatedPhotos: photos, appliedRating: 0 };
  const clamped = Math.max(0, Math.min(5, Math.round(desiredRating)));

  let allMatch = clamped > 0;
  let matchedCount = 0;
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (!idSet.has(p.id)) continue;
    matchedCount++;
    if (Math.max(0, Math.min(5, Math.round(p.rating || 0))) !== clamped) {
      allMatch = false;
    }
  }
  if (matchedCount === 0) return { updatedPhotos: photos, appliedRating: 0 };

  const appliedRating = toggleOffIfAllMatch && allMatch ? 0 : clamped;
  let changed = false;
  const updatedPhotos = photos.map((p) => {
    if (!idSet.has(p.id)) return p;
    if ((p.rating || 0) === appliedRating) return p;
    changed = true;
    return { ...p, rating: appliedRating };
  });

  return { updatedPhotos: changed ? updatedPhotos : photos, appliedRating };
}

export function getGridSortLabel(sortBy: GridSortBy): string {
  switch (sortBy) {
    case 'filename':
      return 'Filename';
    case 'date':
      return 'Date';
    case 'tag':
      return 'Tag';
    case 'rating':
      return 'Rating';
    case 'camera':
      return 'Camera';
    case 'focalLength':
      return 'Focal Length';
    case 'iso':
      return 'ISO';
    case 'shutterSpeed':
      return 'Shutter Speed';
    case 'aperture':
      return 'Aperture';
    default:
      return 'Filename';
  }
}

export const EXIF_SUB_SORT_KEYS: Array<{
  key: ExifFacetKey;
  label: string;
  shortLabel: string;
  ascHint: string;
  descHint: string;
}> = [
  { key: 'camera', label: 'Camera Model', shortLabel: 'Cam', ascHint: 'A → Z', descHint: 'Z → A' },
  { key: 'focalLength', label: 'Focal Length', shortLabel: 'mm', ascHint: 'Wide → Tele', descHint: 'Tele → Wide' },
  { key: 'iso', label: 'ISO Sensitivity', shortLabel: 'ISO', ascHint: 'Low → High', descHint: 'High → Low' },
  { key: 'shutterSpeed', label: 'Shutter Speed', shortLabel: '1/s', ascHint: 'Fast → Slow', descHint: 'Slow → Fast' },
  { key: 'aperture', label: 'Aperture (f/)', shortLabel: 'f/', ascHint: 'Wide → Narrow', descHint: 'Narrow → Wide' },
];

/**
 * 3-state rating filter click cycle on a star button (1..5):
 *   1st click -> exact match (`eq`, X★)
 *   2nd click -> minimum match (`gte`, X★+)
 *   3rd click -> clear (`null`)
 */
export function cycleRatingFilter(
  current: RatingFilter,
  stars: number
): RatingFilter {
  const clamped = Math.max(1, Math.min(5, Math.round(stars)));
  if (!current || current === 'unrated' || current.stars !== clamped) {
    return { stars: clamped, mode: 'eq' };
  }
  if (current.mode === 'eq') {
    return { stars: clamped, mode: 'gte' };
  }
  return null;
}

/**
 * Resolves a left/right pair of photo IDs for Side-by-Side Compare View.
 * - 2+ selected -> first two selected photos (in visible order)
 * - 1 selected -> selected photo + next visible photo (wrapping around or previous if last)
 * - 0 selected -> first two visible photos
 */
export function resolveComparePair(
  visibleIds: string[],
  selectedIds: string[],
  focusedId?: string | null
): { leftId: string | null; rightId: string | null } {
  if (visibleIds.length === 0) return { leftId: null, rightId: null };
  const visibleSet = new Set(visibleIds);
  const selectedSet = new Set(selectedIds);
  const orderedSelected = visibleIds.filter((id) => selectedSet.has(id));
  if (orderedSelected.length >= 2) {
    return { leftId: orderedSelected[0], rightId: orderedSelected[1] };
  }
  const anchorId =
    orderedSelected[0] ||
    (focusedId && visibleSet.has(focusedId) ? focusedId : visibleIds[0]);
  if (visibleIds.length === 1) {
    return { leftId: anchorId, rightId: anchorId };
  }
  const idx = visibleIds.indexOf(anchorId);
  const rightIdx = idx >= 0 && idx + 1 < visibleIds.length ? idx + 1 : Math.max(0, idx - 1);
  return { leftId: anchorId, rightId: visibleIds[rightIdx] || anchorId };
}

export type CompareDisplayMode = 'side-by-side' | 'overlay' | 'ab-flip';
export type CompareOrientation = 'horizontal' | 'vertical';
export type CompareSlotCount = 2 | 3 | 4;

export interface ComparePaneTransform {
  zoom: number;
  pan: { x: number; y: number };
}

/**
 * Restricts Overlay Slider and A/B Flip modes strictly to 2-photo mode.
 * When 3 or 4 slots are active, always returns 'side-by-side'.
 */
export function sanitizeCompareDisplayMode(
  mode: CompareDisplayMode,
  slotCount: CompareSlotCount
): CompareDisplayMode {
  return slotCount === 2 ? mode : 'side-by-side';
}

/**
 * Computes the next zoom factor for scrubby Drag-to-Zoom gestures in Loupe.
 * Dragging right (+dx) or up (-dy) zooms in smoothly up to maxZoom;
 * dragging left (-dx) or down (+dy) zooms back out toward minZoom.
 */
export function computeDragToZoomScale(
  startZoom: number,
  dx: number,
  dy: number,
  options?: { minZoom?: number; maxZoom?: number; sensitivity?: number }
): number {
  const minZoom = options?.minZoom ?? 1;
  const maxZoom = options?.maxZoom ?? 8;
  const sensitivity = options?.sensitivity ?? 0.0065;
  const delta = dx - dy;
  const factor = Math.exp(delta * sensitivity);
  const raw = startZoom * factor;
  const clamped = Math.max(minZoom, Math.min(maxZoom, raw));
  return Number(clamped.toFixed(3));
}

/**
 * Fills up to `slotCount` photo IDs for Multi-Slot Compare Mode while preserving existing
 * slot selections whenever possible and picking distinct subsequent catalog photos for new slots.
 */
export function resolveCompareSlotIds(
  visibleIds: string[],
  existingSlotIds: Array<string | null>,
  slotCount: CompareSlotCount
): Array<string | null> {
  if (visibleIds.length === 0) {
    return Array.from({ length: slotCount }, () => null);
  }
  const visibleSet = new Set(visibleIds);
  const result: Array<string | null> = [];
  const used = new Set<string>();

  for (let i = 0; i < slotCount; i++) {
    const existing = existingSlotIds[i];
    if (existing && visibleSet.has(existing)) {
      result.push(existing);
      used.add(existing);
    } else {
      result.push(null);
    }
  }

  // Fill empty slots with unused visible photos following the last populated photo
  const lastFilled = [...result].reverse().find((id) => id !== null);
  let searchStart = lastFilled ? visibleIds.indexOf(lastFilled) + 1 : 0;
  for (let i = 0; i < slotCount; i++) {
    if (result[i] !== null) continue;
    let picked: string | null = null;
    for (let step = 0; step < visibleIds.length; step++) {
      const candidate = visibleIds[(searchStart + step) % visibleIds.length];
      if (!used.has(candidate)) {
        picked = candidate;
        searchStart = (searchStart + step + 1) % visibleIds.length;
        break;
      }
    }
    result[i] = picked || visibleIds[i % visibleIds.length];
    if (result[i]) used.add(result[i]!);
  }

  return result;
}

/**
 * Applies a pan or zoom update to either a single slot (`sync === false` or `ctrlOverride === true`)
 * or all slots preserving each slot's relative alignment offset (`sync === true` and `!ctrlOverride`).
 */
export function applyCompareTransformDelta(
  transforms: ComparePaneTransform[],
  sourceSlotIndex: number,
  nextSource: ComparePaneTransform,
  sync: boolean,
  ctrlOverride: boolean
): ComparePaneTransform[] {
  const prevSource = transforms[sourceSlotIndex] || { zoom: 1, pan: { x: 0, y: 0 } };
  if (!sync || ctrlOverride) {
    return transforms.map((tf, i) => (i === sourceSlotIndex ? nextSource : tf));
  }
  const zoomRatio = prevSource.zoom > 0 ? nextSource.zoom / prevSource.zoom : 1;
  const dx = nextSource.pan.x - prevSource.pan.x;
  const dy = nextSource.pan.y - prevSource.pan.y;

  return transforms.map((tf, i) => {
    if (i === sourceSlotIndex) return nextSource;
    const nextZoom = Math.min(8, Math.max(1, Number((tf.zoom * zoomRatio).toFixed(3))));
    return {
      zoom: nextZoom,
      pan: {
        x: tf.pan.x + dx,
        y: tf.pan.y + dy,
      },
    };
  });
}

