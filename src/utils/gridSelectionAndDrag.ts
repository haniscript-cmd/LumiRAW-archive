import { PhotoAsset, ProjectSource, StudioProject } from '../types/studio';
import { createProjectSource, mergeIncomingSourcePhotos } from './projectSources';

export const PHOTO_DRAG_MIME = 'application/x-luminance-photos';

/**
 * In-memory active drag cache so `dragover` handlers can always know the exact
 * photo IDs and count even when browsers restrict `dataTransfer.getData()` during dragover.
 */
let activeDraggedPhotoIdsCache: string[] = [];
let internalOutgoingDragActive = false;
let internalDragCooldownUntil = 0;

export function markInternalDragActive(ids?: string[]): void {
  internalOutgoingDragActive = true;
  internalDragCooldownUntil = Date.now() + 600;
  if (ids && ids.length > 0) {
    activeDraggedPhotoIdsCache = Array.from(new Set(ids.filter(Boolean)));
  }
}

export function clearInternalDragActive(cooldownMs = 350): void {
  internalOutgoingDragActive = false;
  internalDragCooldownUntil = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
}

export function isInternalDragActive(nowMs = Date.now()): boolean {
  return (
    internalOutgoingDragActive ||
    activeDraggedPhotoIdsCache.length > 0 ||
    nowMs < internalDragCooldownUntil
  );
}

export function setActiveDraggedPhotoIds(ids: string[]): void {
  activeDraggedPhotoIdsCache = Array.from(new Set(ids.filter(Boolean)));
  if (activeDraggedPhotoIdsCache.length > 0) {
    internalOutgoingDragActive = true;
    internalDragCooldownUntil = Date.now() + 600;
  }
}

export function getActiveDraggedPhotoIds(): string[] {
  return activeDraggedPhotoIdsCache;
}

export function clearActiveDraggedPhotoIds(keepCooldownMs = 350): void {
  activeDraggedPhotoIdsCache = [];
  internalOutgoingDragActive = false;
  internalDragCooldownUntil = keepCooldownMs > 0 ? Date.now() + keepCooldownMs : 0;
}

export function resetAllDragFlagsForTest(): void {
  activeDraggedPhotoIdsCache = [];
  internalOutgoingDragActive = false;
  internalDragCooldownUntil = 0;
}

export function encodeDraggedPhotoIds(photoIds: string[]): string {
  const unique = Array.from(new Set(photoIds.filter(Boolean)));
  return JSON.stringify(unique);
}

export function hasPhotoDragPayload(dataTransfer: DataTransfer | null | undefined): boolean {
  if (activeDraggedPhotoIdsCache.length > 0) return true;
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types || []);
  return types.includes(PHOTO_DRAG_MIME);
}

export function decodeDraggedPhotoIds(dataTransfer: DataTransfer | null | undefined): string[] {
  if (dataTransfer) {
    const raw = dataTransfer.getData(PHOTO_DRAG_MIME);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
          if (valid.length > 0) {
            return Array.from(new Set(valid));
          }
        }
      } catch {
        // Ignore malformed drag payload and fall back to cache
      }
    }
  }
  return activeDraggedPhotoIdsCache.length > 0 ? [...activeDraggedPhotoIdsCache] : [];
}

export interface MarqueeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function computeMarqueeRect(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): MarqueeRect {
  const left = Math.min(startX, currentX);
  const top = Math.min(startY, currentY);
  const right = Math.max(startX, currentX);
  const bottom = Math.max(startY, currentY);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

export function isMarqueeThresholdMet(rect: MarqueeRect, thresholdPx = 6): boolean {
  return rect.width >= thresholdPx || rect.height >= thresholdPx;
}

export function rectsIntersect(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number }
): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Computes exact photo IDs intersecting a marquee selection box across the entire
 * virtualized photo grid (including scrolled off-screen rows).
 */
export function findIntersectingPhotoIds(params: {
  photos: PhotoAsset[];
  box: MarqueeRect;
  cols: number;
  padding: number;
  gap: number;
  usableForCards: number;
  rowHeight: number;
  cardHeight: number;
}): string[] {
  const { photos, box, cols, padding, gap, usableForCards, rowHeight, cardHeight } = params;
  if (photos.length === 0 || cols <= 0 || rowHeight <= 0) return [];

  const totalRows = Math.ceil(photos.length / cols);
  const startRow = Math.max(0, Math.floor((box.top - padding) / rowHeight));
  const endRow = Math.min(
    totalRows - 1,
    Math.floor((box.bottom - padding) / rowHeight)
  );
  if (endRow < startRow) return [];

  const hits: string[] = [];
  for (let r = startRow; r <= endRow; r++) {
    const cardTop = padding + r * rowHeight;
    const cardBottom = cardTop + cardHeight;
    if (cardBottom <= box.top || cardTop >= box.bottom) continue;

    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= photos.length) break;
      const x0 = Math.round((c * usableForCards) / cols);
      const x1 = Math.round(((c + 1) * usableForCards) / cols);
      const cardLeft = padding + x0 + c * gap;
      const cardRight = padding + x1 + c * gap;

      if (
        rectsIntersect(box, {
          left: cardLeft,
          top: cardTop,
          right: cardRight,
          bottom: cardBottom,
        })
      ) {
        hits.push(photos[idx].id);
      }
    }
  }
  return hits;
}

export function mergeMarqueeSelection(
  baseIds: Set<string>,
  hitIds: string[],
  additive: boolean
): Set<string> {
  const next = additive ? new Set(baseIds) : new Set<string>();
  for (const id of hitIds) next.add(id);
  return next;
}

/**
 * Adds a category to all specified photos WITHOUT removing it from photos that already
 * have the tag (drag-and-drop onto a tag should always be predictable and additive).
 */
export function addCategoryToPhotos(
  photos: PhotoAsset[],
  photoIds: string[],
  categoryId: string
): { updatedPhotos: PhotoAsset[]; addedCount: number } {
  const targetSet = new Set(photoIds);
  if (targetSet.size === 0) return { updatedPhotos: photos, addedCount: 0 };

  let addedCount = 0;
  let changed = false;
  const updatedPhotos = photos.map((p) => {
    if (!targetSet.has(p.id)) return p;
    if (p.categoryIds.includes(categoryId)) return p;
    changed = true;
    addedCount++;
    return { ...p, categoryIds: [...p.categoryIds, categoryId] };
  });

  return { updatedPhotos: changed ? updatedPhotos : photos, addedCount };
}

/**
 * Copies selected photos into another project under a dedicated source entry
 * (`From <sourceProjectName>`), avoiding duplicate IDs or duplicate entries.
 */
export function copyPhotosIntoTargetProject(
  targetProject: StudioProject,
  incomingPhotos: PhotoAsset[],
  sourceProjectId: string,
  sourceProjectName: string
): {
  nextProject: StudioProject;
  addedCount: number;
  skippedDuplicates: number;
} {
  if (incomingPhotos.length === 0) {
    return { nextProject: targetProject, addedCount: 0, skippedDuplicates: 0 };
  }

  const existingSources: ProjectSource[] = Array.isArray(targetProject.sources)
    ? [...targetProject.sources]
    : [];
  const sourceKeyId = `src_from_${sourceProjectId}`;
  const sourceLabel = `From ${sourceProjectName}`;

  let targetSource = existingSources.find((s) => s.id === sourceKeyId);
  if (!targetSource) {
    targetSource = createProjectSource({
      id: sourceKeyId,
      name: sourceLabel,
      kind: 'files',
      photoCount: 0,
    });
    existingSources.push(targetSource);
  }

  const merged = mergeIncomingSourcePhotos(
    targetProject.photos,
    incomingPhotos,
    targetSource.id,
    targetSource.name
  );

  if (merged.addedAssets.length === 0) {
    return {
      nextProject: targetProject,
      addedCount: 0,
      skippedDuplicates: merged.skippedDuplicates,
    };
  }

  const updatedSources = existingSources.map((s) =>
    s.id === targetSource!.id
      ? {
          ...s,
          photoCount: s.photoCount + merged.addedAssets.length,
          lastSyncedAt: Date.now(),
        }
      : s
  );

  return {
    nextProject: {
      ...targetProject,
      sources: updatedSources,
      photos: merged.nextPhotos,
      focusedPhotoId: targetProject.focusedPhotoId || merged.addedAssets[0].id,
      updatedAt: Date.now(),
    },
    addedCount: merged.addedAssets.length,
    skippedDuplicates: merged.skippedDuplicates,
  };
}
