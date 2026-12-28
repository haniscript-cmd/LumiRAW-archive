import { PhotoAsset, RawQueueItem } from '../types/studio';

export const RAW_CONVERTER_EXTENSIONS = new Set([
  'nef',
  'cr2',
  'cr3',
  'arw',
  'dng',
  'raf',
  'orf',
  'rw2',
  'pef',
  'srw',
  'raw',
]);

export function isRawConverterFilename(filename: string): boolean {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx < 0) return false;
  const ext = filename.slice(dotIdx + 1).toLowerCase();
  return RAW_CONVERTER_EXTENSIONS.has(ext);
}

export function photoAssetToRawQueueItem(
  photo: PhotoAsset,
  projectId: string,
  projectName: string,
  sourceKind: 'catalog' | 'other_project'
): RawQueueItem {
  const filename = photo.nefFilename || photo.displayFilename;
  return {
    id: `proj:${projectId}:${photo.id}`,
    filename,
    sourceLabel: projectName,
    sourceKind,
    fileSize: photo.fileSize || 0,
    lastModified: photo.lastModified || 0,
    thumbnailUrl: photo.thumbnailUrl,
    photoId: photo.id,
    projectId,
    fileObj: photo.nefFile || photo.jpgFile,
    fileHandle: photo.nefHandle || photo.jpgHandle,
    fallbackBlob: photo.fullBlob || photo.thumbBlob,
    status: 'pending',
  };
}

export function diskFileToRawQueueItem(
  fileOrHandle: File | any,
  sourceLabel = 'Local Disk'
): RawQueueItem {
  const isHandle = typeof fileOrHandle?.getFile === 'function';
  const name: string = fileOrHandle?.name || 'unknown.raw';
  const size: number = isHandle ? 0 : fileOrHandle?.size || 0;
  const lastModified: number = isHandle ? 0 : fileOrHandle?.lastModified || 0;
  const key = isHandle
    ? `handle:${sourceLabel}:${name}`
    : `file:${name}:${size}:${lastModified}`;

  return {
    id: key,
    filename: name,
    sourceLabel,
    sourceKind: isHandle ? 'local_handle' : 'local_file',
    fileSize: size,
    lastModified,
    fileObj: isHandle ? undefined : fileOrHandle,
    fileHandle: isHandle ? fileOrHandle : undefined,
    status: 'pending',
  };
}

export function addItemsToRawQueue(
  existing: RawQueueItem[],
  incoming: RawQueueItem[]
): { nextQueue: RawQueueItem[]; addedCount: number; skippedDuplicates: number } {
  const seenIds = new Set(existing.map((i) => i.id));
  const next = [...existing];
  let addedCount = 0;
  let skippedDuplicates = 0;

  for (const item of incoming) {
    if (seenIds.has(item.id)) {
      skippedDuplicates++;
      continue;
    }
    seenIds.add(item.id);
    next.push(item);
    addedCount++;
  }

  return { nextQueue: next, addedCount, skippedDuplicates };
}

export function removeItemsFromRawQueue(
  queue: RawQueueItem[],
  idsToRemove: Set<string> | string[]
): RawQueueItem[] {
  const removeSet = idsToRemove instanceof Set ? idsToRemove : new Set(idsToRemove);
  if (removeSet.size === 0) return queue;
  return queue.filter((item) => !removeSet.has(item.id));
}

export function moveQueueItems(
  queue: RawQueueItem[],
  idsToMove: Set<string>,
  position: 'top' | 'bottom'
): RawQueueItem[] {
  if (idsToMove.size === 0 || queue.length <= 1) return queue;
  const moving = queue.filter((item) => idsToMove.has(item.id));
  const rest = queue.filter((item) => !idsToMove.has(item.id));
  return position === 'top' ? [...moving, ...rest] : [...rest, ...moving];
}

/**
 * Explorer-style multi-selection for the RAW Converter queue list.
 * Supports single click, Ctrl/Cmd toggle (including deselecting down to 0 items),
 * and Shift range selection.
 */
export function computeQueueSelection(
  queue: RawQueueItem[],
  currentSelectedIds: Set<string>,
  lastAnchorId: string | null,
  clickedId: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
): { selectedIds: Set<string>; anchorId: string } {
  const isToggle = Boolean(modifiers.ctrlKey || modifiers.metaKey);
  const isRange = Boolean(modifiers.shiftKey);

  if (isRange && lastAnchorId) {
    const anchorIdx = queue.findIndex((q) => q.id === lastAnchorId);
    const clickedIdx = queue.findIndex((q) => q.id === clickedId);
    if (anchorIdx !== -1 && clickedIdx !== -1) {
      const start = Math.min(anchorIdx, clickedIdx);
      const end = Math.max(anchorIdx, clickedIdx);
      const next = new Set(isToggle ? currentSelectedIds : []);
      for (let i = start; i <= end; i++) {
        next.add(queue[i].id);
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

export function buildRawOutputJpegFilename(sourceFilename: string): string {
  const dotIdx = sourceFilename.lastIndexOf('.');
  const stem = dotIdx > 0 ? sourceFilename.slice(0, dotIdx) : sourceFilename;
  return `${stem}.jpg`;
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}
