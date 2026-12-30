import { Category, PhotoAsset, ProjectSource, StudioProject } from '../types/studio';
import { computeFileFingerprint } from './cullingLogic';
import {
  createProjectSource,
  getDescendantSourceIds,
  getPhotoDedupKey,
  mergeIncomingSourcePhotos,
} from './projectSources';

export const PHOTO_DRAG_MIME = 'application/x-luminance-photos';
export const FOLDER_DRAG_MIME = 'application/x-lumiraw-folder';

/**
 * In-memory active drag cache so `dragover` handlers can always know the exact
 * photo IDs and count even when browsers restrict `dataTransfer.getData()` during dragover.
 */
let activeDraggedPhotoIdsCache: string[] = [];
let activeDraggedFolderIdCache: string | null = null;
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

export function setActiveDraggedFolderId(folderId: string | null): void {
  activeDraggedFolderIdCache = folderId || null;
  if (activeDraggedFolderIdCache) {
    internalOutgoingDragActive = true;
    internalDragCooldownUntil = Date.now() + 600;
  }
}

export function getActiveDraggedFolderId(): string | null {
  return activeDraggedFolderIdCache;
}

export function clearActiveDraggedFolderId(keepCooldownMs = 350): void {
  activeDraggedFolderIdCache = null;
  internalOutgoingDragActive = false;
  internalDragCooldownUntil = keepCooldownMs > 0 ? Date.now() + keepCooldownMs : 0;
}

export function hasFolderDragPayload(dt?: DataTransfer | null): boolean {
  if (activeDraggedFolderIdCache) return true;
  if (!dt) return false;
  try {
    return Array.from(dt.types || []).includes(FOLDER_DRAG_MIME);
  } catch {
    return false;
  }
}

export function resetAllDragFlagsForTest(): void {
  activeDraggedPhotoIdsCache = [];
  activeDraggedFolderIdCache = null;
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
  if (activeDraggedPhotoIdsCache.length > 0) {
    return [...activeDraggedPhotoIdsCache];
  }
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
        // Ignore malformed drag payload
      }
    }
  }
  return [];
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

/**
 * Transfers/attaches a Disk Folder or Virtual Folder (along with its nested descendant
 * folders and contained photos) into an adjacent open project while preserving disk paths
 * and deduplicating photos by canonical absolute disk path.
 */
export function transferFolderIntoTargetProject(params: {
  sourceProjectSources: ProjectSource[];
  sourceProjectPhotos: PhotoAsset[];
  sourceProjectCategories?: Category[];
  targetProject: StudioProject;
  folderId: string;
}): {
  nextTargetProject: StudioProject;
  transferredSourceIds: string[];
  addedPhotosCount: number;
  skippedDuplicates: number;
  mergedTagsCount: number;
  rootFolderName: string;
} {
  const { sourceProjectSources, sourceProjectPhotos, sourceProjectCategories, targetProject, folderId } = params;
  const rootFolder = sourceProjectSources.find((s) => s.id === folderId);
  if (!rootFolder) {
    return {
      nextTargetProject: targetProject,
      transferredSourceIds: [],
      addedPhotosCount: 0,
      skippedDuplicates: 0,
      mergedTagsCount: 0,
      rootFolderName: '',
    };
  }

  const descendants = getDescendantSourceIds(sourceProjectSources, folderId);
  const transferIds = new Set<string>([folderId, ...descendants]);
  const foldersToCopy = sourceProjectSources.filter((s) => transferIds.has(s.id));

  const targetSources: ProjectSource[] = Array.isArray(targetProject.sources)
    ? [...targetProject.sources]
    : [];
  const existingSourceIds = new Set(targetSources.map((s) => s.id));
  const sourceIdMap = new Map<string, string>();

  // Create collision-free IDs inside target project
  for (const s of foldersToCopy) {
    let nextId = s.id;
    let attempt = 1;
    while (existingSourceIds.has(nextId)) {
      nextId = `${s.id}_xfer_${attempt++}`;
    }
    existingSourceIds.add(nextId);
    sourceIdMap.set(s.id, nextId);
  }

  const clonedSources: ProjectSource[] = foldersToCopy.map((s) => {
    const mappedId = sourceIdMap.get(s.id)!;
    const mappedParent =
      s.id === folderId
        ? undefined
        : s.parentSourceId && sourceIdMap.has(s.parentSourceId)
        ? sourceIdMap.get(s.parentSourceId)
        : undefined;
    return {
      ...s,
      id: mappedId,
      parentSourceId: mappedParent,
      ...(s.kind === 'virtual' ? { virtual: true } : {}),
    };
  });

  const isVirtualRoot = rootFolder.kind === 'virtual';
  const matchingPhotos = sourceProjectPhotos.filter((p) => {
    if (isVirtualRoot) {
      return Boolean(p.virtualFolderIds?.some((vid) => transferIds.has(vid)));
    }
    return Boolean(p.sourceId && transferIds.has(p.sourceId));
  });

  // Map incoming categories into target project by case-insensitive name so tags never orphan
  const nextTargetCategories: Category[] = Array.isArray(targetProject.categories)
    ? [...targetProject.categories]
    : [];
  const targetCatByName = new Map<string, string>();
  for (const tc of nextTargetCategories) {
    targetCatByName.set(tc.name.trim().toLowerCase(), tc.id);
  }
  const sourceCatById = new Map<string, Category>();
  for (const sc of sourceProjectCategories || []) {
    sourceCatById.set(sc.id, sc);
  }
  const mapSourceCategoryIds = (srcIds: string[] | undefined): string[] => {
    if (!Array.isArray(srcIds) || srcIds.length === 0) return [];
    const out: string[] = [];
    for (const sid of srcIds) {
      const sc = sourceCatById.get(sid);
      if (!sc) {
        if (nextTargetCategories.some((tc) => tc.id === sid)) {
          out.push(sid);
        }
        continue;
      }
      const normName = sc.name.trim().toLowerCase();
      let tid = targetCatByName.get(normName);
      if (!tid) {
        tid = nextTargetCategories.some((tc) => tc.id === sc.id)
          ? `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
          : sc.id;
        nextTargetCategories.push({ ...sc, id: tid });
        targetCatByName.set(normName, tid);
      }
      if (!out.includes(tid)) out.push(tid);
    }
    return out;
  };

  const existingPhotoIds = new Set(targetProject.photos.map((p) => p.id));
  const existingPhotoByKey = new Map<string, number>();
  const existingPhotoByFingerprint = new Map<string, number>();
  const nextTargetPhotos = [...targetProject.photos];
  for (let i = 0; i < nextTargetPhotos.length; i++) {
    existingPhotoByKey.set(getPhotoDedupKey(nextTargetPhotos[i]), i);
    const fp = nextTargetPhotos[i].fileFingerprint || computeFileFingerprint(nextTargetPhotos[i]);
    if (fp && !existingPhotoByFingerprint.has(fp)) {
      existingPhotoByFingerprint.set(fp, i);
    }
  }

  let addedPhotosCount = 0;
  let skippedDuplicates = 0;
  let mergedTagsCount = 0;
  const fallbackSourceId = sourceIdMap.get(folderId)!;

  for (const p of matchingPhotos) {
    const key = getPhotoDedupKey(p);
    const fp = p.fileFingerprint || computeFileFingerprint(p);
    const mappedVirtualIds = p.virtualFolderIds
      ?.filter((vid) => sourceIdMap.has(vid))
      .map((vid) => sourceIdMap.get(vid)!);
    const mappedCatIds = mapSourceCategoryIds(p.categoryIds);

    const matchIdx = existingPhotoByKey.has(key)
      ? existingPhotoByKey.get(key)!
      : fp && existingPhotoByFingerprint.has(fp)
      ? existingPhotoByFingerprint.get(fp)!
      : -1;

    if (matchIdx >= 0) {
      skippedDuplicates++;
      const curr = nextTargetPhotos[matchIdx];
      const mergedVids =
        isVirtualRoot && mappedVirtualIds && mappedVirtualIds.length > 0
          ? Array.from(new Set([...(curr.virtualFolderIds || []), ...mappedVirtualIds]))
          : curr.virtualFolderIds;
      const mergedCats = Array.from(new Set([...(curr.categoryIds || []), ...mappedCatIds]));
      if (mergedCats.length > (curr.categoryIds?.length || 0)) {
        mergedTagsCount += mergedCats.length - (curr.categoryIds?.length || 0);
      }
      const mergedRating = Math.max(curr.rating || 0, p.rating || 0);
      nextTargetPhotos[matchIdx] = {
        ...curr,
        categoryIds: mergedCats,
        rating: mergedRating,
        fileFingerprint: curr.fileFingerprint || fp,
        ...(mergedVids ? { virtualFolderIds: mergedVids } : {}),
      };
      continue;
    }

    let nextPhotoId = p.id;
    let attempt = 1;
    while (existingPhotoIds.has(nextPhotoId)) {
      nextPhotoId = `${fallbackSourceId}::${p.id || p.basename}_${attempt++}`;
    }
    existingPhotoIds.add(nextPhotoId);

    const mappedSourceId =
      p.sourceId && sourceIdMap.has(p.sourceId)
        ? sourceIdMap.get(p.sourceId)!
        : isVirtualRoot
        ? targetSources[0]?.id || fallbackSourceId
        : fallbackSourceId;

    const cloned: PhotoAsset = {
      ...p,
      id: nextPhotoId,
      sourceId: mappedSourceId,
      sourceLabel: clonedSources.find((s) => s.id === mappedSourceId)?.name || rootFolder.name,
      categoryIds: mappedCatIds.length > 0 ? mappedCatIds : p.categoryIds,
      fileFingerprint: fp,
      ...(mappedVirtualIds && mappedVirtualIds.length > 0
        ? { virtualFolderIds: mappedVirtualIds }
        : { virtualFolderIds: undefined }),
    };
    existingPhotoByKey.set(key, nextTargetPhotos.length);
    if (fp && !existingPhotoByFingerprint.has(fp)) {
      existingPhotoByFingerprint.set(fp, nextTargetPhotos.length);
    }
    nextTargetPhotos.push(cloned);
    addedPhotosCount++;
  }

  return {
    nextTargetProject: {
      ...targetProject,
      categories: nextTargetCategories,
      sources: [...targetSources, ...clonedSources],
      photos: nextTargetPhotos,
      focusedPhotoId: targetProject.focusedPhotoId || nextTargetPhotos[0]?.id || null,
      updatedAt: Date.now(),
      isDirty: true,
    },
    transferredSourceIds: Array.from(transferIds),
    addedPhotosCount,
    skippedDuplicates,
    mergedTagsCount,
    rootFolderName: rootFolder.name,
  };
}
