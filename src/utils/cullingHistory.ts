import { PhotoAsset, ViewMode } from '../types/studio';

export const MAX_CULLING_HISTORY_STEPS = 100;

export type CullingCommandType = 'reject' | 'rating' | 'rotate' | 'tag' | 'delete';

export interface RejectDiffEntry {
  photoId: string;
  before: boolean;
  after: boolean;
}

export interface RatingDiffEntry {
  photoId: string;
  before: number;
  after: number;
}

export interface RotateDiffEntry {
  photoId: string;
  before: number;
  after: number;
}

export interface TagDiffEntry {
  photoId: string;
  before: string[];
  after: string[];
}

/**
 * Lightweight catalog record stored for soft-deleted photos.
 * Intentionally strips heavy binary File/Blob objects so Undo history stays lean.
 */
export type LeanDeletedPhotoSnapshot = Omit<
  PhotoAsset,
  'nefFile' | 'jpgFile' | 'fullBlob' | 'thumbBlob'
>;

export type CullingHistoryCommand =
  | {
      type: 'reject';
      entries: RejectDiffEntry[];
      timestamp: number;
    }
  | {
      type: 'rating';
      entries: RatingDiffEntry[];
      appliedRating?: number;
      timestamp: number;
    }
  | {
      type: 'rotate';
      entries: RotateDiffEntry[];
      deltaDegrees?: number;
      timestamp: number;
    }
  | {
      type: 'tag';
      entries: TagDiffEntry[];
      tagName?: string;
      actionLabel?: string;
      timestamp: number;
    }
  | {
      type: 'delete';
      snapshots: LeanDeletedPhotoSnapshot[];
      osDeleted?: boolean;
      timestamp: number;
    };

export interface ProjectCullingHistory {
  undoStack: CullingHistoryCommand[];
  redoStack: CullingHistoryCommand[];
}

export type CullingHistoryMap = Record<string, ProjectCullingHistory>;

export function createEmptyProjectHistory(): ProjectCullingHistory {
  return { undoStack: [], redoStack: [] };
}

/**
 * Strips binary File/Blob references from a PhotoAsset before saving in delete history
 * so the command stack never holds raw 20-50MB RAW buffers in RAM.
 */
export function stripBlobsFromPhoto(photo: PhotoAsset): LeanDeletedPhotoSnapshot {
  const {
    nefFile: _nef,
    jpgFile: _jpg,
    fullBlob: _full,
    thumbBlob: _thumb,
    ...rest
  } = photo;
  return {
    ...rest,
    categoryIds: [...photo.categoryIds],
    ...(photo.virtualFolderIds ? { virtualFolderIds: [...photo.virtualFolderIds] } : {}),
  };
}

export function getProjectHistory(
  map: CullingHistoryMap,
  projectId: string
): ProjectCullingHistory {
  return map[projectId] || createEmptyProjectHistory();
}

export function pushHistoryCommand(
  map: CullingHistoryMap,
  projectId: string,
  command: CullingHistoryCommand,
  maxSteps: number = MAX_CULLING_HISTORY_STEPS
): CullingHistoryMap {
  if (!projectId) return map;
  const isNoop =
    command.type === 'delete'
      ? command.snapshots.length === 0
      : command.entries.length === 0;
  if (isNoop) return map;

  const current = map[projectId] || createEmptyProjectHistory();
  const nextUndo = [...current.undoStack, command];
  if (nextUndo.length > maxSteps) {
    nextUndo.splice(0, nextUndo.length - maxSteps);
  }
  return {
    ...map,
    [projectId]: {
      undoStack: nextUndo,
      redoStack: [],
    },
  };
}

export function popUndoCommand(
  map: CullingHistoryMap,
  projectId: string
): { nextMap: CullingHistoryMap; command: CullingHistoryCommand | null } {
  const current = map[projectId];
  if (!current || current.undoStack.length === 0) {
    return { nextMap: map, command: null };
  }
  const command = current.undoStack[current.undoStack.length - 1];
  return {
    nextMap: {
      ...map,
      [projectId]: {
        undoStack: current.undoStack.slice(0, -1),
        redoStack: [...current.redoStack, command],
      },
    },
    command,
  };
}

export function popRedoCommand(
  map: CullingHistoryMap,
  projectId: string
): { nextMap: CullingHistoryMap; command: CullingHistoryCommand | null } {
  const current = map[projectId];
  if (!current || current.redoStack.length === 0) {
    return { nextMap: map, command: null };
  }
  const command = current.redoStack[current.redoStack.length - 1];
  return {
    nextMap: {
      ...map,
      [projectId]: {
        undoStack: [...current.undoStack, command],
        redoStack: current.redoStack.slice(0, -1),
      },
    },
    command,
  };
}

export function applyHistoryCommand(
  photos: PhotoAsset[],
  command: CullingHistoryCommand,
  direction: 'undo' | 'redo'
): {
  updatedPhotos: PhotoAsset[];
  affectedIds: string[];
  cannotRestoreOsDeleted: boolean;
} {
  if (command.type === 'delete') {
    if (direction === 'undo') {
      if (command.osDeleted) {
        return {
          updatedPhotos: photos,
          affectedIds: [],
          cannotRestoreOsDeleted: true,
        };
      }
      const existingIds = new Set(photos.map((p) => p.id));
      const toRestore = command.snapshots.filter((s) => !existingIds.has(s.id));
      if (toRestore.length === 0) {
        return { updatedPhotos: photos, affectedIds: [], cannotRestoreOsDeleted: false };
      }
      const merged = [...photos, ...(toRestore as PhotoAsset[])].sort((a, b) =>
        a.basename.localeCompare(b.basename, undefined, { numeric: true, sensitivity: 'base' })
      );
      return {
        updatedPhotos: merged,
        affectedIds: toRestore.map((s) => s.id),
        cannotRestoreOsDeleted: false,
      };
    } else {
      const removeIds = new Set(command.snapshots.map((s) => s.id));
      const next = photos.filter((p) => !removeIds.has(p.id));
      return {
        updatedPhotos: next.length === photos.length ? photos : next,
        affectedIds: command.snapshots.map((s) => s.id),
        cannotRestoreOsDeleted: false,
      };
    }
  }

  const diffMap = new Map<string, any>();
  for (const entry of command.entries) {
    diffMap.set(entry.photoId, direction === 'undo' ? entry.before : entry.after);
  }

  let changed = false;
  const updatedPhotos = photos.map((p) => {
    if (!diffMap.has(p.id)) return p;
    const targetVal = diffMap.get(p.id);
    if (command.type === 'reject') {
      if (Boolean(p.rejected) === Boolean(targetVal)) return p;
      changed = true;
      return { ...p, rejected: Boolean(targetVal) };
    }
    if (command.type === 'rating') {
      if ((p.rating || 0) === targetVal) return p;
      changed = true;
      return { ...p, rating: targetVal };
    }
    if (command.type === 'rotate') {
      if ((p.rotation || 0) === targetVal) return p;
      changed = true;
      return { ...p, rotation: targetVal };
    }
    if (command.type === 'tag') {
      const nextCats = Array.isArray(targetVal) ? [...targetVal] : [];
      changed = true;
      return { ...p, categoryIds: nextCats };
    }
    return p;
  });

  return {
    updatedPhotos: changed ? updatedPhotos : photos,
    affectedIds: command.entries.map((e) => e.photoId),
    cannotRestoreOsDeleted: false,
  };
}

export function formatHistoryFeedback(
  command: CullingHistoryCommand,
  direction: 'undo' | 'redo'
): string {
  const verb = direction === 'undo' ? 'Undid' : 'Redid';
  const countSuffix = (count: number) =>
    count > 1 ? ` (${count} photos)` : '';

  switch (command.type) {
    case 'reject':
      return `${verb} Reject${countSuffix(command.entries.length)}`;
    case 'rating':
      return `${verb} Rating${
        typeof command.appliedRating === 'number' && direction === 'redo'
          ? ` ${command.appliedRating}★`
          : ''
      }${countSuffix(command.entries.length)}`;
    case 'rotate':
      return `${verb} Rotation${countSuffix(command.entries.length)}`;
    case 'tag': {
      const tagLabel = command.tagName ? `: ${command.tagName}` : '';
      return `${verb} Tag${tagLabel}${countSuffix(command.entries.length)}`;
    }
    case 'delete': {
      const n = command.snapshots.length;
      if (direction === 'undo') {
        if (command.osDeleted) {
          return 'OS trash deletion cannot be auto-restored from catalog history.';
        }
        return `Restored ${n} deleted ${n === 1 ? 'photo' : 'photos'}`;
      }
      return `Redid Delete${countSuffix(n)}`;
    }
  }
}

export type RapidTagPlacementMode =
  | 'split-grid-center'
  | 'workspace-center'
  | 'loupe-left-edge';

/**
 * Resolves Rapid Tag palette placement & backdrop strategy dynamically:
 * - Case A (Split + single photo selected): centered over the Grid column, Loupe stays sharp & unblurred.
 * - Case B (Grid, Compare, or multi-selection): centered over the catalog workspace with standard dimming.
 * - Case C (Full-width Loupe or Fullscreen): docked along the left edge so the photograph stays clear.
 */
export function resolveRapidTagPlacement(params: {
  viewMode: ViewMode;
  isFullscreen: boolean;
  selectedCount: number;
}): RapidTagPlacementMode {
  if (params.isFullscreen || params.viewMode === 'loupe') {
    return 'loupe-left-edge';
  }
  if (params.viewMode === 'split' && params.selectedCount === 1) {
    return 'split-grid-center';
  }
  return 'workspace-center';
}

export function arraysEqualString(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
