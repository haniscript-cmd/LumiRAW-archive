import {
  AspectRatioPreset,
  Category,
  ContactSheetPage,
  ContactSheetSlideOverride,
  ExifFacetFilter,
  FilterMode,
  FitMode,
  FormatFilter,
  GridPreset,
  OrganizerFileTask,
  OrganizerMode,
  OrganizerPlanOptions,
  OrganizerTargetOutput,
  PhotoAsset,
  RatingFilter,
} from '../types/studio';
import { matchesExifFacetFilter, matchesRatingFilter } from './exifAndRating';
import { getFileDiskPath } from './nativeBridge';
import { isPhotoEdited } from './xmpSidecar';
import { matchesPhotoSmartSearch, parseSmartSearchQuery } from './smartSearch';

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  {
    id: '4:5',
    label: '4:5 Portrait',
    subtitle: '2400 × 3000 px (Instagram / Client Proof)',
    width: 2400,
    height: 3000,
  },
  {
    id: '5:4',
    label: '5:4 Landscape',
    subtitle: '3000 × 2400 px (Horizontal Studio Proof)',
    width: 3000,
    height: 2400,
  },
  {
    id: '1:1',
    label: '1:1 Square',
    subtitle: '2700 × 2700 px (Balanced Grid)',
    width: 2700,
    height: 2700,
  },
  {
    id: '16:9',
    label: '16:9 4K Landscape',
    subtitle: '3840 × 2160 px (UHD Monitor Presentation)',
    width: 3840,
    height: 2160,
  },
  {
    id: '9:16',
    label: '9:16 Vertical Story',
    subtitle: '2160 × 3840 px (Mobile Fullscreen)',
    width: 2160,
    height: 3840,
  },
  {
    id: 'A4',
    label: 'A4 Print Sheet',
    subtitle: '2480 × 3508 px (300 DPI Studio Print)',
    width: 2480,
    height: 3508,
  },
];

export function buildCustomAspectRatioPreset(
  wInput: number,
  hInput: number
): AspectRatioPreset {
  const safeW = Math.max(1, Number(wInput) || 4);
  const safeH = Math.max(1, Number(hInput) || 5);
  // If user enters small ratio numbers (e.g. 3 and 2, or 5 and 7), scale up to high-res ~2700px long edge
  let pixelW = Math.round(safeW);
  let pixelH = Math.round(safeH);
  if (pixelW < 300 && pixelH < 300) {
    const scale = 2700 / Math.max(safeW, safeH);
    pixelW = Math.max(400, Math.round(safeW * scale));
    pixelH = Math.max(400, Math.round(safeH * scale));
  } else {
    pixelW = Math.min(6000, Math.max(400, pixelW));
    pixelH = Math.min(6000, Math.max(400, pixelH));
  }
  return {
    id: 'custom',
    label: `Custom (${safeW}:${safeH})`,
    subtitle: `${pixelW} × ${pixelH} px (Custom Aspect Ratio)`,
    width: pixelW,
    height: pixelH,
  };
}

export const EXPORT_RESOLUTION_STEPS = [
  { id: '480p', label: '480p (SD)', shortLabel: '480p', shortEdge: 480, maxLongEdge: 960 },
  { id: '720p', label: '720p (HD)', shortLabel: '720p', shortEdge: 720, maxLongEdge: 1440 },
  { id: '1080p', label: '1080p (Full HD)', shortLabel: '1080p', shortEdge: 1080, maxLongEdge: 2160 },
  { id: '1440p', label: '1440p (2K QHD)', shortLabel: '2K', shortEdge: 1440, maxLongEdge: 2880 },
  { id: '2160p', label: '2160p (4K UHD)', shortLabel: '4K', shortEdge: 2160, maxLongEdge: 4320 },
  { id: '3240p', label: '3240p (6K)', shortLabel: '6K', shortEdge: 3240, maxLongEdge: 6480 },
  { id: '4320p', label: '4320p (8K UHD)', shortLabel: '8K', shortEdge: 4320, maxLongEdge: 8640 },
] as const;

export const DEFAULT_EXPORT_RESOLUTION_INDEX = 4; // 2160p (4K UHD)

/**
 * Scales any aspect-ratio width/height to match the chosen discrete export resolution step
 * while strictly preserving the exact aspect ratio and rounding to even integers.
 */
export function scalePresetToResolution(
  baseWidth: number,
  baseHeight: number,
  resolutionIndex: number
): { width: number; height: number } {
  const safeW = Math.max(1, Number(baseWidth) || 4);
  const safeH = Math.max(1, Number(baseHeight) || 5);
  const clampedIdx = Math.max(
    0,
    Math.min(EXPORT_RESOLUTION_STEPS.length - 1, Math.round(resolutionIndex))
  );
  const step = EXPORT_RESOLUTION_STEPS[clampedIdx];

  const shortSide = Math.min(safeW, safeH);
  const longSide = Math.max(safeW, safeH);

  let scale = step.shortEdge / shortSide;
  if (longSide * scale > step.maxLongEdge) {
    scale = step.maxLongEdge / longSide;
  }

  const toEven = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return {
    width: toEven(safeW * scale),
    height: toEven(safeH * scale),
  };
}

export const GRID_PRESETS: GridPreset[] = [
  { id: '1x2', label: '1×2 Grid (2 per sheet)', cols: 1, rows: 2, perSheet: 2 },
  { id: '2x1', label: '2×1 Grid (2 per sheet)', cols: 2, rows: 1, perSheet: 2 },
  { id: '2x2', label: '2×2 Grid (4 per sheet)', cols: 2, rows: 2, perSheet: 4 },
  { id: '2x3', label: '2×3 Grid (6 per sheet)', cols: 2, rows: 3, perSheet: 6 },
  { id: '3x2', label: '3×2 Grid (6 per sheet)', cols: 3, rows: 2, perSheet: 6 },
  { id: '3x3', label: '3×3 Grid (9 per sheet)', cols: 3, rows: 3, perSheet: 9 },
  { id: '3x4', label: '3×4 Grid (12 per sheet)', cols: 3, rows: 4, perSheet: 12 },
  { id: '4x3', label: '4×3 Grid (12 per sheet)', cols: 4, rows: 3, perSheet: 12 },
  { id: '4x4', label: '4×4 Grid (16 per sheet)', cols: 4, rows: 4, perSheet: 16 },
];

export function buildCustomGridPreset(colsInput: number, rowsInput: number): GridPreset {
  const cols = Math.min(10, Math.max(1, Math.round(Number(colsInput) || 3)));
  const rows = Math.min(10, Math.max(1, Math.round(Number(rowsInput) || 3)));
  const perSheet = cols * rows;
  return {
    id: 'custom',
    label: `Custom ${cols}×${rows} (${perSheet} per sheet)`,
    cols,
    rows,
    perSheet,
  };
}

export const CATEGORY_COLOR_PALETTE = [
  '#a6e231', // LumiRaw Lime
  '#3B82F6', // Cobalt Blue
  '#10B981', // Emerald
  '#EC4899', // Rose Pink
  '#8B5CF6', // Violet
  '#06B6D4', // Cyan
  '#F97316', // Orange
  '#14B8A6', // Teal
  '#EAB308', // Gold
  '#6366F1', // Indigo
];

export const RAW_EXTENSIONS = new Set([
  'NEF',
  'NRW', // Nikon
  'CR2',
  'CR3',
  'CRW', // Canon
  'ARW',
  'SRF',
  'SR2', // Sony
  'RAF', // Fujifilm
  'DNG', // Adobe / Leica / Hasselblad / Apple ProRAW / Pentax / DJI
  'ORF', // Olympus / OM System
  'RW2',
  'RAW', // Panasonic Lumix / Leica
  'PEF', // Pentax
  'IIQ', // Phase One
  '3FR',
  'FFF', // Hasselblad
  'X3F', // Sigma
  'SRW', // Samsung
  'ERF', // Epson
  'MEF',
  'MOS', // Mamiya / Leaf
  'DCR',
  'KDC', // Kodak
]);

export const STANDARD_IMAGE_EXTENSIONS = new Set([
  'JPG',
  'JPEG',
  'PNG',
  'WEBP',
  'HEIC',
  'HIF',
]);

export function isRawExtension(ext?: string): boolean {
  if (!ext) return false;
  return RAW_EXTENSIONS.has(ext.trim().replace(/^\./, '').toUpperCase());
}

export function isStandardImageExtension(ext?: string): boolean {
  if (!ext) return false;
  return STANDARD_IMAGE_EXTENSIONS.has(ext.trim().replace(/^\./, '').toUpperCase());
}

export function isSupportedPhotoExtension(ext?: string): boolean {
  return isRawExtension(ext) || isStandardImageExtension(ext);
}

export const FILE_INPUT_ACCEPT_STRING = [
  ...Array.from(RAW_EXTENSIONS).flatMap((e) => [`.${e.toLowerCase()}`, `.${e}`]),
  ...Array.from(STANDARD_IMAGE_EXTENSIONS).flatMap((e) => [`.${e.toLowerCase()}`, `.${e}`]),
].join(',');

function defaultCameraLabelForRawExt(rawExt?: string): string {
  switch (rawExt) {
    case 'CR3':
    case 'CR2':
    case 'CRW':
      return `Canon RAW (.${rawExt})`;
    case 'ARW':
    case 'SRF':
    case 'SR2':
      return `Sony RAW (.${rawExt})`;
    case 'NEF':
    case 'NRW':
      return `Nikon RAW (.${rawExt})`;
    case 'RAF':
      return 'Fujifilm RAW (.RAF)';
    case 'DNG':
      return 'Digital Negative (.DNG)';
    case 'ORF':
      return 'OM / Olympus RAW (.ORF)';
    case 'RW2':
      return 'Panasonic Lumix RAW (.RW2)';
    case 'PEF':
      return 'Pentax RAW (.PEF)';
    case 'IIQ':
      return 'Phase One RAW (.IIQ)';
    case '3FR':
    case 'FFF':
      return `Hasselblad RAW (.${rawExt})`;
    default:
      return rawExt ? `RAW (.${rawExt})` : 'JPEG';
  }
}

export interface RawFileEntry {
  name: string;
  size: number;
  lastModified: number;
  file?: File;
  handle?: any;
  diskPath?: string;
}

let globalAssetSeq = 1;

export function normalizeDiskPathForDedup(rawPath: string | undefined | null): string {
  if (!rawPath || typeof rawPath !== 'string') return '';
  return rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .toLowerCase();
}

export function normalizePhotoDedupKey(photo: {
  filePath?: string;
  nefPath?: string;
  jpgPath?: string;
  displayFilename: string;
  fileSize: number;
  lastModified?: number;
}): string {
  const disk = normalizeDiskPathForDedup(photo.filePath || photo.nefPath || photo.jpgPath);
  if (disk) return `path:${disk}`;
  const mod = typeof photo.lastModified === 'number' && Number.isFinite(photo.lastModified) ? photo.lastModified : 0;
  return `sig:${photo.displayFilename.trim().toLowerCase()}::${photo.fileSize || 0}::${mod}`;
}

export interface FileTagBinding {
  categoryIds: string[];
  rating?: number;
  rejected?: boolean;
  rotation?: number;
}

/**
 * Computes a deterministic file-bound identity that survives folder relocations and
 * re-indexing across projects: `basename|ext|fileSize|(exifDateTimeOriginal || lastModified)`.
 * Falls back to canonical disk path if size and timestamp are both unavailable.
 */
export function computeFileFingerprint(photo: {
  basename?: string;
  displayFilename?: string;
  rawExtension?: string;
  format?: string;
  fileSize?: number;
  lastModified?: number;
  exifDateTimeOriginal?: string;
  filePath?: string;
  nefPath?: string;
  jpgPath?: string;
}): string {
  const display = (photo.displayFilename || '').trim();
  const baseRaw =
    (photo.basename || '').trim() ||
    (display.includes('.') ? display.slice(0, display.lastIndexOf('.')) : display);
  const basename = baseRaw.toLowerCase();
  const extFromName = display.includes('.') ? display.slice(display.lastIndexOf('.') + 1) : '';
  const ext = (photo.rawExtension || extFromName || photo.format || '').trim().toLowerCase();
  const size = typeof photo.fileSize === 'number' && Number.isFinite(photo.fileSize) && photo.fileSize > 0
    ? Math.floor(photo.fileSize)
    : 0;
  const dateToken = (photo.exifDateTimeOriginal || '').trim().toLowerCase();
  const mtime = typeof photo.lastModified === 'number' && Number.isFinite(photo.lastModified) && photo.lastModified > 0
    ? Math.floor(photo.lastModified)
    : 0;
  const timePart = dateToken || (mtime > 0 ? String(mtime) : '');

  if (basename && (size > 0 || timePart)) {
    return `${basename}|${ext}|${size}|${timePart}`;
  }

  const disk = normalizeDiskPathForDedup(photo.filePath || photo.nefPath || photo.jpgPath);
  if (disk) return `path:${disk}`;
  return `${basename}|${ext}|${size}|${timePart}`;
}

export function buildTagBindingsMap(
  photos: PhotoAsset[],
  existing?: Record<string, FileTagBinding>
): Record<string, FileTagBinding> {
  const next: Record<string, FileTagBinding> = existing ? { ...existing } : {};
  for (const p of photos) {
    const hasMeta =
      (Array.isArray(p.categoryIds) && p.categoryIds.length > 0) ||
      (p.rating || 0) > 0 ||
      Boolean(p.rejected) ||
      (p.rotation || 0) !== 0;
    if (!hasMeta) continue;
    const fp = p.fileFingerprint || computeFileFingerprint(p);
    if (!fp) continue;
    next[fp] = {
      categoryIds: Array.isArray(p.categoryIds) ? [...p.categoryIds] : [],
      rating: p.rating || 0,
      rejected: Boolean(p.rejected),
      rotation: p.rotation || 0,
    };
  }
  return next;
}

/**
 * Always computes the next photo index strictly AFTER the highest index in the current
 * selection (so reverse Shift+Select from index 20 up to 15 advances to 21, never 16).
 */
export function computeNextIndexAfterBatchAdvance(
  filteredPhotos: ReadonlyArray<{ id: string }>,
  selectedIds: ReadonlySet<string> | ReadonlyArray<string>,
  fallbackIndex = 0
): number {
  if (filteredPhotos.length === 0) return -1;
  const set = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  let maxIdx = -1;
  for (let i = 0; i < filteredPhotos.length; i++) {
    if (set.has(filteredPhotos[i].id)) {
      maxIdx = i;
    }
  }
  if (maxIdx === -1) {
    maxIdx = Math.max(0, Math.min(filteredPhotos.length - 1, fallbackIndex));
  }
  return Math.min(filteredPhotos.length - 1, maxIdx + 1);
}

function makeUniqueAssetId(baseKey: string): string {
  const cleanKey = baseKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'photo';
  const rand = Math.random().toString(36).slice(2, 7);
  return `asset_${cleanKey}_${Date.now().toString(36)}_${globalAssetSeq++}_${rand}`;
}

/**
 * Pairs any Camera RAW file (.CR3, .CR2, .ARW, .NEF, .RAF, .DNG, .ORF, .RW2, .PEF, etc.)
 * and .JPG/.JPEG/.PNG/.WEBP files that share the same basename into a single unified PhotoAsset,
 * or creates standalone RAW or JPG PhotoAssets. Strictly deduplicates identical entries.
 */
export function pairFilesIntoAssets(entries: RawFileEntry[]): PhotoAsset[] {
  const seenEntryKeys = new Set<string>();
  const groups = new Map<
    string,
    {
      basename: string;
      rawExt?: string;
      nef?: RawFileEntry;
      jpg?: RawFileEntry;
    }
  >();

  const getParentDirKey = (entry: RawFileEntry): string => {
    const raw =
      entry.diskPath ||
      getFileDiskPath(entry.file) ||
      (entry.file as { webkitRelativePath?: string } | undefined)?.webkitRelativePath ||
      '';
    if (!raw || typeof raw !== 'string') return '';
    const norm = raw.trim().replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
    const lastSlash = norm.lastIndexOf('/');
    return lastSlash > 0 ? norm.slice(0, lastSlash) : '';
  };

  for (const entry of entries) {
    const dotIndex = entry.name.lastIndexOf('.');
    if (dotIndex <= 0) continue;
    const base = entry.name.slice(0, dotIndex);
    const ext = entry.name.slice(dotIndex + 1).toUpperCase();
    const dirKey = getParentDirKey(entry);
    const key = dirKey ? `${dirKey}/${base.toUpperCase()}` : base.toUpperCase();

    const isRaw = isRawExtension(ext);
    const isStd = isStandardImageExtension(ext);
    if (!isRaw && !isStd) continue;

    const entryDisk = normalizeDiskPathForDedup(entry.diskPath || getFileDiskPath(entry.file));
    const entryDedupKey = entryDisk
      ? `path:${entryDisk}`
      : `sig:${dirKey}::${entry.name.toLowerCase()}::${entry.size || 0}::${entry.lastModified || 0}`;
    if (seenEntryKeys.has(entryDedupKey)) continue;
    seenEntryKeys.add(entryDedupKey);

    let group = groups.get(key);
    if (!group) {
      group = { basename: base };
      groups.set(key, group);
    }

    if (isRaw) {
      group.nef = entry;
      group.rawExt = ext;
      group.basename = base; // Prefer RAW filename casing
    } else if (isStd) {
      group.jpg = entry;
    }
  }

  const assets: PhotoAsset[] = [];
  const sortedKeys = Array.from(groups.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  for (const key of sortedKeys) {
    const group = groups.get(key)!;
    const hasRaw = Boolean(group.nef);
    const hasJpg = Boolean(group.jpg);
    const rawExt = group.rawExt;
    const format = hasRaw && hasJpg ? 'RAW+JPG' : hasRaw ? 'RAW' : 'JPG';
    const primaryEntry = group.nef || group.jpg!;

    const nefPath = group.nef?.diskPath || getFileDiskPath(group.nef?.file) || undefined;
    const jpgPath = group.jpg?.diskPath || getFileDiskPath(group.jpg?.file) || undefined;
    const filePath = nefPath || jpgPath || undefined;

    assets.push({
      id: makeUniqueAssetId(key),
      basename: group.basename,
      displayFilename: group.nef ? group.nef.name : group.jpg!.name,
      nefFilename: group.nef?.name,
      jpgFilename: group.jpg?.name,
      rawExtension: rawExt,
      format,
      nefFile: group.nef?.file,
      jpgFile: group.jpg?.file,
      ...(filePath ? { filePath } : {}),
      ...(nefPath ? { nefPath } : {}),
      ...(jpgPath ? { jpgPath } : {}),
      nefHandle: group.nef?.handle,
      jpgHandle: group.jpg?.handle,
      fileSize: (group.nef?.size || 0) + (group.jpg?.size || 0),
      lastModified: primaryEntry.lastModified || Date.now(),
      thumbnailUrl: '',
      categoryIds: [],
      rejected: false,
      rating: 0,
      rotation: 0,
      exif: {
        camera: hasRaw ? defaultCameraLabelForRawExt(rawExt) : '',
        lens: hasRaw ? '' : '',
        focalLength: '—',
        aperture: '—',
        shutterSpeed: '—',
        iso: 0,
        dimensions: '',
      },
    });
  }

  return assets;
}

/**
 * Maps a category index (0-based) and active bank (0-based, 10 items per bank)
 * to its quick-key label ('1'..'9', '0') or null if not in the active bank.
 */
export function getCategoryQuickKey(categoryIndex: number, activeBank = 0): string | null {
  const start = activeBank * 10;
  const offset = categoryIndex - start;
  if (offset < 0 || offset >= 10) return null;
  return offset === 9 ? '0' : String(offset + 1);
}

/**
 * Resolves a pressed number key ('1'..'9', '0') and active bank to a Category object.
 */
export function resolveCategoryByQuickKey(
  key: string,
  categories: Category[],
  activeBank = 0
): Category | null {
  if (!/^[0-9]$/.test(key)) return null;
  const offset = key === '0' ? 9 : parseInt(key, 10) - 1;
  const targetIndex = activeBank * 10 + offset;
  return categories[targetIndex] || null;
}

/**
 * Toggles a category on one or more target photo IDs.
 * If ALL target photos currently have `categoryId`, removes it from all of them.
 * Otherwise, assigns `categoryId` to all target photos that don't have it yet.
 */
export function toggleCategoryOnPhotos(
  photos: PhotoAsset[],
  targetPhotoIds: Set<string> | string[],
  categoryId: string
): { updatedPhotos: PhotoAsset[]; added: boolean } {
  const idSet = targetPhotoIds instanceof Set ? targetPhotoIds : new Set(targetPhotoIds);
  if (idSet.size === 0) return { updatedPhotos: photos, added: false };

  const targetList = photos.filter((p) => idSet.has(p.id));
  if (targetList.length === 0) return { updatedPhotos: photos, added: false };

  const allHaveCategory = targetList.every((p) => p.categoryIds.includes(categoryId));
  const shouldAdd = !allHaveCategory;

  const updatedPhotos = photos.map((p) => {
    if (!idSet.has(p.id)) return p;
    const has = p.categoryIds.includes(categoryId);
    if (shouldAdd && !has) {
      return { ...p, categoryIds: [...p.categoryIds, categoryId] };
    }
    if (!shouldAdd && has) {
      return { ...p, categoryIds: p.categoryIds.filter((id) => id !== categoryId) };
    }
    return p;
  });

  return { updatedPhotos, added: shouldAdd };
}

/**
 * Filters photos based on sidebar quick filter, multi-selected categories, excluded categories,
 * format filter, and search query.
 */
export function computeFilteredPhotos(
  photos: PhotoAsset[],
  filterMode: FilterMode,
  selectedCategoryIds: string[],
  formatFilter: FormatFilter = 'ALL',
  searchQuery = '',
  excludedCategoryIds: string[] = [],
  ratingFilter: RatingFilter = null,
  exifFacetFilter: ExifFacetFilter = null
): PhotoAsset[] {
  const parsedSearch = parseSmartSearchQuery(searchQuery);
  const hasCategoryFilter = selectedCategoryIds.length > 0;
  const catSet = new Set(selectedCategoryIds);
  const hasExcludeFilter = excludedCategoryIds.length > 0;
  const excludeSet = new Set(excludedCategoryIds);

  return photos.filter((photo) => {
    // 1. Primary FilterMode
    if (filterMode === 'rejected') {
      if (!photo.rejected) return false;
    } else {
      // Hide rejected photos in normal views unless 'rejected' filter is active
      if (photo.rejected) return false;
      if (filterMode === 'untagged' && photo.categoryIds.length > 0) return false;
      if (filterMode === 'tagged' && photo.categoryIds.length === 0) return false;
      if (filterMode === 'edited' && !isPhotoEdited(photo)) return false;
    }

    // 2. Sidebar Excluded Categories Filter (Exclude any photo that has an excluded tag)
    if (hasExcludeFilter) {
      const hasAnyExcluded = photo.categoryIds.some((id) => excludeSet.has(id));
      if (hasAnyExcluded) return false;
    }

    // 3. Sidebar Multi-Select Category Filter
    if (hasCategoryFilter) {
      const matchesAnySelectedCat = photo.categoryIds.some((id) => catSet.has(id));
      if (!matchesAnySelectedCat) return false;
    }

    // 4. Star Rating Filter
    if (ratingFilter && !matchesRatingFilter(photo, ratingFilter)) {
      return false;
    }

    // 5. Camera / Lens / Exposure Facet Filter
    if (exifFacetFilter && !matchesExifFacetFilter(photo, exifFacetFilter)) {
      return false;
    }

    // 6. Format Filter
    if (formatFilter !== 'ALL') {
      const hasRawAsset =
        photo.format === 'RAW' ||
        photo.format === 'NEF' ||
        photo.format === 'RAW+JPG' ||
        Boolean(photo.nefFilename);
      if ((formatFilter === 'RAW' || formatFilter === 'NEF') && !hasRawAsset) return false;
      if (formatFilter === 'JPG' && photo.format !== 'JPG' && photo.format !== 'RAW+JPG')
        return false;
      if (formatFilter === 'RAW+JPG' && photo.format !== 'RAW+JPG') return false;
    }

    // 7. Filename Search (supports smart multi-token client lists)
    if (parsedSearch.tokens.length > 0) {
      if (!matchesPhotoSmartSearch(photo, parsedSearch)) return false;
    }

    return true;
  });
}

/**
 * When a photo is untagged or rejected while viewing a filtered category (so it leaves `nextFiltered`),
 * computes the next focused photo ID at the same position in the filtered list instead of jumping back to index 0.
 */
export function computeNextFocusAfterFilteredChange(
  prevFiltered: PhotoAsset[],
  nextFiltered: PhotoAsset[],
  currentFocusedId: string | null
): string | null {
  if (nextFiltered.length === 0) return null;
  if (!currentFocusedId) return nextFiltered[0].id;
  if (nextFiltered.some((p) => p.id === currentFocusedId)) {
    return currentFocusedId;
  }

  const prevIdx = prevFiltered.findIndex((p) => p.id === currentFocusedId);
  if (prevIdx === -1) {
    return nextFiltered[0].id;
  }

  const nextIdSet = new Set(nextFiltered.map((p) => p.id));
  // First look forward from prevIdx + 1 in prevFiltered for the first surviving neighbor
  for (let i = prevIdx + 1; i < prevFiltered.length; i++) {
    if (nextIdSet.has(prevFiltered[i].id)) {
      return prevFiltered[i].id;
    }
  }
  // Otherwise look backward from prevIdx - 1
  for (let i = prevIdx - 1; i >= 0; i--) {
    if (nextIdSet.has(prevFiltered[i].id)) {
      return prevFiltered[i].id;
    }
  }

  const clamped = Math.min(prevIdx, nextFiltered.length - 1);
  return nextFiltered[clamped].id;
}

/**
 * Explorer-style multi-selection calculation (`single`, `toggle` via Ctrl/Cmd, `range` via Shift).
 */
export function computeNextSelection(
  visiblePhotos: PhotoAsset[],
  currentSelectedIds: Set<string>,
  lastAnchorId: string | null,
  clickedId: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
): { selectedIds: Set<string>; anchorId: string } {
  const isToggle = Boolean(modifiers.ctrlKey || modifiers.metaKey);
  const isRange = Boolean(modifiers.shiftKey);

  if (isRange && lastAnchorId) {
    const anchorIdx = visiblePhotos.findIndex((p) => p.id === lastAnchorId);
    const clickedIdx = visiblePhotos.findIndex((p) => p.id === clickedId);
    if (anchorIdx !== -1 && clickedIdx !== -1) {
      const start = Math.min(anchorIdx, clickedIdx);
      const end = Math.max(anchorIdx, clickedIdx);
      const next = new Set(isToggle ? currentSelectedIds : []);
      for (let i = start; i <= end; i++) {
        next.add(visiblePhotos[i].id);
      }
      return { selectedIds: next, anchorId: lastAnchorId };
    }
  }

  if (isToggle) {
    const next = new Set(currentSelectedIds);
    if (next.has(clickedId)) {
      next.delete(clickedId);
    } else {
      next.add(clickedId);
    }
    return { selectedIds: next, anchorId: clickedId };
  }

  return { selectedIds: new Set([clickedId]), anchorId: clickedId };
}

/**
 * Normalizes a KeyboardEvent across English, Persian (FA), and Numpad layouts using physical `e.code` first
 * and falling back to `e.key` (including Persian letters and Persian/Arabic numerals).
 */
export function normalizeShortcutKey(e: {
  key: string;
  code?: string;
  keyCode?: number;
  which?: number;
}): {
  letter: string | null;
  digit: string | null;
  isHoldTrigger: boolean;
  isQuestionMark: boolean;
} {
  const code = e.code || '';
  const key = e.key || '';
  const numericKeyCode = typeof e.keyCode === 'number' ? e.keyCode : typeof e.which === 'number' ? e.which : 0;

  // 1. Check Digit 0..9 via physical e.code (Digit0..Digit9, Numpad0..Numpad9), ASCII/Persian/Arabic numerals,
  // shifted top-row symbols (e.g. Shift+1 '!'), or legacy keyCode/which fallback for IME/Windows keyboards
  let digit: string | null = null;
  if (/^Digit([0-9])$/.test(code)) {
    digit = code.slice(5);
  } else if (/^Numpad([0-9])$/.test(code)) {
    digit = code.slice(6);
  } else if (/^[0-9]$/.test(key)) {
    digit = key;
  } else if (key.length === 1) {
    // Persian digits ۰..۹ (U+06F0..U+06F9) and Arabic digits ٠..٩ (U+0660..U+0669)
    const charCode = key.charCodeAt(0);
    if (charCode >= 0x06f0 && charCode <= 0x06f9) {
      digit = String(charCode - 0x06f0);
    } else if (charCode >= 0x0660 && charCode <= 0x0669) {
      digit = String(charCode - 0x0660);
    } else {
      const shiftedDigitMap: Record<string, string> = {
        '!': '1',
        '@': '2',
        '#': '3',
        '$': '4',
        '%': '5',
        '^': '6',
        '&': '7',
        '*': '8',
        '(': '9',
        ')': '0',
      };
      if (shiftedDigitMap[key]) {
        digit = shiftedDigitMap[key];
      }
    }
  }
  if (digit === null) {
    if (numericKeyCode >= 48 && numericKeyCode <= 57) {
      digit = String(numericKeyCode - 48);
    } else if (numericKeyCode >= 96 && numericKeyCode <= 105) {
      digit = String(numericKeyCode - 96);
    }
  }

  // 2. Check Letter via physical e.code (KeyA..KeyZ) or Persian keyboard character equivalents
  let letter: string | null = null;
  if (/^Key([A-Z])$/.test(code)) {
    letter = code.slice(3);
  } else if (/^[a-zA-Z]$/.test(key)) {
    letter = key.toUpperCase();
  } else {
    const persianToEnglishMap: Record<string, string> = {
      'ل': 'G',
      'ث': 'E',
      'س': 'S',
      'ط': 'X',
      'ض': 'Q',
      'ش': 'A',
      'پ': 'M',
      'ئ': 'M',
      'ظ': 'Z',
      'ف': 'T',
      'ب': 'F',
      'م': 'L',
      'ر': 'V',
    };
    if (persianToEnglishMap[key]) {
      letter = persianToEnglishMap[key];
    }
  }

  // Hold-to-Tag uses Alt only (including AltRight / AltGraph on Windows Persian/international keyboards)
  const isHoldTrigger =
    key === 'Alt' ||
    key === 'AltGraph' ||
    code === 'AltLeft' ||
    code === 'AltRight';

  const isQuestionMark = key === '?' || key === '؟' || code === 'Slash';

  return { letter, digit, isHoldTrigger, isQuestionMark };
}

/**
 * Sorts categories for display in People & Tags without mutating the underlying manual drag order.
 */
export function sortCategoriesForDisplay(
  categories: Category[],
  countsMap: Record<string, number>,
  sortBy: 'manual' | 'name' | 'createdAt' | 'count',
  sortDir: 'asc' | 'desc'
): Category[] {
  if (sortBy === 'manual') {
    return sortDir === 'desc' ? [...categories].reverse() : categories;
  }
  const factor = sortDir === 'asc' ? 1 : -1;
  return [...categories].sort((a, b) => {
    if (sortBy === 'name') {
      return (
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) *
        factor
      );
    }
    if (sortBy === 'createdAt') {
      return ((a.createdAt || 0) - (b.createdAt || 0)) * factor;
    }
    // sortBy === 'count'
    const diff = ((countsMap[a.id] || 0) - (countsMap[b.id] || 0)) * factor;
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Ranks categories for the Quick Views panel using a balanced combination of:
 * 1. User visits / views (`viewCount` + subtle recency tie-breaker)
 * 2. Photo count inside that category
 * Newly created categories are still included at the bottom so they remain accessible in Quick Views.
 */
export function rankCategoriesForQuickViews(
  categories: Category[],
  countsMap: Record<string, number>
): Category[] {
  if (categories.length <= 1) return categories;

  let maxViews = 0;
  let maxPhotos = 0;
  for (const cat of categories) {
    const v = cat.viewCount || 0;
    const p = countsMap[cat.id] || 0;
    if (v > maxViews) maxViews = v;
    if (p > maxPhotos) maxPhotos = p;
  }

  return [...categories].sort((a, b) => {
    const aViewsNorm = maxViews > 0 ? (a.viewCount || 0) / maxViews : 0;
    const bViewsNorm = maxViews > 0 ? (b.viewCount || 0) / maxViews : 0;
    const aPhotosNorm = maxPhotos > 0 ? (countsMap[a.id] || 0) / maxPhotos : 0;
    const bPhotosNorm = maxPhotos > 0 ? (countsMap[b.id] || 0) / maxPhotos : 0;

    // Combined score: 55% user view frequency + 45% photo volume
    const aScore = aViewsNorm * 0.55 + aPhotosNorm * 0.45;
    const bScore = bViewsNorm * 0.55 + bPhotosNorm * 0.45;

    if (Math.abs(bScore - aScore) > 0.0001) {
      return bScore - aScore;
    }
    const lastViewDiff = (b.lastViewedAt || 0) - (a.lastViewedAt || 0);
    if (lastViewDiff !== 0) return lastViewDiff;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

/**
 * Real-time prefix filter for Rapid Hold-to-Tag HUD search.
 * Matches tags whose names start with the typed query (case-insensitive, trimmed start).
 */
export function filterCategoriesByPrefix(
  categories: Category[],
  rawQuery: string
): Category[] {
  const q = rawQuery.trimStart().toLowerCase();
  if (!q) return categories;
  return categories.filter((c) => c.name.trimStart().toLowerCase().startsWith(q));
}

/**
 * Rotates one or more target photos by `deltaDegrees` (+90° Clockwise for 'E' or -90° Counter-Clockwise for 'Q').
 */
export function rotatePhotos(
  photos: PhotoAsset[],
  targetPhotoIds: Set<string> | string[],
  deltaDegrees: 90 | -90
): PhotoAsset[] {
  const idSet = targetPhotoIds instanceof Set ? targetPhotoIds : new Set(targetPhotoIds);
  if (idSet.size === 0) return photos;

  return photos.map((p) => {
    if (!idSet.has(p.id)) return p;
    const current = p.rotation || 0;
    const next = (((current + deltaDegrees) % 360) + 360) % 360;
    return { ...p, rotation: next };
  });
}

/**
 * Finds the optimal GridPreset (and whether row auto-packing should be used for non-composite counts like 5, 7, 10, 11)
 * so that `photoCount` photos fit on the contact sheet with ZERO empty black slots.
 */
export function findOptimalGridPresetForCount(
  photoCount: number,
  isLandscapeCanvas = false
): { gridPreset: GridPreset; autoPackRows: boolean } {
  const count = Math.max(1, Math.round(photoCount));

  if (count === 1) {
    return {
      gridPreset: { id: 'custom', label: '1×1 (1 Photo)', cols: 1, rows: 1, perSheet: 1 },
      autoPackRows: false,
    };
  }
  if (count === 2) {
    const targetId = isLandscapeCanvas ? '2x1' : '1x2';
    const found = GRID_PRESETS.find((g) => g.id === targetId) || GRID_PRESETS[0];
    return { gridPreset: found, autoPackRows: false };
  }
  if (count === 3) {
    return {
      gridPreset: isLandscapeCanvas
        ? { id: 'custom', label: '3×1 (3 Photos)', cols: 3, rows: 1, perSheet: 3 }
        : { id: 'custom', label: '1×3 (3 Photos)', cols: 1, rows: 3, perSheet: 3 },
      autoPackRows: false,
    };
  }
  if (count === 4) {
    const found = GRID_PRESETS.find((g) => g.id === '2x2')!;
    return { gridPreset: found, autoPackRows: false };
  }
  if (count === 5) {
    return {
      gridPreset: isLandscapeCanvas
        ? { id: 'custom', label: '3×2 Auto (5 Photos)', cols: 3, rows: 2, perSheet: 5 }
        : { id: 'custom', label: '2×3 Auto (5 Photos)', cols: 2, rows: 3, perSheet: 5 },
      autoPackRows: true,
    };
  }
  if (count === 6) {
    const targetId = isLandscapeCanvas ? '3x2' : '2x3';
    const found = GRID_PRESETS.find((g) => g.id === targetId)!;
    return { gridPreset: found, autoPackRows: false };
  }
  if (count === 7) {
    return {
      gridPreset: {
        id: 'custom',
        label: '3×3 Auto (7 Photos)',
        cols: 3,
        rows: 3,
        perSheet: 7,
      },
      autoPackRows: true,
    };
  }
  if (count === 8) {
    return {
      gridPreset: isLandscapeCanvas
        ? { id: 'custom', label: '4×2 (8 Photos)', cols: 4, rows: 2, perSheet: 8 }
        : { id: 'custom', label: '2×4 (8 Photos)', cols: 2, rows: 4, perSheet: 8 },
      autoPackRows: false,
    };
  }
  if (count === 9) {
    const found = GRID_PRESETS.find((g) => g.id === '3x3')!;
    return { gridPreset: found, autoPackRows: false };
  }
  if (count === 10 || count === 11) {
    return {
      gridPreset: isLandscapeCanvas
        ? {
            id: 'custom',
            label: `4×3 Auto (${count} Photos)`,
            cols: 4,
            rows: 3,
            perSheet: count,
          }
        : {
            id: 'custom',
            label: `3×4 Auto (${count} Photos)`,
            cols: 3,
            rows: 4,
            perSheet: count,
          },
      autoPackRows: true,
    };
  }
  if (count === 12) {
    const targetId = isLandscapeCanvas ? '4x3' : '3x4';
    const found = GRID_PRESETS.find((g) => g.id === targetId)!;
    return { gridPreset: found, autoPackRows: false };
  }
  if (count === 16) {
    const found = GRID_PRESETS.find((g) => g.id === '4x4')!;
    return { gridPreset: found, autoPackRows: false };
  }

  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  return {
    gridPreset: {
      id: 'custom',
      label: `${cols}×${rows} Auto (${count} Photos)`,
      cols,
      rows,
      perSheet: count,
    },
    autoPackRows: count !== cols * rows,
  };
}

/**
 * Removes a photo at `removedCellIndex` from `currentSlide`:
 * - Snapshots all slides of that category into `slideOverrides` so removing a photo on one slide does NOT pull photos from subsequent slides.
 * - Shifts remaining photos on `currentSlide` forward by 1 cell, leaving the last cell of `currentSlide` black/empty.
 * - If 2 or more empty slots now exist on `currentSlide` (`capacity - remainingPhotos.length >= 2`),
 *   automatically converts `currentSlide`'s gridPreset to the optimal gapless grid for `remainingPhotos.length`!
 */
export function removePhotoFromSlideOverride(
  currentSlide: ContactSheetPage,
  removedCellIndex: number,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>,
  fallbackGrid: GridPreset,
  isLandscapeCanvas = false
): Record<string, ContactSheetSlideOverride> {
  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };

  // Snapshot all slides belonging to the same category so subsequent slides keep their own photos intact
  const categorySlides = allPages.filter(
    (pg) => pg.categoryId === currentSlide.categoryId
  );
  for (const pg of categorySlides) {
    if (!nextOverrides[pg.slideKey]?.photoIds) {
      nextOverrides[pg.slideKey] = {
        ...nextOverrides[pg.slideKey],
        photoIds: pg.photos.map((p) => p.id),
      };
    }
  }

  const currentIds = [
    ...(nextOverrides[currentSlide.slideKey]?.photoIds ||
      currentSlide.photos.map((p) => p.id)),
  ];
  if (removedCellIndex < 0 || removedCellIndex >= currentIds.length) {
    return nextOverrides;
  }

  // Remove the target photo so subsequent photos in this slide shift forward
  currentIds.splice(removedCellIndex, 1);

  const activeGrid =
    nextOverrides[currentSlide.slideKey]?.gridPreset ||
    currentSlide.gridPreset ||
    fallbackGrid;
  const currentCapacity = Math.max(1, activeGrid.perSheet);
  const emptySlotsCount = currentCapacity - currentIds.length;

  // If 2 or more empty slots exist (and at least 1 photo remains), auto-convert to optimal grid with zero empty slots!
  if (emptySlotsCount >= 2 && currentIds.length >= 1) {
    const optimal = findOptimalGridPresetForCount(currentIds.length, isLandscapeCanvas);
    nextOverrides[currentSlide.slideKey] = {
      ...nextOverrides[currentSlide.slideKey],
      photoIds: currentIds,
      gridPreset: optimal.gridPreset,
      autoPackRows: optimal.autoPackRows,
    };
  } else {
    nextOverrides[currentSlide.slideKey] = {
      ...nextOverrides[currentSlide.slideKey],
      photoIds: currentIds,
    };
  }

  return nextOverrides;
}

/**
 * Swaps a photo from `(sourceSlide, sourceCellIndex)` with the photo at `(targetSlide, targetCellIndex)`
 * (supports both same-slide reordering and cross-slide replacement where the replaced photo returns to the source slot).
 */
export function swapPhotosBetweenSlides(
  sourceSlide: ContactSheetPage,
  sourceCellIndex: number,
  targetSlide: ContactSheetPage,
  targetCellIndex: number,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>
): Record<string, ContactSheetSlideOverride> {
  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };

  // Snapshot affected categories' slides so their photo lists are preserved
  const affectedCategoryIds = new Set([sourceSlide.categoryId, targetSlide.categoryId]);
  for (const pg of allPages) {
    if (affectedCategoryIds.has(pg.categoryId) && !nextOverrides[pg.slideKey]?.photoIds) {
      nextOverrides[pg.slideKey] = {
        ...nextOverrides[pg.slideKey],
        photoIds: pg.photos.map((p) => p.id),
      };
    }
  }

  if (sourceSlide.slideKey === targetSlide.slideKey) {
    const ids = [
      ...(nextOverrides[sourceSlide.slideKey]?.photoIds ||
        sourceSlide.photos.map((p) => p.id)),
    ];
    if (
      sourceCellIndex < 0 ||
      sourceCellIndex >= ids.length ||
      targetCellIndex < 0 ||
      targetCellIndex >= ids.length ||
      sourceCellIndex === targetCellIndex
    ) {
      return nextOverrides;
    }
    const temp = ids[sourceCellIndex];
    ids[sourceCellIndex] = ids[targetCellIndex];
    ids[targetCellIndex] = temp;
    nextOverrides[sourceSlide.slideKey] = {
      ...nextOverrides[sourceSlide.slideKey],
      photoIds: ids,
    };
    return nextOverrides;
  }

  // Cross-slide swap: dragged photo replaces target cell photo, and target cell photo goes back to source cell slot!
  const sourceIds = [
    ...(nextOverrides[sourceSlide.slideKey]?.photoIds ||
      sourceSlide.photos.map((p) => p.id)),
  ];
  const targetIds = [
    ...(nextOverrides[targetSlide.slideKey]?.photoIds ||
      targetSlide.photos.map((p) => p.id)),
  ];

  const draggedId = sourceIds[sourceCellIndex];
  if (!draggedId) return nextOverrides;

  if (targetCellIndex >= 0 && targetCellIndex < targetIds.length) {
    const displacedId = targetIds[targetCellIndex];
    targetIds[targetCellIndex] = draggedId;
    sourceIds[sourceCellIndex] = displacedId;
  } else {
    // Dropped into an empty slot at the end of target slide
    sourceIds.splice(sourceCellIndex, 1);
    targetIds.push(draggedId);
  }

  nextOverrides[sourceSlide.slideKey] = {
    ...nextOverrides[sourceSlide.slideKey],
    photoIds: sourceIds,
  };
  nextOverrides[targetSlide.slideKey] = {
    ...nextOverrides[targetSlide.slideKey],
    photoIds: targetIds,
  };

  return nextOverrides;
}

/**
 * Intelligently applies a new `GridPreset` either to a single slide (`applyGlobally = false`)
 * or globally (`applyGlobally = true`) while ensuring ZERO photos are lost:
 * - When changing a single slide's matrix (`applyGlobally = false`):
 *   - Slides of that category before `targetSlide` remain untouched.
 *   - `targetSlide` gets `newGridPreset` and takes up to `newGridPreset.perSheet` photos.
 *   - All excess photos from `targetSlide` cascade sequentially into subsequent slides (`sheet_{k+1}`, `sheet_{k+2}`, ...),
 *     creating additional slides at the end of the category if needed, or removing empty trailing slides if `newGridPreset` was enlarged.
 * - When changing globally (`applyGlobally = true`):
 *   - Any category with snapshotted `photoIds` re-chunks all of its surviving ordered photos into slides of `newGridPreset.perSheet`.
 */
export function applyGridPresetToSlideOverride(
  targetSlide: ContactSheetPage | undefined,
  newGridPreset: GridPreset,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>,
  fallbackGlobalGrid: GridPreset,
  applyGlobally = false
): Record<string, ContactSheetSlideOverride> {
  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };

  if (applyGlobally || !targetSlide) {
    // Reflow any categories that have custom snapshotted photoIds into the new global grid size
    const catIdsWithPhotoOverrides = new Set<string>();
    for (const [key, ov] of Object.entries(nextOverrides)) {
      if (Array.isArray(ov?.photoIds)) {
        const idx = key.lastIndexOf('_sheet_');
        if (idx > 0) {
          catIdsWithPhotoOverrides.add(key.slice(0, idx));
        }
      }
    }

    for (const catId of catIdsWithPhotoOverrides) {
      const catPages = allPages.filter((pg) => pg.categoryId === catId);
      const orderedIds: string[] = [];
      for (const pg of catPages) {
        for (const p of pg.photos) {
          if (!orderedIds.includes(p.id)) {
            orderedIds.push(p.id);
          }
        }
      }

      // Remove old slide keys for this category
      for (const k of Object.keys(nextOverrides)) {
        if (k.startsWith(`${catId}_sheet_`)) {
          delete nextOverrides[k];
        }
      }

      const cap = Math.max(1, newGridPreset.perSheet);
      let cursor = 0;
      let pageNum = 1;
      while (cursor < orderedIds.length) {
        const slideKey = `${catId}_sheet_${pageNum}`;
        nextOverrides[slideKey] = {
          photoIds: orderedIds.slice(cursor, cursor + cap),
          autoPackRows: false,
        };
        cursor += cap;
        pageNum++;
      }
    }

    // Also clear any stray gridPreset / autoPackRows overrides on slides without photoIds
    for (const [k, ov] of Object.entries(nextOverrides)) {
      if (ov && (ov.gridPreset || ov.autoPackRows)) {
        nextOverrides[k] = {
          ...ov,
          gridPreset: undefined,
          autoPackRows: false,
        };
      }
    }

    return nextOverrides;
  }

  // Single-Slide Mode (`applyGlobally === false`):
  // Cascade excess photos from `targetSlide` into subsequent slides of `targetSlide.categoryId`
  const catId = targetSlide.categoryId;
  const catPages = allPages.filter((pg) => pg.categoryId === catId);
  const targetIdx = catPages.findIndex((pg) => pg.slideKey === targetSlide.slideKey);

  if (targetIdx === -1) {
    nextOverrides[targetSlide.slideKey] = {
      ...nextOverrides[targetSlide.slideKey],
      gridPreset: newGridPreset,
      autoPackRows: false,
    };
    return nextOverrides;
  }

  // 1. Preserve slides BEFORE `targetSlide` exactly as they are
  for (let i = 0; i < targetIdx; i++) {
    const pg = catPages[i];
    const prevOv = nextOverrides[pg.slideKey];
    nextOverrides[pg.slideKey] = {
      ...prevOv,
      photoIds: pg.photos.map((p) => p.id),
      gridPreset: prevOv?.gridPreset || pg.gridPreset,
      aspectPreset: prevOv?.aspectPreset || pg.aspectPreset,
      fitMode: prevOv?.fitMode || pg.fitMode,
    };
  }

  // 2. Collect all ordered photo IDs from `targetSlide` through the end of this category
  const tailPhotoIds: string[] = [];
  for (let i = targetIdx; i < catPages.length; i++) {
    for (const p of catPages[i].photos) {
      if (!tailPhotoIds.includes(p.id)) {
        tailPhotoIds.push(p.id);
      }
    }
  }

  // Snapshot existing overrides for subsequent slides before we rewrite keys >= targetIdx + 1
  const oldOverridesSnapshot = { ...nextOverrides };
  for (const k of Object.keys(nextOverrides)) {
    if (k.startsWith(`${catId}_sheet_`)) {
      const sheetNum = parseInt(k.split('_sheet_')[1] || '0', 10);
      if (sheetNum >= targetIdx + 1) {
        delete nextOverrides[k];
      }
    }
  }

  // 3. Assign `newGridPreset` to `targetSlide` and cascade all remaining photos into subsequent slides
  let cursor = 0;
  let pageNum = targetIdx + 1;

  while (cursor < tailPhotoIds.length || pageNum === targetIdx + 1) {
    const slideKey = `${catId}_sheet_${pageNum}`;
    const prevOv = oldOverridesSnapshot[slideKey];
    const isTargetSlide = pageNum === targetIdx + 1;

    const slideGrid = isTargetSlide
      ? newGridPreset
      : prevOv?.gridPreset && !prevOv.autoPackRows
      ? prevOv.gridPreset
      : fallbackGlobalGrid;

    const cap = Math.max(1, slideGrid.perSheet);
    const sliceIds = tailPhotoIds.slice(cursor, cursor + cap);
    cursor += cap;

    if (sliceIds.length === 0 && !isTargetSlide) {
      break;
    }

    nextOverrides[slideKey] = {
      ...prevOv,
      photoIds: sliceIds,
      gridPreset: slideGrid,
      autoPackRows: false,
    };

    pageNum++;
    if (cursor >= tailPhotoIds.length) {
      break;
    }
  }

  return nextOverrides;
}

/**
 * Chunks assigned non-rejected photos for each target category into pages of `gridPreset.perSheet` (or per-slide override).
 * Also supports per-slide `photoIds` overrides (for Shift+Drag swapping, per-slide × removal, and intelligent overflow cascading) and `autoPackRows`.
 */
export function buildContactSheetPages(
  photos: PhotoAsset[],
  categories: Category[],
  selectedCategoryIds: string[],
  gridPreset: GridPreset,
  includeAllPhotosSheet = false,
  options?: {
    applyLayoutGlobally?: boolean;
    applyAspectGlobally?: boolean;
    applyGridGlobally?: boolean;
    slideOverrides?: Record<string, ContactSheetSlideOverride>;
    defaultAspectPreset?: AspectRatioPreset;
    defaultFitMode?: FitMode;
  }
): ContactSheetPage[] {
  const applyLayoutGlobally = options?.applyLayoutGlobally ?? true;
  const applyAspectGlobally = options?.applyAspectGlobally ?? applyLayoutGlobally;
  const applyGridGlobally = options?.applyGridGlobally ?? applyLayoutGlobally;
  const slideOverrides = options?.slideOverrides || {};
  const defaultAspectPreset = options?.defaultAspectPreset || ASPECT_RATIO_PRESETS[0];
  const defaultFitMode: FitMode = options?.defaultFitMode || 'cover';

  const photoById = new Map<string, PhotoAsset>();
  for (const p of photos) {
    if (!p.rejected) {
      photoById.set(p.id, p);
    }
  }

  const targetCategories =
    selectedCategoryIds.length > 0
      ? categories.filter((c) => selectedCategoryIds.includes(c.id))
      : categories;

  const pages: ContactSheetPage[] = [];

  const chunkCategoryPhotos = (
    catId: string,
    catName: string,
    catColor: string,
    catPhotos: PhotoAsset[],
    filenamePrefix: string
  ) => {
    if (catPhotos.length === 0) return;
    const catPages: ContactSheetPage[] = [];

    // Check if this category has custom per-slide photoIds snapshotted in slideOverrides
    const customSlideKeys = Object.keys(slideOverrides)
      .filter(
        (k) =>
          k.startsWith(`${catId}_sheet_`) &&
          Array.isArray(slideOverrides[k]?.photoIds)
      )
      .sort((a, b) => {
        const numA = parseInt(a.split('_sheet_')[1] || '0', 10);
        const numB = parseInt(b.split('_sheet_')[1] || '0', 10);
        return numA - numB;
      });

    if (customSlideKeys.length > 0) {
      let pageNum = 1;
      let overflowPhotos: PhotoAsset[] = [];

      for (const slideKey of customSlideKeys) {
        const override = slideOverrides[slideKey];
        const rawSlice = (override?.photoIds || [])
          .map((id) => photoById.get(id))
          .filter((p): p is PhotoAsset => Boolean(p));

        const combined = [...overflowPhotos, ...rawSlice];
        if (combined.length === 0) continue;

        const hasAutoGrid = Boolean(
          override?.autoPackRows !== undefined || override?.gridPreset
        );
        const effectiveGrid =
          (!applyGridGlobally || hasAutoGrid) && override?.gridPreset
            ? override.gridPreset
            : gridPreset;
        const effectiveAspect =
          (!applyAspectGlobally || override?.aspectPreset) && override?.aspectPreset
            ? override.aspectPreset
            : defaultAspectPreset;
        const effectiveFit = override?.fitMode || defaultFitMode;

        const capacity = Math.max(1, effectiveGrid.perSheet);
        const slice = combined.slice(0, capacity);
        overflowPhotos = combined.slice(capacity);

        const actualSlideKey = `${catId}_sheet_${pageNum}`;
        const paddedNum = String(pageNum).padStart(2, '0');
        catPages.push({
          slideKey: actualSlideKey,
          categoryId: catId,
          categoryName: catName,
          categoryColor: catColor,
          pageNumber: pageNum,
          totalPages: 1,
          photos: slice,
          outputFilename: `${filenamePrefix}_Sheet_${paddedNum}.jpg`,
          aspectPreset: effectiveAspect,
          gridPreset: effectiveGrid,
          fitMode: effectiveFit,
          autoPackRows:
            overflowPhotos.length === 0 && slice.length === rawSlice.length
              ? override?.autoPackRows
              : false,
        });
        pageNum++;
      }

      // If any excess photos overflowed past the last custom slide, create additional slides for them!
      while (overflowPhotos.length > 0) {
        const slideKey = `${catId}_sheet_${pageNum}`;
        const rawOverride = slideOverrides[slideKey];
        const effectiveGrid =
          !applyGridGlobally && rawOverride?.gridPreset
            ? rawOverride.gridPreset
            : gridPreset;
        const effectiveAspect =
          !applyAspectGlobally && rawOverride?.aspectPreset
            ? rawOverride.aspectPreset
            : defaultAspectPreset;
        const effectiveFit =
          (!applyAspectGlobally || !applyGridGlobally) && rawOverride?.fitMode
            ? rawOverride.fitMode
            : defaultFitMode;
        const capacity = Math.max(1, effectiveGrid.perSheet);

        const slice = overflowPhotos.slice(0, capacity);
        overflowPhotos = overflowPhotos.slice(capacity);

        const paddedNum = String(pageNum).padStart(2, '0');
        catPages.push({
          slideKey,
          categoryId: catId,
          categoryName: catName,
          categoryColor: catColor,
          pageNumber: pageNum,
          totalPages: 1,
          photos: slice,
          outputFilename: `${filenamePrefix}_Sheet_${paddedNum}.jpg`,
          aspectPreset: effectiveAspect,
          gridPreset: effectiveGrid,
          fitMode: effectiveFit,
          autoPackRows: false,
        });
        pageNum++;
      }
    } else {
      let cursor = 0;
      let pageNum = 1;

      while (cursor < catPhotos.length) {
        const slideKey = `${catId}_sheet_${pageNum}`;
        const override =
          !applyGridGlobally ||
          !applyAspectGlobally ||
          slideOverrides[slideKey]?.gridPreset ||
          slideOverrides[slideKey]?.aspectPreset
            ? slideOverrides[slideKey]
            : undefined;
        const effectiveGrid = override?.gridPreset || gridPreset;
        const effectiveAspect = override?.aspectPreset || defaultAspectPreset;
        const effectiveFit = override?.fitMode || defaultFitMode;
        const perSheet = Math.max(1, effectiveGrid.perSheet);

        const slice = catPhotos.slice(cursor, cursor + perSheet);
        cursor += perSheet;

        const paddedNum = String(pageNum).padStart(2, '0');
        catPages.push({
          slideKey,
          categoryId: catId,
          categoryName: catName,
          categoryColor: catColor,
          pageNumber: pageNum,
          totalPages: 1,
          photos: slice,
          outputFilename: `${filenamePrefix}_Sheet_${paddedNum}.jpg`,
          aspectPreset: effectiveAspect,
          gridPreset: effectiveGrid,
          fitMode: effectiveFit,
          autoPackRows: override?.autoPackRows,
        });
        pageNum++;
      }
    }

    const totalPages = catPages.length;
    for (const pg of catPages) {
      pg.totalPages = totalPages;
      pages.push(pg);
    }
  };

  for (const cat of targetCategories) {
    const catPhotos = photos.filter((p) => !p.rejected && p.categoryIds.includes(cat.id));
    if (catPhotos.length === 0) continue;
    const safeCatName = cat.name.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_') || 'Category';
    chunkCategoryPhotos(cat.id, cat.name, cat.color, catPhotos, safeCatName);
  }

  if (includeAllPhotosSheet) {
    const activePhotos = photos.filter((p) => !p.rejected);
    if (activePhotos.length > 0) {
      chunkCategoryPhotos(
        '__ALL_PHOTOS__',
        'All Catalog Photos',
        '#F59E0B',
        activePhotos,
        'All_Catalog'
      );
    }
  }

  return pages;
}

/**
 * Returns true if the category name contains `(c)` or `(C)` in parentheses (e.g. "Selected (c)", "چاپ (c)").
 * Categories with `(c)` in their name are treated as Copy-Only during disk organization (keeping the original file).
 */
export function isCopyOnlyCategoryName(categoryName: string): boolean {
  return /(?:\(|（)\s*c\s*(?:\)|）)/i.test(categoryName || '');
}

/**
 * Generates the automated RAW/JPEG file organization & rename plan across target categories.
 * Supports:
 * - Per-tag checkbox inclusion (`tagConfigs[catId].enabled`)
 * - Per-tag Move vs Copy mode (`tagConfigs[catId].mode = 'move' | 'copy'`)
 * - Per-tag custom name override (`tagConfigs[catId].customName`)
 * - Combinable operations:
 *   1. `enableFolderTransfer`: Move/Copy into tag subfolders
 *   2. `enableRename`: Rename files according to tag name with sequential numbering (`'prefix'` or `'replace'`)
 */
export function buildOrganizerTransferPlan(
  photos: PhotoAsset[],
  categories: Category[],
  selectedCategoryIds: string[],
  mode: OrganizerMode = 'smart',
  options?: OrganizerPlanOptions
): OrganizerFileTask[] {
  const enableFolderTransfer = options?.enableFolderTransfer ?? true;
  const enableRename = options?.enableRename ?? false;
  const renameMode = options?.renameMode ?? 'prefix';
  const tagConfigs = options?.tagConfigs;

  if (!enableFolderTransfer && !enableRename) {
    return [];
  }

  const targetCategoryMap = new Map<
    string,
    {
      category: Category;
      effectiveName: string;
      tagMode: 'move' | 'copy';
    }
  >();

  if (tagConfigs) {
    for (const c of categories) {
      const cfg = tagConfigs[c.id];
      if (!cfg || !cfg.enabled) continue;
      const effectiveName = (cfg.customName || '').trim() || c.name.trim() || 'Untitled';
      targetCategoryMap.set(c.id, {
        category: c,
        effectiveName,
        tagMode: cfg.mode,
      });
    }
  } else {
    const targetCategories =
      selectedCategoryIds.length > 0
        ? categories.filter((c) => selectedCategoryIds.includes(c.id))
        : categories;

    for (const c of targetCategories) {
      const isCopy = mode === 'copy' || (mode === 'smart' && isCopyOnlyCategoryName(c.name));
      targetCategoryMap.set(c.id, {
        category: c,
        effectiveName: c.name.trim() || 'Untitled',
        tagMode: isCopy ? 'copy' : 'move',
      });
    }
  }

  const categoryPhotoCounter = new Map<string, number>();
  const tasks: OrganizerFileTask[] = [];

  for (const photo of photos) {
    if (photo.rejected) continue;
    const matchingEntries = photo.categoryIds
      .map((id) => targetCategoryMap.get(id))
      .filter(
        (
          entry
        ): entry is {
          category: Category;
          effectiveName: string;
          tagMode: 'move' | 'copy';
        } => Boolean(entry)
      );

    if (matchingEntries.length === 0) continue;

    // Increment per-category sequence number once per photo so paired RAW + JPG share the exact same number
    const seqByCategoryId = new Map<string, number>();
    for (const entry of matchingEntries) {
      const nextSeq = (categoryPhotoCounter.get(entry.category.id) || 0) + 1;
      categoryPhotoCounter.set(entry.category.id, nextSeq);
      seqByCategoryId.set(entry.category.id, nextSeq);
    }

    const folderNames = matchingEntries.map((e) => e.effectiveName);
    const moveFolders = matchingEntries
      .filter((e) => e.tagMode === 'move')
      .map((e) => e.effectiveName);
    const copyOnlyFolders = matchingEntries
      .filter((e) => e.tagMode === 'copy')
      .map((e) => e.effectiveName);

    const shouldDeleteOriginal = moveFolders.length > 0;
    const effectiveTaskMode: OrganizerMode = shouldDeleteOriginal ? 'move' : 'copy';

    const buildOutputsForExtension = (
      sourceFilename: string,
      ext: string
    ): OrganizerTargetOutput[] => {
      return matchingEntries.map((entry) => {
        const seq = seqByCategoryId.get(entry.category.id) || 1;
        const seqPadded = String(seq).padStart(3, '0');
        const safeTagLabel =
          entry.effectiveName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Tag';

        let outputFilename = sourceFilename;
        if (enableRename) {
          if (renameMode === 'prefix') {
            outputFilename = `${safeTagLabel}_${seqPadded}_${photo.basename}.${ext}`;
          } else {
            outputFilename = `${safeTagLabel}_${seqPadded}.${ext}`;
          }
        }

        return {
          categoryId: entry.category.id,
          categoryName: entry.effectiveName,
          folderName: enableFolderTransfer ? entry.effectiveName : null,
          outputFilename,
          mode: entry.tagMode,
        };
      });
    };

    // If asset has a Camera RAW file (.CR3, .CR2, .ARW, .NEF, .RAF, .DNG, .ORF, .RW2, .PEF, etc.)
    if (
      photo.nefFilename ||
      photo.format === 'RAW' ||
      photo.format === 'NEF' ||
      photo.format === 'RAW+JPG'
    ) {
      const fallbackExt =
        photo.rawExtension ||
        (photo.nefFilename ? photo.nefFilename.split('.').pop() : undefined) ||
        'RAW';
      const srcName = photo.nefFilename || `${photo.basename}.${fallbackExt}`;
      tasks.push({
        photoId: photo.id,
        basename: photo.basename,
        sourceFilename: srcName,
        fileType: 'NEF',
        fileObj: photo.nefFile,
        fileHandle: photo.nefHandle,
        targetFolders: folderNames,
        moveFolders,
        copyOnlyFolders,
        outputs: buildOutputsForExtension(srcName, fallbackExt),
        mode: effectiveTaskMode,
        deleteOriginalAfterCopies: shouldDeleteOriginal,
        byteSize: photo.nefFile?.size || Math.round(photo.fileSize * 0.8),
      });
    }

    // If asset also has a paired or standalone .JPG file
    if (photo.jpgFilename || photo.format === 'JPG' || photo.format === 'RAW+JPG') {
      const jpgExt =
        (photo.jpgFilename ? photo.jpgFilename.split('.').pop() : undefined) || 'JPG';
      const srcName = photo.jpgFilename || `${photo.basename}.${jpgExt}`;
      tasks.push({
        photoId: photo.id,
        basename: photo.basename,
        sourceFilename: srcName,
        fileType: 'JPG',
        fileObj: photo.jpgFile,
        fileHandle: photo.jpgHandle,
        targetFolders: folderNames,
        moveFolders,
        copyOnlyFolders,
        outputs: buildOutputsForExtension(srcName, jpgExt),
        mode: effectiveTaskMode,
        deleteOriginalAfterCopies: shouldDeleteOriginal,
        byteSize: photo.jpgFile?.size || Math.round(photo.fileSize * 0.2),
      });
    }
  }

  return tasks;
}

/**
 * Deletes one or more photos from the catalog by ID and calculates the next focused photo ID
 * in the visible filtered list so the studio workflow continues without losing position.
 */
export function deletePhotosFromCatalog(
  allPhotos: PhotoAsset[],
  visiblePhotos: PhotoAsset[],
  targetPhotoIds: Set<string> | string[]
): {
  remainingPhotos: PhotoAsset[];
  deletedPhotos: PhotoAsset[];
  nextFocusedId: string | null;
} {
  const idSet = targetPhotoIds instanceof Set ? targetPhotoIds : new Set(targetPhotoIds);
  if (idSet.size === 0) {
    return {
      remainingPhotos: allPhotos,
      deletedPhotos: [],
      nextFocusedId: visiblePhotos[0]?.id || null,
    };
  }

  const deletedPhotos = allPhotos.filter((p) => idSet.has(p.id));
  const remainingPhotos = allPhotos.filter((p) => !idSet.has(p.id));

  // Find the first deleted photo's position in visiblePhotos to pick the nearest surviving neighbor
  let firstDeletedVisibleIdx = -1;
  for (let i = 0; i < visiblePhotos.length; i++) {
    if (idSet.has(visiblePhotos[i].id)) {
      firstDeletedVisibleIdx = i;
      break;
    }
  }

  const remainingVisible = visiblePhotos.filter((p) => !idSet.has(p.id));
  let nextFocusedId: string | null = null;
  if (remainingVisible.length > 0) {
    const clampedIdx =
      firstDeletedVisibleIdx >= 0
        ? Math.min(firstDeletedVisibleIdx, remainingVisible.length - 1)
        : 0;
    nextFocusedId = remainingVisible[clampedIdx].id;
  }

  return {
    remainingPhotos,
    deletedPhotos,
    nextFocusedId,
  };
}

/**
 * Reorders categories by moving the item at `fromIndex` to `toIndex`.
 * Used when dragging and dropping tags in the sidebar so frequently used tags move to the top (and get top quick-keys 1..9).
 */
export function reorderCategories(
  categories: Category[],
  fromIndex: number,
  toIndex: number
): Category[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= categories.length ||
    toIndex >= categories.length
  ) {
    return categories;
  }
  const next = [...categories];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Toggles export selection for a slide in the Contact Sheet Studio, with full Shift+Click range select/deselect support.
 */
export function toggleSlideExportSelection(
  allSlideKeys: string[],
  currentSelectedKeys: Set<string>,
  clickedIndex: number,
  anchorIndex: number | null,
  shiftKey: boolean
): {
  nextSelectedKeys: Set<string>;
  nextAnchorIndex: number;
} {
  if (clickedIndex < 0 || clickedIndex >= allSlideKeys.length) {
    return {
      nextSelectedKeys: new Set(currentSelectedKeys),
      nextAnchorIndex: anchorIndex ?? 0,
    };
  }
  const clickedKey = allSlideKeys[clickedIndex];
  const shouldSelect = !currentSelectedKeys.has(clickedKey);
  const nextSelectedKeys = new Set(currentSelectedKeys);

  if (
    shiftKey &&
    anchorIndex !== null &&
    anchorIndex >= 0 &&
    anchorIndex < allSlideKeys.length
  ) {
    const start = Math.min(anchorIndex, clickedIndex);
    const end = Math.max(anchorIndex, clickedIndex);
    for (let i = start; i <= end; i++) {
      const k = allSlideKeys[i];
      if (shouldSelect) {
        nextSelectedKeys.add(k);
      } else {
        nextSelectedKeys.delete(k);
      }
    }
  } else {
    if (shouldSelect) {
      nextSelectedKeys.add(clickedKey);
    } else {
      nextSelectedKeys.delete(clickedKey);
    }
  }

  return {
    nextSelectedKeys,
    nextAnchorIndex: clickedIndex,
  };
}

export type PhotoOrientationType = 'portrait' | 'landscape' | 'square';

const realPhotoBaseDimensions = new Map<string, { width: number; height: number }>();

/**
 * Registers the actual decoded pixel dimensions (before user 90°/270° rotation) of a photo
 * from createImageBitmap / HTMLImageElement so Smart Grid always knows the 100% real visual orientation.
 */
export function registerPhotoBaseDimensions(
  photoId: string,
  width: number,
  height: number
): void {
  if (photoId && width > 0 && height > 0) {
    realPhotoBaseDimensions.set(photoId, { width, height });
  }
}

export function getRegisteredPhotoBaseDimensions(
  photoId: string
): { width: number; height: number } | undefined {
  return realPhotoBaseDimensions.get(photoId);
}

/**
 * Computes the effective width, height, aspect ratio (W/H), and orientation class ('portrait' | 'landscape' | 'square')
 * for a photo, taking its real decoded dimensions (if available) and current 90°/270° rotation into account.
 */
export function getPhotoOrientationInfo(photo: PhotoAsset): {
  width: number;
  height: number;
  ratio: number;
  orientation: PhotoOrientationType;
} {
  let w = 6000;
  let h = 4000;

  const realDims = realPhotoBaseDimensions.get(photo.id);
  if (realDims && realDims.width > 0 && realDims.height > 0) {
    w = realDims.width;
    h = realDims.height;
  } else {
    const dims = photo.exif?.dimensions || '';
    const m = dims.match(/(\d+)\s*[×xX*]\s*(\d+)/);
    if (m) {
      const pw = parseInt(m[1], 10);
      const ph = parseInt(m[2], 10);
      if (pw > 0 && ph > 0) {
        w = pw;
        h = ph;
      }
    } else if (photo.sampleSeed !== undefined && photo.sampleSeed % 3 === 0) {
      w = 4000;
      h = 6000;
    }
  }

  const rot = (((photo.rotation || 0) % 360) + 360) % 360;
  const isRotated90 = rot === 90 || rot === 270;
  const effW = isRotated90 ? h : w;
  const effH = isRotated90 ? w : h;
  const ratio = effW / Math.max(1, effH);

  let orientation: PhotoOrientationType = 'square';
  if (ratio < 0.94) {
    orientation = 'portrait';
  } else if (ratio > 1.06) {
    orientation = 'landscape';
  }

  return { width: effW, height: effH, ratio, orientation };
}

/**
 * Finds the optimal Canvas Aspect Ratio Preset AND Grid Matrix Preset for a given list of photos on a slide
 * based on both the photo count and whether the photos are Vertical (Portrait), Horizontal (Landscape), or Square,
 * ensuring every cell's orientation matches the photos' orientation and zero empty slots remain.
 */
export function findOptimalSmartLayoutForPhotos(photos: PhotoAsset[]): {
  aspectPreset: AspectRatioPreset;
  gridPreset: GridPreset;
  autoPackRows: boolean;
} {
  const count = Math.max(1, photos.length);
  const infos =
    photos.length > 0
      ? photos.map((p) => getPhotoOrientationInfo(p))
      : [{ width: 4000, height: 6000, ratio: 0.67, orientation: 'portrait' as const }];

  let portraitCount = 0;
  let landscapeCount = 0;
  let squareCount = 0;
  let sumRatio = 0;

  for (const inf of infos) {
    sumRatio += inf.ratio;
    if (inf.orientation === 'portrait') portraitCount++;
    else if (inf.orientation === 'landscape') landscapeCount++;
    else squareCount++;
  }

  const avgPhotoRatio = sumRatio / Math.max(1, infos.length);
  const isPortrait =
    portraitCount > landscapeCount ||
    (portraitCount === landscapeCount && avgPhotoRatio < 0.96);
  const isLandscape =
    !isPortrait && (landscapeCount > squareCount || avgPhotoRatio > 1.04);

  const aspect4x5 = ASPECT_RATIO_PRESETS.find((a) => a.id === '4:5')!;
  const aspect5x4 = ASPECT_RATIO_PRESETS.find((a) => a.id === '5:4')!;
  const aspect1x1 = ASPECT_RATIO_PRESETS.find((a) => a.id === '1:1')!;
  const aspect16x9 = ASPECT_RATIO_PRESETS.find((a) => a.id === '16:9')!;
  const aspect9x16 = ASPECT_RATIO_PRESETS.find((a) => a.id === '9:16')!;

  const makeGrid = (cols: number, rows: number, autoPackRows: boolean): GridPreset => {
    const std = !autoPackRows
      ? GRID_PRESETS.find((g) => g.cols === cols && g.rows === rows)
      : undefined;
    if (std) return std;
    return {
      id: 'custom',
      label: `${cols}×${rows} Smart (${count})`,
      cols,
      rows,
      perSheet: autoPackRows ? count : cols * rows,
    };
  };

  // 1. VERTICAL (PORTRAIT) PHOTOS — Every cell must be vertical (cellW < cellH) & canvas + matrix paired
  if (isPortrait) {
    if (count === 1) {
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(1, 1, false),
        autoPackRows: false,
      };
    }
    if (count === 2) {
      // 2 vertical photos side-by-side (2 cols × 1 row) on a 5:4 Landscape canvas -> each cell is 1500×2400 (0.625 vertical!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(2, 1, false),
        autoPackRows: false,
      };
    }
    if (count === 3) {
      // 3 vertical photos side-by-side (3 cols × 1 row) on a 16:9 Landscape canvas -> each cell is 1280×2160 (0.593 vertical!)
      return {
        aspectPreset: aspect16x9,
        gridPreset: makeGrid(3, 1, false),
        autoPackRows: false,
      };
    }
    if (count === 4) {
      // 2×2 matrix on a 4:5 Portrait canvas -> each cell is 1200×1500 (0.80 vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(2, 2, false),
        autoPackRows: false,
      };
    }
    if (count === 5) {
      // 3×2 Auto-Pack (Row 1: 3 vertical cells 800×1500, Row 2: 2 vertical cells 1200×1500) on 4:5 Portrait canvas
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(3, 2, true),
        autoPackRows: true,
      };
    }
    if (count === 6) {
      // 3×2 matrix (3 cols × 2 rows) on 4:5 Portrait canvas -> each cell is 800×1500 (vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(3, 2, false),
        autoPackRows: false,
      };
    }
    if (count === 7) {
      // 4×2 Auto-Pack (Row 1: 4 vertical cells, Row 2: 3 vertical cells) on 4:5 Portrait canvas
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(4, 2, true),
        autoPackRows: true,
      };
    }
    if (count === 8) {
      // 4×2 matrix (4 cols × 2 rows) on 5:4 Landscape canvas -> each cell is 750×1200 (0.625 vertical!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(4, 2, false),
        autoPackRows: false,
      };
    }
    if (count === 9) {
      // 3×3 matrix on 4:5 Portrait canvas -> each cell is 800×1000 (0.80 vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(3, 3, false),
        autoPackRows: false,
      };
    }
    if (count === 10 || count === 11) {
      // 4×3 Auto-Pack (4 cols × 3 rows) on 4:5 Portrait canvas -> all cells are 600×1000 or 800×1000 (vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(4, 3, true),
        autoPackRows: true,
      };
    }
    if (count === 12) {
      // 4×3 matrix (4 cols × 3 rows) on 4:5 Portrait canvas -> each cell is 600×1000 (0.60 vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(4, 3, false),
        autoPackRows: false,
      };
    }
    if (count === 16) {
      // 4×4 matrix on 4:5 Portrait canvas -> each cell is 600×750 (0.80 vertical!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(4, 4, false),
        autoPackRows: false,
      };
    }
    const cols = Math.ceil(Math.sqrt(count * 1.25));
    const rows = Math.max(1, Math.ceil(count / cols));
    const autoPack = count !== cols * rows;
    return {
      aspectPreset: aspect4x5,
      gridPreset: makeGrid(cols, rows, autoPack),
      autoPackRows: autoPack,
    };
  }

  // 2. HORIZONTAL (LANDSCAPE) PHOTOS — Every cell must be horizontal (cellW > cellH) & canvas + matrix paired
  if (isLandscape) {
    if (count === 1) {
      return {
        aspectPreset: avgPhotoRatio >= 1.68 ? aspect16x9 : aspect5x4,
        gridPreset: makeGrid(1, 1, false),
        autoPackRows: false,
      };
    }
    if (count === 2) {
      // 2 horizontal photos stacked vertically (1 col × 2 rows) on a 4:5 Portrait canvas -> each cell is 2400×1500 (1.60 horizontal!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(1, 2, false),
        autoPackRows: false,
      };
    }
    if (count === 3) {
      // 3 horizontal photos stacked vertically (1 col × 3 rows) on a 9:16 Vertical canvas -> each cell is 2160×1280 (1.68 horizontal!)
      return {
        aspectPreset: aspect9x16,
        gridPreset: makeGrid(1, 3, false),
        autoPackRows: false,
      };
    }
    if (count === 4) {
      // 2×2 matrix on a 5:4 Landscape canvas -> each cell is 1500×1200 (1.25 horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(2, 2, false),
        autoPackRows: false,
      };
    }
    if (count === 5) {
      // 2×3 Auto-Pack (Rows 1–2: 2 horizontal cells 1500×800, Row 3: 1 horizontal cell) on 5:4 Landscape canvas
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(2, 3, true),
        autoPackRows: true,
      };
    }
    if (count === 6) {
      // 2×3 matrix (2 cols × 3 rows) on 5:4 Landscape canvas -> each cell is 1500×800 (1.875 horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(2, 3, false),
        autoPackRows: false,
      };
    }
    if (count === 7) {
      // 3×3 Auto-Pack on 5:4 Landscape canvas -> Row 1 has 3 horizontal cells (1000×800), Rows 2–3 have 2 horizontal cells (1500×800)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(3, 3, true),
        autoPackRows: true,
      };
    }
    if (count === 8) {
      // 2×4 matrix (2 cols × 4 rows) on 4:5 Portrait canvas -> each cell is 1200×750 (1.60 horizontal!)
      return {
        aspectPreset: aspect4x5,
        gridPreset: makeGrid(2, 4, false),
        autoPackRows: false,
      };
    }
    if (count === 9) {
      // 3×3 matrix on 5:4 Landscape canvas -> each cell is 1000×800 (1.25 horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(3, 3, false),
        autoPackRows: false,
      };
    }
    if (count === 10 || count === 11) {
      // 3×4 Auto-Pack (3 cols × 4 rows) on 5:4 Landscape canvas -> all cells are 1000×600 or 1500×600 (horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(3, 4, true),
        autoPackRows: true,
      };
    }
    if (count === 12) {
      // 3×4 matrix (3 cols × 4 rows) on 5:4 Landscape canvas -> each cell is 1000×600 (1.67 horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(3, 4, false),
        autoPackRows: false,
      };
    }
    if (count === 16) {
      // 4×4 matrix on 5:4 Landscape canvas -> each cell is 750×600 (1.25 horizontal!)
      return {
        aspectPreset: aspect5x4,
        gridPreset: makeGrid(4, 4, false),
        autoPackRows: false,
      };
    }
    const rows = Math.ceil(Math.sqrt(count * 1.25));
    const cols = Math.max(1, Math.ceil(count / rows));
    const autoPack = count !== cols * rows;
    return {
      aspectPreset: aspect5x4,
      gridPreset: makeGrid(cols, rows, autoPack),
      autoPackRows: autoPack,
    };
  }

  // 3. SQUARE PHOTOS (1:1)
  const side = Math.ceil(Math.sqrt(count));
  const rows = Math.max(1, Math.ceil(count / side));
  const autoPack = count !== side * rows;
  return {
    aspectPreset: aspect1x1,
    gridPreset: makeGrid(side, rows, autoPack),
    autoPackRows: autoPack,
  };
}

/**
 * 1. Smart Grid — Single-Slide Mode:
 * - Keeps photos with the dominant aspect/orientation in `targetSlide`.
 * - Moves any mismatched-orientation photos from `targetSlide` to the nearest adjacent slide (previous or next).
 * - If `magnetEnabled === true`, pulls matching-orientation photos from immediately adjacent slides into `targetSlide` (up to `maxPhotosPerSlide`).
 * - Applies the optimal Grid Matrix and Aspect Ratio to `targetSlide` (and any modified adjacent slide).
 */
export function applySmartGridSingleSlide(
  targetSlide: ContactSheetPage,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>,
  magnetEnabled = true,
  maxPhotosPerSlide = 9
): {
  nextOverrides: Record<string, ContactSheetSlideOverride>;
  optimalAspect: AspectRatioPreset;
  optimalGrid: GridPreset;
} {
  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };
  const safeMax = Math.max(1, Math.min(25, Number(maxPhotosPerSlide) || 9));

  const catId = targetSlide.categoryId;
  const catPages = allPages.filter((pg) => pg.categoryId === catId);
  const targetIdx = catPages.findIndex((pg) => pg.slideKey === targetSlide.slideKey);

  if (targetIdx === -1 || targetSlide.photos.length === 0) {
    const opt = findOptimalSmartLayoutForPhotos(targetSlide.photos);
    nextOverrides[targetSlide.slideKey] = {
      ...nextOverrides[targetSlide.slideKey],
      aspectPreset: opt.aspectPreset,
      gridPreset: opt.gridPreset,
      autoPackRows: opt.autoPackRows,
    };
    return {
      nextOverrides,
      optimalAspect: opt.aspectPreset,
      optimalGrid: opt.gridPreset,
    };
  }

  // Snapshot mutable photo lists for all slides of this category
  const slidePhotoLists: PhotoAsset[][] = catPages.map((pg) => [...pg.photos]);
  const touchedSlideIndices = new Set<number>([targetIdx]);

  // Determine dominant orientation in targetSlide
  const currentList = slidePhotoLists[targetIdx];
  const counts: Record<PhotoOrientationType, number> = {
    portrait: 0,
    landscape: 0,
    square: 0,
  };
  for (const p of currentList) {
    counts[getPhotoOrientationInfo(p).orientation]++;
  }
  const firstOrientation = getPhotoOrientationInfo(currentList[0]).orientation;
  let dominantOrientation: PhotoOrientationType = firstOrientation;
  let maxCount = counts[firstOrientation];
  for (const cand of ['portrait', 'landscape', 'square'] as PhotoOrientationType[]) {
    if (counts[cand] > maxCount) {
      maxCount = counts[cand];
      dominantOrientation = cand;
    }
  }

  // Separate matching vs mismatched photos in targetSlide
  const matchingInTarget = currentList.filter(
    (p) => getPhotoOrientationInfo(p).orientation === dominantOrientation
  );
  const mismatchedInTarget = currentList.filter(
    (p) => getPhotoOrientationInfo(p).orientation !== dominantOrientation
  );

  const activeTargetIdx = targetIdx;

  // Move mismatched photos to nearest adjacent slide (prev or next)
  if (mismatchedInTarget.length > 0 && matchingInTarget.length > 0) {
    slidePhotoLists[activeTargetIdx] = matchingInTarget;

    const hasNext = activeTargetIdx + 1 < slidePhotoLists.length;
    const hasPrev = activeTargetIdx - 1 >= 0;

    if (hasNext && hasPrev) {
      const prevOrient =
        slidePhotoLists[activeTargetIdx - 1][0]
          ? getPhotoOrientationInfo(slidePhotoLists[activeTargetIdx - 1][0]).orientation
          : null;
      const mismatchOrient = getPhotoOrientationInfo(mismatchedInTarget[0]).orientation;
      if (prevOrient === mismatchOrient) {
        slidePhotoLists[activeTargetIdx - 1].push(...mismatchedInTarget);
        touchedSlideIndices.add(activeTargetIdx - 1);
      } else {
        slidePhotoLists[activeTargetIdx + 1].unshift(...mismatchedInTarget);
        touchedSlideIndices.add(activeTargetIdx + 1);
      }
    } else if (hasNext) {
      slidePhotoLists[activeTargetIdx + 1].unshift(...mismatchedInTarget);
      touchedSlideIndices.add(activeTargetIdx + 1);
    } else if (hasPrev) {
      slidePhotoLists[activeTargetIdx - 1].push(...mismatchedInTarget);
      touchedSlideIndices.add(activeTargetIdx - 1);
    } else {
      slidePhotoLists.push([...mismatchedInTarget]);
      touchedSlideIndices.add(slidePhotoLists.length - 1);
    }
  }

  // If targetSlide still has more than safeMax photos, move excess to next slide
  if (slidePhotoLists[activeTargetIdx].length > safeMax) {
    const excess = slidePhotoLists[activeTargetIdx].slice(safeMax);
    slidePhotoLists[activeTargetIdx] = slidePhotoLists[activeTargetIdx].slice(0, safeMax);
    if (activeTargetIdx + 1 < slidePhotoLists.length) {
      slidePhotoLists[activeTargetIdx + 1].unshift(...excess);
      touchedSlideIndices.add(activeTargetIdx + 1);
    } else {
      slidePhotoLists.push(excess);
      touchedSlideIndices.add(slidePhotoLists.length - 1);
    }
  }

  // Magnet Mode: Pull photos with matching orientation from immediately adjacent slides into targetSlide
  if (magnetEnabled && slidePhotoLists[activeTargetIdx].length < safeMax) {
    const pullFromNeighbor = (neighborIdx: number) => {
      if (neighborIdx < 0 || neighborIdx >= slidePhotoLists.length) return;
      const neighbor = slidePhotoLists[neighborIdx];
      const keptInNeighbor: PhotoAsset[] = [];
      let pulledAny = false;

      for (const p of neighbor) {
        if (
          slidePhotoLists[activeTargetIdx].length < safeMax &&
          getPhotoOrientationInfo(p).orientation === dominantOrientation
        ) {
          slidePhotoLists[activeTargetIdx].push(p);
          pulledAny = true;
        } else {
          keptInNeighbor.push(p);
        }
      }

      if (pulledAny) {
        slidePhotoLists[neighborIdx] = keptInNeighbor;
        touchedSlideIndices.add(neighborIdx);
      }
    };

    pullFromNeighbor(activeTargetIdx + 1);
    if (slidePhotoLists[activeTargetIdx].length < safeMax) {
      pullFromNeighbor(activeTargetIdx - 1);
    }
  }

  // Remove old slide overrides for this category and rebuild non-empty slides
  const oldSnapshot = { ...nextOverrides };
  for (const k of Object.keys(nextOverrides)) {
    if (k.startsWith(`${catId}_sheet_`)) {
      delete nextOverrides[k];
    }
  }

  let pageNum = 1;
  let targetOptimal = findOptimalSmartLayoutForPhotos(slidePhotoLists[activeTargetIdx]);

  for (let i = 0; i < slidePhotoLists.length; i++) {
    const list = slidePhotoLists[i];
    if (list.length === 0) continue;

    const slideKey = `${catId}_sheet_${pageNum}`;
    const oldKey = catPages[i]?.slideKey || slideKey;
    const prevOv = oldSnapshot[oldKey];

    if (touchedSlideIndices.has(i)) {
      const opt = findOptimalSmartLayoutForPhotos(list);
      if (i === activeTargetIdx) {
        targetOptimal = opt;
      }
      nextOverrides[slideKey] = {
        ...prevOv,
        photoIds: list.map((p) => p.id),
        aspectPreset: opt.aspectPreset,
        gridPreset: opt.gridPreset,
        autoPackRows: opt.autoPackRows,
      };
    } else {
      nextOverrides[slideKey] = {
        ...prevOv,
        photoIds: list.map((p) => p.id),
        aspectPreset: prevOv?.aspectPreset || catPages[i]?.aspectPreset,
        gridPreset: prevOv?.gridPreset || catPages[i]?.gridPreset,
        autoPackRows: prevOv?.autoPackRows ?? catPages[i]?.autoPackRows,
      };
    }
    pageNum++;
  }

  return {
    nextOverrides,
    optimalAspect: targetOptimal.aspectPreset,
    optimalGrid: targetOptimal.gridPreset,
  };
}

/**
 * 2. Smart Grid — Global Mode (All Slides):
 * Groups consecutive photos with the same orientation/aspect ratio into organized slides
 * of at most `maxPhotosPerSlide` photos, and assigns each slide its optimal Grid Matrix and Aspect Ratio.
 */
export function applySmartGridGlobal(
  allPages: ContactSheetPage[],
  maxPhotosPerSlide = 9
): {
  nextOverrides: Record<string, ContactSheetSlideOverride>;
  firstOptimalAspect?: AspectRatioPreset;
  firstOptimalGrid?: GridPreset;
} {
  const safeMax = Math.max(1, Math.min(25, Number(maxPhotosPerSlide) || 9));
  const nextOverrides: Record<string, ContactSheetSlideOverride> = {};

  // Group existing pages by categoryId while preserving category order and photo order
  const categoryIdsInOrder: string[] = [];
  const photosByCategory = new Map<string, PhotoAsset[]>();

  for (const pg of allPages) {
    if (!photosByCategory.has(pg.categoryId)) {
      categoryIdsInOrder.push(pg.categoryId);
      photosByCategory.set(pg.categoryId, []);
    }
    const bucket = photosByCategory.get(pg.categoryId)!;
    for (const p of pg.photos) {
      if (!bucket.some((existing) => existing.id === p.id)) {
        bucket.push(p);
      }
    }
  }

  let firstOptimalAspect: AspectRatioPreset | undefined;
  let firstOptimalGrid: GridPreset | undefined;

  for (const catId of categoryIdsInOrder) {
    const orderedPhotos = photosByCategory.get(catId) || [];
    if (orderedPhotos.length === 0) continue;

    // Group consecutive photos with the same orientation into contiguous runs
    const runs: PhotoAsset[][] = [];
    for (const photo of orderedPhotos) {
      const orient = getPhotoOrientationInfo(photo).orientation;
      const lastRun = runs[runs.length - 1];
      if (
        lastRun &&
        lastRun.length > 0 &&
        getPhotoOrientationInfo(lastRun[0]).orientation === orient
      ) {
        lastRun.push(photo);
      } else {
        runs.push([photo]);
      }
    }

    let pageNum = 1;
    for (const run of runs) {
      let cursor = 0;
      while (cursor < run.length) {
        const slice = run.slice(cursor, cursor + safeMax);
        cursor += safeMax;

        const opt = findOptimalSmartLayoutForPhotos(slice);
        if (!firstOptimalAspect) {
          firstOptimalAspect = opt.aspectPreset;
          firstOptimalGrid = opt.gridPreset;
        }

        const slideKey = `${catId}_sheet_${pageNum}`;
        nextOverrides[slideKey] = {
          photoIds: slice.map((p) => p.id),
          aspectPreset: opt.aspectPreset,
          gridPreset: opt.gridPreset,
          autoPackRows: opt.autoPackRows,
          fitMode: 'cover',
        };
        pageNum++;
      }
    }
  }

  return {
    nextOverrides,
    firstOptimalAspect,
    firstOptimalGrid,
  };
}

/**
 * Removes multiple selected cell indices (`removedCellIndices`) from `currentSlide` (e.g. when pressing Delete after Ctrl+Click selection):
 * - Snapshots all slides of that category into `slideOverrides` so subsequent slides are not pulled into `currentSlide`.
 * - Removes all selected cell indices, shifting surviving photos forward.
 * - If 2 or more empty slots now exist on `currentSlide` (and at least 1 photo remains), auto-converts `currentSlide` to the optimal gapless grid.
 * - If all photos in `currentSlide` were deleted and other slides exist in the category, removes the empty slide and re-numbers remaining category slides.
 */
export function removeMultiplePhotosFromSlideOverride(
  currentSlide: ContactSheetPage,
  removedCellIndices: number[] | Set<number>,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>,
  fallbackGrid: GridPreset,
  isLandscapeCanvas = false
): Record<string, ContactSheetSlideOverride> {
  const indexSet =
    removedCellIndices instanceof Set
      ? removedCellIndices
      : new Set(removedCellIndices);
  if (indexSet.size === 0) return existingOverrides;

  if (indexSet.size === 1) {
    const [onlyIdx] = Array.from(indexSet);
    return removePhotoFromSlideOverride(
      currentSlide,
      onlyIdx,
      allPages,
      existingOverrides,
      fallbackGrid,
      isLandscapeCanvas
    );
  }

  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };
  const catId = currentSlide.categoryId;
  const categorySlides = allPages.filter((pg) => pg.categoryId === catId);

  for (const pg of categorySlides) {
    if (!nextOverrides[pg.slideKey]?.photoIds) {
      nextOverrides[pg.slideKey] = {
        ...nextOverrides[pg.slideKey],
        photoIds: pg.photos.map((p) => p.id),
      };
    }
  }

  const currentIds = [
    ...(nextOverrides[currentSlide.slideKey]?.photoIds ||
      currentSlide.photos.map((p) => p.id)),
  ];
  const remainingIds = currentIds.filter((_, idx) => !indexSet.has(idx));

  // If all photos in this slide were deleted and there are other slides in the category, drop this empty slide and re-index
  if (remainingIds.length === 0 && categorySlides.length > 1) {
    const survivingSlides = categorySlides.filter(
      (pg) => pg.slideKey !== currentSlide.slideKey
    );
    const oldSnapshot = { ...nextOverrides };
    for (const k of Object.keys(nextOverrides)) {
      if (k.startsWith(`${catId}_sheet_`)) {
        delete nextOverrides[k];
      }
    }
    survivingSlides.forEach((pg, idx) => {
      const newKey = `${catId}_sheet_${idx + 1}`;
      const prevOv = oldSnapshot[pg.slideKey];
      nextOverrides[newKey] = {
        ...prevOv,
        photoIds: prevOv?.photoIds || pg.photos.map((p) => p.id),
      };
    });
    return nextOverrides;
  }

  const activeGrid =
    nextOverrides[currentSlide.slideKey]?.gridPreset ||
    currentSlide.gridPreset ||
    fallbackGrid;
  const currentCapacity = Math.max(1, activeGrid.perSheet);
  const emptySlotsCount = currentCapacity - remainingIds.length;

  if (emptySlotsCount >= 2 && remainingIds.length >= 1) {
    const optimal = findOptimalGridPresetForCount(
      remainingIds.length,
      isLandscapeCanvas
    );
    nextOverrides[currentSlide.slideKey] = {
      ...nextOverrides[currentSlide.slideKey],
      photoIds: remainingIds,
      gridPreset: optimal.gridPreset,
      autoPackRows: optimal.autoPackRows,
    };
  } else {
    nextOverrides[currentSlide.slideKey] = {
      ...nextOverrides[currentSlide.slideKey],
      photoIds: remainingIds,
    };
  }

  return nextOverrides;
}

/**
 * 3. Smart Grid — Selected Cells Mode:
 * Extracts the selected cell indices (`selectedCellIndices`) from `sourceSlide` and builds a dedicated
 * Smart Grid slide with its own optimal Canvas Aspect Ratio and Grid Matrix right after `sourceSlide`
 * (while also optimizing `sourceSlide` for its remaining photos so no empty holes are left behind).
 */
export function extractSelectedCellsToSmartSlide(
  sourceSlide: ContactSheetPage,
  selectedCellIndices: number[] | Set<number>,
  allPages: ContactSheetPage[],
  existingOverrides: Record<string, ContactSheetSlideOverride>
): {
  nextOverrides: Record<string, ContactSheetSlideOverride>;
  newSlideIndexInAllPages: number;
  optimalAspect: AspectRatioPreset;
  optimalGrid: GridPreset;
} {
  const indexSet =
    selectedCellIndices instanceof Set
      ? selectedCellIndices
      : new Set(selectedCellIndices);

  const selectedPhotos = sourceSlide.photos.filter((_, idx) => indexSet.has(idx));
  const remainingPhotos = sourceSlide.photos.filter((_, idx) => !indexSet.has(idx));

  if (selectedPhotos.length === 0) {
    const opt = findOptimalSmartLayoutForPhotos(sourceSlide.photos);
    return {
      nextOverrides: existingOverrides,
      newSlideIndexInAllPages: Math.max(
        0,
        allPages.findIndex((pg) => pg.slideKey === sourceSlide.slideKey)
      ),
      optimalAspect: opt.aspectPreset,
      optimalGrid: opt.gridPreset,
    };
  }

  const nextOverrides: Record<string, ContactSheetSlideOverride> = {
    ...existingOverrides,
  };
  const catId = sourceSlide.categoryId;
  const catPages = allPages.filter((pg) => pg.categoryId === catId);
  const targetCatIdx = catPages.findIndex(
    (pg) => pg.slideKey === sourceSlide.slideKey
  );
  const firstCatGlobalIdx = allPages.findIndex((pg) => pg.categoryId === catId);

  const selectedOpt = findOptimalSmartLayoutForPhotos(selectedPhotos);

  // If all cells in sourceSlide were selected (no remaining photos left in sourceSlide), optimize sourceSlide in-place
  if (remainingPhotos.length === 0 || targetCatIdx === -1) {
    nextOverrides[sourceSlide.slideKey] = {
      ...nextOverrides[sourceSlide.slideKey],
      photoIds: selectedPhotos.map((p) => p.id),
      aspectPreset: selectedOpt.aspectPreset,
      gridPreset: selectedOpt.gridPreset,
      autoPackRows: selectedOpt.autoPackRows,
    };
    return {
      nextOverrides,
      newSlideIndexInAllPages: Math.max(
        0,
        allPages.findIndex((pg) => pg.slideKey === sourceSlide.slideKey)
      ),
      optimalAspect: selectedOpt.aspectPreset,
      optimalGrid: selectedOpt.gridPreset,
    };
  }

  // Otherwise, split `sourceSlide` into:
  // 1) `remainingPhotos` (optimized with its own Smart Grid layout)
  // 2) `selectedPhotos` (inserted as a brand-new Smart Grid slide right after `sourceSlide`!)
  const remainingOpt = findOptimalSmartLayoutForPhotos(remainingPhotos);
  const oldSnapshot = { ...nextOverrides };
  for (const k of Object.keys(nextOverrides)) {
    if (k.startsWith(`${catId}_sheet_`)) {
      delete nextOverrides[k];
    }
  }

  let pageNum = 1;
  let insertedCatOffset = targetCatIdx;

  for (let i = 0; i < catPages.length; i++) {
    const pg = catPages[i];
    const prevOv = oldSnapshot[pg.slideKey];

    if (i === targetCatIdx) {
      // 1. Remaining photos stay on the current slide with optimal Smart Grid layout
      const remKey = `${catId}_sheet_${pageNum}`;
      nextOverrides[remKey] = {
        ...prevOv,
        photoIds: remainingPhotos.map((p) => p.id),
        aspectPreset: remainingOpt.aspectPreset,
        gridPreset: remainingOpt.gridPreset,
        autoPackRows: remainingOpt.autoPackRows,
      };
      pageNum++;

      // 2. Extracted selected cells become a new Smart Grid slide immediately after!
      const extractedKey = `${catId}_sheet_${pageNum}`;
      insertedCatOffset = pageNum - 1;
      nextOverrides[extractedKey] = {
        photoIds: selectedPhotos.map((p) => p.id),
        aspectPreset: selectedOpt.aspectPreset,
        gridPreset: selectedOpt.gridPreset,
        autoPackRows: selectedOpt.autoPackRows,
        fitMode: prevOv?.fitMode || pg.fitMode || 'cover',
      };
      pageNum++;
    } else {
      const slideKey = `${catId}_sheet_${pageNum}`;
      nextOverrides[slideKey] = {
        ...prevOv,
        photoIds: pg.photos.map((p) => p.id),
        aspectPreset: prevOv?.aspectPreset || pg.aspectPreset,
        gridPreset: prevOv?.gridPreset || pg.gridPreset,
        autoPackRows: prevOv?.autoPackRows ?? pg.autoPackRows,
        fitMode: prevOv?.fitMode || pg.fitMode,
      };
      pageNum++;
    }
  }

  const newSlideIndexInAllPages =
    firstCatGlobalIdx >= 0 ? firstCatGlobalIdx + insertedCatOffset : targetCatIdx + 1;

  return {
    nextOverrides,
    newSlideIndexInAllPages,
    optimalAspect: selectedOpt.aspectPreset,
    optimalGrid: selectedOpt.gridPreset,
  };
}

/**
 * Ranks tags for the Rapid Hold (`Alt`) HUD by combining usage frequency (`usageCount` + assigned
 * photo count) and strong recency (`lastUsedAt`), so most-used and recently-used tags rise to the top.
 * Deterministic and pure (no `Date.now()` dependency).
 */
export function rankCategoriesForRapidHold(
  categories: Category[],
  photoCounts: Record<string, number>
): Category[] {
  if (categories.length <= 1) return [...categories];

  const recentTimestamps = categories
    .map((c) => c.lastUsedAt || 0)
    .filter((ts) => ts > 0)
    .sort((a, b) => b - a);

  const recencyRankByTs = new Map<number, number>();
  recentTimestamps.forEach((ts, idx) => {
    if (!recencyRankByTs.has(ts)) {
      recencyRankByTs.set(ts, idx);
    }
  });

  const scored = categories.map((cat, origIdx) => {
    const usageCount = cat.usageCount || 0;
    const photoCount = photoCounts[cat.id] || 0;
    const lastUsedAt = cat.lastUsedAt || 0;
    const recencyRank =
      lastUsedAt > 0 ? recencyRankByTs.get(lastUsedAt) ?? recentTimestamps.length : -1;
    const recencyBonus = recencyRank >= 0 ? 10 / (1 + recencyRank * 0.6) : 0;
    const usageScore = usageCount * 3 + photoCount * 1.2;
    return {
      cat,
      origIdx,
      totalScore: usageScore + recencyBonus,
      lastUsedAt,
      usageCount,
      photoCount,
    };
  });

  scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    if (b.photoCount !== a.photoCount) return b.photoCount - a.photoCount;
    return a.origIdx - b.origIdx;
  });

  return scored.map((item) => item.cat);
}

/**
 * Given a desired filename (e.g. `Ali_Sheet_01.jpg` or `Portrait.jpg`) and a Set of
 * existing filenames in the target directory (case-insensitive comparison), returns a
 * non-colliding filename by inspecting the highest trailing number for that stem and
 * continuing from `max + 1` (preserving zero-padding width when present).
 */
export function resolveNonCollidingFilename(
  desiredFilename: string,
  existingFilenames: Iterable<string>
): string {
  const existingLower = new Set<string>();
  const existingList: string[] = [];
  for (const name of existingFilenames) {
    if (!name) continue;
    existingLower.add(name.toLowerCase());
    existingList.push(name);
  }

  if (!existingLower.has(desiredFilename.toLowerCase())) {
    return desiredFilename;
  }

  const lastDot = desiredFilename.lastIndexOf('.');
  const ext = lastDot > 0 ? desiredFilename.slice(lastDot) : '';
  const extLower = ext.toLowerCase();
  const baseWithoutExt = lastDot > 0 ? desiredFilename.slice(0, lastDot) : desiredFilename;

  // Match trailing numeric suffix like `_01`, `-2`, ` 03`, or just `12`
  const numMatch = baseWithoutExt.match(/^(.*?)([_\-\s]?)(\d+)$/);
  const stem = numMatch ? numMatch[1] : baseWithoutExt;
  const separator = numMatch && numMatch[2] ? numMatch[2] : '_';
  const defaultPad = numMatch ? numMatch[3].length : 2;
  const stemLower = stem.toLowerCase();

  let maxNumber = numMatch ? parseInt(numMatch[3], 10) : 0;
  let padWidth = defaultPad;

  // Escape regex special characters in stem and separator
  const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const familyRx = new RegExp(`^${escapeRx(stemLower)}${escapeRx(separator)}(\\d+)$`, 'i');

  for (const name of existingList) {
    const dotIdx = name.lastIndexOf('.');
    const nameExt = dotIdx > 0 ? name.slice(dotIdx).toLowerCase() : '';
    if (nameExt !== extLower) continue;
    const nameBase = dotIdx > 0 ? name.slice(0, dotIdx) : name;

    const m = nameBase.match(familyRx);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= maxNumber) {
        maxNumber = n;
        if (m[1].length > padWidth) padWidth = m[1].length;
      }
    }
  }

  let candidateNum = maxNumber + 1;
  while (candidateNum < 1000000) {
    const padded = String(candidateNum).padStart(padWidth, '0');
    const candidate = `${stem}${separator}${padded}${ext}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
    candidateNum++;
  }

  return `${stem}${separator}${Date.now()}${ext}`;
}

/**
 * Reads all existing file names directly inside a FileSystemDirectoryHandle (non-recursive).
 */
export async function listDirectoryFilenames(dirHandle: any): Promise<Set<string>> {
  const names = new Set<string>();
  if (!dirHandle || typeof dirHandle.values !== 'function') return names;
  try {
    for await (const entry of dirHandle.values()) {
      if (entry && entry.kind === 'file' && entry.name) {
        names.add(entry.name);
      }
    }
  } catch {
    // Ignore read permission errors when directory cannot be enumerated
  }
  return names;
}




