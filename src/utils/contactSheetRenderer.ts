import {
  AspectRatioPreset,
  ContactSheetCellCrop,
  ContactSheetPage,
  ContactSheetWatermarkConfig,
  FilenameOverlayStyle,
  FitMode,
  GridPreset,
  PhotoAsset,
} from '../types/studio';
import {
  getRegisteredPhotoBaseDimensions,
  registerPhotoBaseDimensions,
} from './cullingLogic';

type DrawableSource = HTMLCanvasElement | HTMLImageElement;

const tileCache = new Map<string, DrawableSource>();
const pendingTilePromises = new Map<string, Promise<DrawableSource | null>>();
const blobUrlFallbackCache = new WeakMap<Blob, string>();
const MAX_TILE_CACHE_ENTRIES = 48;
const PREVIEW_TILE_MAX_DIM = 960;
const FULL_RES_ZOOM_MAX_DIM = 3200;
const EXPORT_TILE_MAX_DIM = 4096;

// Bounded LRU full-resolution cache for zoomed Contact Sheet cells (zoom > 1.05)
const contactSheetFullResCache = new Map<string, DrawableSource>();
const pendingFullResTilePromises = new Map<string, Promise<DrawableSource | null>>();
const MAX_FULL_RES_CACHE_ENTRIES = 16;

// Single-image composite slide thumbnail cache (88x88 retina data URL per slide)
const slideThumbCache = new Map<string, string>();
const pendingSlideThumbJobs = new Map<string, Promise<string | null>>();
const MAX_SLIDE_THUMB_CACHE = 320;
let activeSlideThumbWorkers = 0;
const MAX_SLIDE_THUMB_WORKERS = 2;
const slideThumbQueue: Array<() => void> = [];

function runNextSlideThumbJob() {
  while (activeSlideThumbWorkers < MAX_SLIDE_THUMB_WORKERS && slideThumbQueue.length > 0) {
    const task = slideThumbQueue.shift();
    if (task) task();
  }
}

export function buildSlideCompositeThumbKey(
  page: ContactSheetPage,
  grid: GridPreset
): string {
  const cols = Math.max(1, Math.min(4, grid.cols));
  const rows = Math.max(1, Math.min(4, grid.rows));
  const maxSlots = cols * rows;
  const parts = page.photos
    .slice(0, maxSlots)
    .map((p) => `${p.id}:${((p.rotation || 0) % 360 + 360) % 360}`);
  return `${cols}x${rows}|${parts.join(',')}`;
}

export function getCachedSlideCompositeThumb(key: string): string | null {
  return slideThumbCache.get(key) || null;
}

function putSlideThumbInCache(key: string, dataUrl: string) {
  if (slideThumbCache.has(key)) {
    slideThumbCache.delete(key);
  } else if (slideThumbCache.size >= MAX_SLIDE_THUMB_CACHE) {
    const oldest = slideThumbCache.keys().next().value;
    if (oldest) slideThumbCache.delete(oldest);
  }
  slideThumbCache.set(key, dataUrl);
}

/**
 * Generates ONE tiny 88×88 composite JPEG thumbnail for a right-sidebar slide row
 * using lightweight thumbnails (never full 30MB RAW/JPEG blobs!) with strict concurrency
 * throttling so 250+ sheets stay silky smooth with minimal RAM.
 */
export function renderSlideCompositeThumb(
  page: ContactSheetPage,
  grid: GridPreset,
  cacheKey: string
): Promise<string | null> {
  const hit = slideThumbCache.get(cacheKey);
  if (hit) return Promise.resolve(hit);

  const pending = pendingSlideThumbJobs.get(cacheKey);
  if (pending) return pending;

  const jobPromise = new Promise<string | null>((resolve) => {
    const execute = async () => {
      activeSlideThumbWorkers++;
      try {
        const size = 88;
        const cols = Math.max(1, Math.min(4, grid.cols));
        const rows = Math.max(1, Math.min(4, grid.rows));
        const maxSlots = cols * rows;
        const gap = 1;
        const cellW = (size - gap * (cols - 1)) / cols;
        const cellH = (size - gap * (rows - 1)) / rows;

        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#07080A';
        ctx.fillRect(0, 0, size, size);

        const slice = page.photos.slice(0, maxSlots);
        for (let i = 0; i < maxSlots; i++) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const dx = col * (cellW + gap);
          const dy = row * (cellH + gap);
          const photo = slice[i];
          if (!photo) {
            ctx.fillStyle = '#181A1F';
            ctx.fillRect(dx, dy, cellW, cellH);
            continue;
          }

          // Always prefer lightweight thumbnail blob/URL for 20-44px miniature cells!
          let drawn = false;
          const miniBlob = photo.thumbBlob;
          if (miniBlob && typeof createImageBitmap === 'function') {
            try {
              const bmp = await createImageBitmap(miniBlob);
              const rot = ((photo.rotation || 0) % 360 + 360) % 360;
              drawCoverMiniCell(ctx, bmp, bmp.width, bmp.height, dx, dy, cellW, cellH, rot);
              bmp.close();
              drawn = true;
            } catch {
              // Fall back to thumbnailUrl
            }
          }

          if (!drawn) {
            const src = photo.thumbnailUrl || getSafeBlobObjectUrl(photo);
            if (src) {
              try {
                const img = await loadImageElement(src);
                const rot = ((photo.rotation || 0) % 360 + 360) % 360;
                drawCoverMiniCell(
                  ctx,
                  img,
                  img.naturalWidth || img.width,
                  img.naturalHeight || img.height,
                  dx,
                  dy,
                  cellW,
                  cellH,
                  rot
                );
                drawn = true;
              } catch {
                // Keep placeholder rect
              }
            }
          }

          if (!drawn) {
            ctx.fillStyle = '#20232A';
            ctx.fillRect(dx, dy, cellW, cellH);
          }
        }

        const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
        canvas.width = 0;
        canvas.height = 0;
        putSlideThumbInCache(cacheKey, dataUrl);
        resolve(dataUrl);
      } catch {
        resolve(null);
      } finally {
        activeSlideThumbWorkers--;
        pendingSlideThumbJobs.delete(cacheKey);
        runNextSlideThumbJob();
      }
    };

    slideThumbQueue.push(execute);
    runNextSlideThumbJob();
  });

  pendingSlideThumbJobs.set(cacheKey, jobPromise);
  return jobPromise;
}

function drawCoverMiniCell(
  ctx: CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  rot: number
) {
  if (sw <= 0 || sh <= 0) return;
  const swap = rot === 90 || rot === 270;
  const effW = swap ? sh : sw;
  const effH = swap ? sw : sh;
  const scale = Math.max(dw / effW, dh / effH);
  const drawW = sw * scale;
  const drawH = sh * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

/**
 * Mints (and memoizes per Blob instance) a live object URL for fallback rendering
 * whenever a previously stored thumbnailUrl string becomes stale or revoked.
 */
export function getSafeBlobObjectUrl(photo: PhotoAsset): string {
  const blob = photo.thumbBlob || photo.fullBlob || photo.jpgFile;
  if (!blob) return '';
  let cached = blobUrlFallbackCache.get(blob);
  if (!cached) {
    cached = URL.createObjectURL(blob);
    blobUrlFallbackCache.set(blob, cached);
  }
  return cached;
}

function putInTileCache(key: string, value: DrawableSource) {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  } else if (tileCache.size >= MAX_TILE_CACHE_ENTRIES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey) {
      const oldVal = tileCache.get(oldestKey);
      if (oldVal && 'width' in oldVal && oldVal instanceof HTMLCanvasElement) {
        oldVal.width = 0;
        oldVal.height = 0;
      }
      tileCache.delete(oldestKey);
    }
  }
  tileCache.set(key, value);
}

function releaseDrawable(val: DrawableSource | undefined) {
  if (val && val instanceof HTMLCanvasElement) {
    val.width = 0;
    val.height = 0;
  }
}

function getFullResCacheKey(photo: PhotoAsset): string {
  return `${photo.id}_${photo.fullResUrl || photo.jpgFilename || photo.nefFilename || photo.thumbnailUrl || ''}`;
}

function putInFullResCache(key: string, value: DrawableSource) {
  if (contactSheetFullResCache.has(key)) {
    contactSheetFullResCache.delete(key);
  } else if (contactSheetFullResCache.size >= MAX_FULL_RES_CACHE_ENTRIES) {
    const oldestKey = contactSheetFullResCache.keys().next().value;
    if (oldestKey) {
      releaseDrawable(contactSheetFullResCache.get(oldestKey));
      contactSheetFullResCache.delete(oldestKey);
    }
  }
  contactSheetFullResCache.set(key, value);
}

export function getCachedFullResTile(photo: PhotoAsset): DrawableSource | null {
  const key = getFullResCacheKey(photo);
  const hit = contactSheetFullResCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  contactSheetFullResCache.delete(key);
  contactSheetFullResCache.set(key, hit);
  return hit;
}

export function getFullResCacheSize(): number {
  return contactSheetFullResCache.size;
}

export function clearContactSheetFullResCache(): void {
  for (const val of contactSheetFullResCache.values()) {
    releaseDrawable(val);
  }
  contactSheetFullResCache.clear();
  pendingFullResTilePromises.clear();
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

async function decodePhotoAtTargetResolution(
  photo: PhotoAsset,
  maxDim: number,
  preferThumbnail = false
): Promise<DrawableSource | null> {
  // For interactive previews, prefer lightweight thumbBlob/thumbnailUrl for instant opens & zero lag.
  // For final exports (preferThumbnail === false), always decode full-resolution extracted JPEG/file!
  const blob = preferThumbnail
    ? photo.thumbBlob || photo.fullBlob || photo.jpgFile
    : photo.fullBlob || photo.jpgFile || photo.thumbBlob;
  if (blob && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const bw = bitmap.width;
      const bh = bitmap.height;
      registerPhotoBaseDimensions(photo.id, bw, bh);
      const scale = Math.min(1, maxDim / Math.max(bw, bh, 1));
      const tw = Math.max(1, Math.round(bw * scale));
      const th = Math.max(1, Math.round(bh * scale));

      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = tw;
      tileCanvas.height = th;
      const tctx = tileCanvas.getContext('2d', { alpha: false });
      if (tctx) {
        tctx.imageSmoothingEnabled = true;
        tctx.imageSmoothingQuality = preferThumbnail ? 'medium' : 'high';
        tctx.drawImage(bitmap, 0, 0, tw, th);
      }
      bitmap.close();
      return tileCanvas;
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const src = preferThumbnail
    ? photo.thumbnailUrl || photo.fullResUrl
    : photo.fullResUrl || photo.thumbnailUrl;
  if (!src) return null;
  const img = await loadImageElement(src);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (iw <= 0 || ih <= 0) return null;
  registerPhotoBaseDimensions(photo.id, iw, ih);

  if (Math.max(iw, ih) <= maxDim) {
    return img;
  }

  const scale = Math.min(1, maxDim / Math.max(iw, ih));
  const tw = Math.max(1, Math.round(iw * scale));
  const th = Math.max(1, Math.round(ih * scale));
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = tw;
  tileCanvas.height = th;
  const tctx = tileCanvas.getContext('2d', { alpha: false });
  if (tctx) {
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(img, 0, 0, tw, th);
  }
  return tileCanvas;
}

/**
 * Rapidly ensures that the true decoded pixel dimensions of all given photos are registered
 * so Smart Grid always knows whether each photo is horizontal (landscape) or vertical (portrait).
 */
export async function ensurePhotosBaseDimensionsLoaded(
  photos: PhotoAsset[]
): Promise<void> {
  const missing = photos.filter((p) => !getRegisteredPhotoBaseDimensions(p.id));
  if (missing.length === 0) return;

  const probeSingle = async (photo: PhotoAsset) => {
    if (getRegisteredPhotoBaseDimensions(photo.id)) return;
    const blob = photo.thumbBlob || photo.fullBlob || photo.jpgFile;
    if (blob && typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        registerPhotoBaseDimensions(photo.id, bitmap.width, bitmap.height);
        bitmap.close();
        return;
      } catch {
        // Fallback below
      }
    }
    const src = photo.thumbnailUrl || photo.fullResUrl;
    if (src) {
      try {
        const img = await loadImageElement(src);
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (iw > 0 && ih > 0) {
          registerPhotoBaseDimensions(photo.id, iw, ih);
        }
      } catch {
        // Ignore broken image URL
      }
    }
  };

  const batchSize = 16;
  for (let i = 0; i < missing.length; i += batchSize) {
    await Promise.all(missing.slice(i, i + batchSize).map(probeSingle));
  }
}

/**
 * Decodes a photo into a high-resolution tile canvas (1600px cached for interactive preview,
 * or up to 4096px full resolution when `forExport === true`).
 */
export async function loadSheetCellTile(
  photo: PhotoAsset,
  forExport = false
): Promise<DrawableSource | null> {
  if (forExport) {
    try {
      const hiRes = await decodePhotoAtTargetResolution(photo, EXPORT_TILE_MAX_DIM);
      if (hiRes) return hiRes;
    } catch {
      // Fallback to cached preview tile if needed
    }
  }

  const cacheKey = photo.id + '_' + (photo.fullResUrl || photo.thumbnailUrl || '');
  if (tileCache.has(cacheKey)) {
    const hit = tileCache.get(cacheKey)!;
    putInTileCache(cacheKey, hit);
    return hit;
  }

  if (pendingTilePromises.has(cacheKey)) {
    return pendingTilePromises.get(cacheKey)!;
  }

  const job = (async (): Promise<DrawableSource | null> => {
    try {
      const tile = await decodePhotoAtTargetResolution(photo, PREVIEW_TILE_MAX_DIM, true);
      if (tile) {
        putInTileCache(cacheKey, tile);
      }
      return tile;
    } catch {
      return null;
    } finally {
      pendingTilePromises.delete(cacheKey);
    }
  })();

  pendingTilePromises.set(cacheKey, job);
  return job;
}

export function preloadContactSheetPageTiles(
  page: ContactSheetPage,
  forExport = false
): Promise<void> {
  return Promise.all(page.photos.map((p) => loadSheetCellTile(p, forExport))).then(
    () => undefined
  );
}

/**
 * Asynchronously resolves and decodes a photo's full-resolution source into the bounded
 * `contactSheetFullResCache` LRU cache so zoomed Contact Sheet cells (`zoom > 1.05`)
 * upgrade seamlessly from thumbnail previews to sharp high-resolution imagery.
 */
export async function loadSheetCellFullResTile(
  photo: PhotoAsset
): Promise<DrawableSource | null> {
  const cacheKey = getFullResCacheKey(photo);
  const cached = getCachedFullResTile(photo);
  if (cached) return cached;

  const pending = pendingFullResTilePromises.get(cacheKey);
  if (pending) return pending;

  const job = (async (): Promise<DrawableSource | null> => {
    try {
      // If fullBlob/jpgFile aren't directly attached, resolve via jpgHandle if available
      let candidatePhoto = photo;
      if (!photo.fullBlob && !photo.jpgFile && photo.jpgHandle && typeof photo.jpgHandle.getFile === 'function') {
        try {
          const file: File = await photo.jpgHandle.getFile();
          if (file && file.size > 0) {
            candidatePhoto = { ...photo, jpgFile: file };
          }
        } catch {
          // Fall back to URL/thumb sources
        }
      }
      const tile = await decodePhotoAtTargetResolution(
        candidatePhoto,
        FULL_RES_ZOOM_MAX_DIM,
        false
      );
      if (tile) {
        putInFullResCache(cacheKey, tile);
      }
      return tile;
    } catch {
      return null;
    } finally {
      pendingFullResTilePromises.delete(cacheKey);
    }
  })();

  pendingFullResTilePromises.set(cacheKey, job);
  return job;
}

export function getContactSheetCellCropKey(categoryId: string, photoId: string): string {
  return `${categoryId}__${photoId}`;
}

export interface SheetCellRect {
  idx: number;
  row: number;
  col: number;
  cx: number;
  cy: number;
  cellW: number;
  cellH: number;
}

/**
 * Computes the exact bounding box for each slot on a Contact Sheet.
 * - In standard mode (`!autoPackRows`), uses a uniform `cols × rows` matrix of `cols * rows` slots (so if 1 photo was removed, the last slot remains as an empty black cell).
 * - In auto-optimized gapless mode (`autoPackRows === true` and `perSheet < cols * rows`), distributes `perSheet` slots across `rows` rows so every row fills 100% of the canvas width with zero empty spaces.
 */
export function computeSheetCellRects(
  width: number,
  height: number,
  gridPreset: GridPreset,
  autoPackRows = false
): SheetCellRect[] {
  const cols = Math.max(1, gridPreset.cols);
  const rows = Math.max(1, gridPreset.rows);
  const totalSlots = Math.max(1, gridPreset.perSheet);

  if (autoPackRows && totalSlots < cols * rows) {
    const rects: SheetCellRect[] = [];
    const activeRows = Math.min(rows, totalSlots);
    const basePerRow = Math.floor(totalSlots / activeRows);
    const extraRows = totalSlots % activeRows;

    let slotIdx = 0;
    for (let r = 0; r < activeRows; r++) {
      const colsInThisRow = basePerRow + (r < extraRows ? 1 : 0);
      const cy = Math.round((r * height) / activeRows);
      const cellH = Math.round(((r + 1) * height) / activeRows) - cy;

      for (let c = 0; c < colsInThisRow; c++) {
        const cx = Math.round((c * width) / colsInThisRow);
        const cellW = Math.round(((c + 1) * width) / colsInThisRow) - cx;
        rects.push({
          idx: slotIdx,
          row: r,
          col: c,
          cx,
          cy,
          cellW,
          cellH,
        });
        slotIdx++;
      }
    }
    return rects;
  }

  const matrixSlots = Math.max(totalSlots, cols * rows);
  const rects: SheetCellRect[] = [];
  for (let idx = 0; idx < matrixSlots; idx++) {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const cx = Math.round((c * width) / cols);
    const cy = Math.round((r * height) / rows);
    const cellW = Math.round(((c + 1) * width) / cols) - cx;
    const cellH = Math.round(((r + 1) * height) / rows) - cy;
    rects.push({
      idx,
      row: r,
      col: c,
      cx,
      cy,
      cellW,
      cellH,
    });
  }
  return rects;
}

function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renders a ContactSheetPage onto the provided HTMLCanvasElement edge-to-edge with zero wasted margins,
 * full-fit cell coverage, per-cell interactive zoom & pan framing, photo rotation support (0/90/180/270),
 * and the exact filename stamped directly on the bottom of each photo using either a borderless frosted
 * dark-blur pill or crisp black contrast stroke.
 */
export async function renderContactSheetToCanvas(
  canvas: HTMLCanvasElement,
  page: ContactSheetPage,
  aspectPreset: AspectRatioPreset,
  gridPreset: GridPreset,
  fitMode: FitMode = 'cover',
  scale = 1,
  stampExactExtension = true,
  cellCrops: Record<string, ContactSheetCellCrop> = {},
  activeHoverIndex: number | null = null,
  dropTargetIndex: number | null = null,
  showFilename = true,
  selectedCellIndices?: Set<number> | number[],
  filenameStyle: FilenameOverlayStyle = 'blur',
  isCancelled?: () => boolean,
  watermark?: ContactSheetWatermarkConfig
): Promise<void> {
  const width = Math.max(2, Math.round(aspectPreset.width * scale));
  const height = Math.max(2, Math.round(aspectPreset.height * scale));
  const forExport = scale >= 0.99;

  // Preload all cell tiles in parallel (using lightweight cached tiles for preview,
  // and full-resolution up to 4096px when exporting)
  const loadedTiles = await Promise.all(
    page.photos.map((photo) => loadSheetCellTile(photo, forExport))
  );
  if (isCancelled?.()) return;

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = forExport ? 'high' : 'medium';

  const selectedSet =
    !forExport && selectedCellIndices
      ? selectedCellIndices instanceof Set
        ? selectedCellIndices
        : new Set(selectedCellIndices)
      : null;

  // Pure black background for any empty cell slots
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  const cellRects = computeSheetCellRects(
    width,
    height,
    gridPreset,
    Boolean(page.autoPackRows)
  );

  // Reusable small scratch canvas for sampling real underlying pixels behind frosted filename pills
  let blurScratchCanvas: HTMLCanvasElement | null = null;
  let blurScratchCtx: CanvasRenderingContext2D | null = null;
  const occupiedCellRects: Array<{ cx: number; cy: number; cellW: number; cellH: number }> = [];

  // Render Each Cell Edge-to-Edge (Zero outer margins, full canvas utilization)
  for (const rect of cellRects) {
    const { idx, cx, cy, cellW, cellH } = rect;
    const photo = page.photos[idx];

    ctx.save();
    ctx.beginPath();
    ctx.rect(cx, cy, cellW, cellH);
    ctx.clip();

    if (!photo) {
      // Empty slot is rendered pitch black (#000000)
      ctx.fillStyle = '#000000';
      ctx.fillRect(cx, cy, cellW, cellH);
      if (dropTargetIndex === idx) {
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.95)';
        ctx.lineWidth = Math.max(3, Math.round(6 * scale));
        ctx.strokeRect(cx + 2, cy + 2, cellW - 4, cellH - 4);
      }
      ctx.restore();
      continue;
    }

    occupiedCellRects.push({ cx, cy, cellW, cellH });
    ctx.fillStyle = '#0E1015';
    ctx.fillRect(cx, cy, cellW, cellH);

    const cropKey = getContactSheetCellCropKey(page.categoryId, photo.id);
    const crop = cellCrops[cropKey] || cellCrops[photo.id] || { zoom: 1, panX: 0, panY: 0 };
    const userZoom = Math.max(0.5, Math.min(6, crop.zoom || 1));

    // Seamlessly upgrade to cached full-resolution tile when zoomed in during interactive preview
    const fullResTile = !forExport && userZoom > 1.05 ? getCachedFullResTile(photo) : null;
    const tile = fullResTile || loadedTiles[idx];
    if (tile && tile.width > 0 && tile.height > 0) {
      const rot = (((photo.rotation || 0) % 360) + 360) % 360;
      const isRotated90 = rot === 90 || rot === 270;
      const effW = isRotated90 ? tile.height : tile.width;
      const effH = isRotated90 ? tile.width : tile.height;

      // Calculate base scale so photo fits edge-to-edge ('cover' by default)
      const baseScale =
        fitMode === 'cover'
          ? Math.max(cellW / effW, cellH / effH)
          : Math.min(cellW / effW, cellH / effH);

      const totalScale = baseScale * userZoom;
      const drawW = tile.width * totalScale;
      const drawH = tile.height * totalScale;

      const offsetX = (crop.panX || 0) * cellW;
      const offsetY = (crop.panY || 0) * cellH;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(cx + cellW / 2 + offsetX, cy + cellH / 2 + offsetY);
      if (rot !== 0) {
        ctx.rotate((rot * Math.PI) / 180);
      }
      ctx.drawImage(tile, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // Optional Exact Filename Directly on Bottom of Photo (Plus Jakarta Sans, Outline or Frosted Blur Pill)
    if (showFilename) {
      const labelText = stampExactExtension ? photo.displayFilename : photo.basename;
      const fontSize = Math.max(11, Math.round(Math.min(cellW, cellH) * 0.056));
      const bottomMargin = Math.max(8, Math.round(fontSize * 0.65));

      ctx.save();
      ctx.font = `${filenameStyle === 'blur' ? 600 : 700} ${fontSize}px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (filenameStyle === 'blur') {
        const metrics = ctx.measureText(labelText);
        const maxPillW = Math.max(36, cellW - Math.max(12, Math.round(fontSize * 1.0)));
        const padX = Math.max(10, Math.round(fontSize * 0.82));
        const padY = Math.max(5, Math.round(fontSize * 0.42));
        const rawPillW = Math.ceil(metrics.width) + padX * 2;
        const pillW = Math.min(maxPillW, rawPillW);
        const pillH = Math.ceil(fontSize + padY * 2);
        const pillX = Math.round(cx + (cellW - pillW) / 2);
        const pillY = Math.round(cy + cellH - bottomMargin - pillH);
        const radius = Math.max(5, Math.round(fontSize * 0.42));

        // Fast frosted glass blur: downsample underlying photo region to ~1/4 resolution
        // and upscale smoothly inside the rounded clip (10x faster than full-res CSS blur filter!)
        const samplePad = Math.max(4, Math.round(fontSize * 0.45));
        const sx = Math.max(0, pillX - samplePad);
        const sy = Math.max(0, pillY - samplePad);
        const sw = Math.min(width - sx, pillW + samplePad * 2);
        const sh = Math.min(height - sy, pillH + samplePad * 2);

        if (sw > 0 && sh > 0) {
          if (!blurScratchCanvas) {
            blurScratchCanvas = document.createElement('canvas');
            blurScratchCtx = blurScratchCanvas.getContext('2d', { alpha: false });
          }
          if (blurScratchCtx) {
            const downW = Math.max(4, Math.round(sw * 0.22));
            const downH = Math.max(3, Math.round(sh * 0.22));
            if (blurScratchCanvas.width !== downW) blurScratchCanvas.width = downW;
            if (blurScratchCanvas.height !== downH) blurScratchCanvas.height = downH;
            blurScratchCtx.imageSmoothingEnabled = true;
            blurScratchCtx.imageSmoothingQuality = 'medium';
            blurScratchCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, downW, downH);

            ctx.save();
            traceRoundedRectPath(ctx, pillX, pillY, pillW, pillH, radius);
            ctx.clip();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (forExport && 'filter' in ctx) {
              ctx.filter = `blur(${Math.max(4, Math.round(fontSize * 0.35))}px)`;
            }
            ctx.drawImage(blurScratchCanvas, 0, 0, downW, downH, sx, sy, sw, sh);
            if (forExport && 'filter' in ctx) {
              ctx.filter = 'none';
            }
            // Frosted slate-dark translucent glass tint (visible on both dark and snowy photos, zero border)
            ctx.fillStyle = 'rgba(42, 48, 58, 0.72)';
            ctx.fillRect(pillX, pillY, pillW, pillH);
            ctx.restore();
          } else {
            ctx.save();
            traceRoundedRectPath(ctx, pillX, pillY, pillW, pillH, radius);
            ctx.fillStyle = 'rgba(42, 48, 58, 0.78)';
            ctx.fill();
            ctx.restore();
          }
        }

        // Crisp pure white sans-serif label centered inside the borderless pill
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(
          labelText,
          pillX + pillW / 2,
          pillY + pillH / 2 + Math.max(0.5, fontSize * 0.03),
          Math.max(16, pillW - padX * 1.4)
        );
      } else {
        // Outline mode: crisp white Plus Jakarta Sans text with black contrast stroke
        const textX = cx + cellW / 2;
        const textY = cy + cellH - bottomMargin;
        ctx.textBaseline = 'bottom';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
        ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.18));
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.28));
        ctx.strokeStyle = '#000000';
        ctx.strokeText(labelText, textX, textY);

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(labelText, textX, textY);
      }

      ctx.restore();
    }

    // Hairline separator between cells (or active / multi-selected / drop-target border)
    const isCellSelected =
      Boolean(selectedSet?.has(idx)) || (activeHoverIndex !== null && activeHoverIndex === idx);
    if (dropTargetIndex === idx) {
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.98)';
      ctx.lineWidth = Math.max(3, Math.round(6 * scale));
      ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
    } else {
      ctx.strokeStyle = isCellSelected
        ? 'rgba(245, 158, 11, 0.95)'
        : 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = isCellSelected
        ? Math.max(2, Math.round(4 * scale))
        : Math.max(1, Math.round(1.5 * scale));
      ctx.strokeRect(cx, cy, cellW, cellH);
    }

    ctx.restore();
  }

  // Render optional sheet-wide Watermark overlay (auto-scaled proportionally to canvas resolution)
  if (watermark && watermark.enabled && watermark.text.trim().length > 0) {
    drawWatermarkOverlay(ctx, width, height, watermark, occupiedCellRects);
  }
}

export interface ComputedWatermarkLayout {
  fontSize: number;
  strokeWidth: number;
  alpha: number;
  marginX: number;
  marginY: number;
  fontString: string;
  anchorX: number;
  anchorY: number;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  tileSpacingX: number;
  tileSpacingY: number;
}

/**
 * Pure resolution-independent watermark layout calculator.
 * Font size, stroke width, margins, and tile spacing scale strictly with `Math.min(width, height)`
 * so 480p preview, 1080p, 4K, and 8K exports render with identical visual proportions.
 */
export function computeWatermarkLayout(
  width: number,
  height: number,
  config: ContactSheetWatermarkConfig
): ComputedWatermarkLayout {
  const minEdge = Math.max(120, Math.min(width, height));
  const sizeScale = Math.max(0.5, Math.min(2.0, Number(config.sizeScale) || 1));
  const baseFactor =
    config.position === 'tiled'
      ? 0.042
      : config.position === 'center'
        ? 0.072
        : config.position === 'per-cell-center'
          ? 0.085
          : 0.036;
  const fontSize = Math.max(10, Math.round(minEdge * baseFactor * sizeScale));
  const strokeWidth = Math.max(1.5, Number((fontSize * 0.14).toFixed(2)));
  const alpha = Math.max(0.05, Math.min(1, (Number(config.opacity) || 35) / 100));
  const marginX = Math.round(minEdge * 0.042);
  const marginY = Math.round(minEdge * 0.038);

  const rawFamily = (config.fontFamily || 'Plus Jakarta Sans')
    .replace(/["'`;\\<>]/g, '')
    .trim();
  const safeFamily = rawFamily || 'Plus Jakarta Sans';
  const fontString = `600 ${fontSize}px "${safeFamily}", "Plus Jakarta Sans", Georgia, sans-serif`;

  let anchorX = width / 2;
  let anchorY = height / 2;
  let textAlign: CanvasTextAlign = 'center';
  let textBaseline: CanvasTextBaseline = 'middle';

  if (config.position === 'bottom-right') {
    anchorX = width - marginX;
    anchorY = height - marginY;
    textAlign = 'right';
    textBaseline = 'bottom';
  }

  return {
    fontSize,
    strokeWidth,
    alpha,
    marginX,
    marginY,
    fontString,
    anchorX,
    anchorY,
    textAlign,
    textBaseline,
    tileSpacingX: Math.max(fontSize * 4.5, Math.round(width * 0.34)),
    tileSpacingY: Math.max(fontSize * 2.8, Math.round(height * 0.2)),
  };
}

export function drawWatermarkOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  config: ContactSheetWatermarkConfig,
  cellRects?: Array<{ cx: number; cy: number; cellW: number; cellH: number }>
): void {
  const text = config.text.trim();
  if (!text) return;

  const layout = computeWatermarkLayout(width, height, config);

  ctx.save();
  ctx.globalAlpha = layout.alpha;
  ctx.font = layout.fontString;
  ctx.textAlign = layout.textAlign;
  ctx.textBaseline = layout.textBaseline;
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = layout.strokeWidth;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
  ctx.fillStyle = '#FFFFFF';

  const drawStamp = (
    x: number,
    y: number,
    maxWidth?: number,
    fontSizeOverride = layout.fontSize
  ) => {
    if (config.outline) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = Math.max(2, Math.round(fontSizeOverride * 0.16));
      ctx.strokeText(text, x, y, maxWidth);
      ctx.shadowBlur = 0;
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = Math.max(1.5, Math.round(fontSizeOverride * 0.12));
    }
    ctx.fillText(text, x, y, maxWidth);
    ctx.shadowBlur = 0;
  };

  if (config.position === 'tiled') {
    const metrics = ctx.measureText(text);
    const stepX = Math.max(layout.tileSpacingX, Math.ceil(metrics.width + layout.fontSize * 1.8));
    const stepY = layout.tileSpacingY;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((-24 * Math.PI) / 180);
    const diag = Math.hypot(width, height) * 0.72;
    let rowIdx = 0;
    for (let y = -diag; y <= diag; y += stepY) {
      const stagger = rowIdx % 2 === 1 ? stepX * 0.5 : 0;
      for (let x = -diag - stagger; x <= diag + stagger; x += stepX) {
        drawStamp(x, y);
      }
      rowIdx++;
    }
  } else if (config.position === 'per-cell-center' && cellRects && cellRects.length > 0) {
    const safeFamily =
      (config.fontFamily || 'Plus Jakarta Sans').replace(/["'`;\\<>]/g, '').trim() ||
      'Plus Jakarta Sans';
    const sizeScale = Math.max(0.5, Math.min(2.0, Number(config.sizeScale) || 1));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cell of cellRects) {
      const cellMin = Math.max(40, Math.min(cell.cellW, cell.cellH));
      const cellFontSize = Math.max(10, Math.round(cellMin * 0.095 * sizeScale));
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.cx, cell.cy, cell.cellW, cell.cellH);
      ctx.clip();
      ctx.font = `600 ${cellFontSize}px "${safeFamily}", "Plus Jakarta Sans", Georgia, sans-serif`;
      ctx.lineWidth = Math.max(1.2, Number((cellFontSize * 0.14).toFixed(2)));
      drawStamp(
        cell.cx + cell.cellW / 2,
        cell.cy + cell.cellH / 2,
        Math.max(40, cell.cellW * 0.86),
        cellFontSize
      );
      ctx.restore();
    }
  } else {
    const maxW = Math.max(60, width - layout.marginX * 2);
    drawStamp(layout.anchorX, layout.anchorY, maxW);
  }

  ctx.restore();
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.96): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode Contact Sheet JPEG blob'));
      },
      'image/jpeg',
      quality
    );
  });
}
