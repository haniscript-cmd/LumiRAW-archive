import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  CheckSquare,
  Folder,
  FolderInput,
  FolderOpen,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import {
  Category,
  OrganizerRenameMode,
  OrganizerTagConfig,
  PhotoAsset,
} from '../types/studio';
import { buildOrganizerTransferPlan } from '../utils/cullingLogic';
import {
  pickDirectorySafe,
  tryOpenNativeFolderInExe,
} from '../utils/folderOpener';

interface FileOrganizerModalProps {
  open: boolean;
  onClose: () => void;
  photos: PhotoAsset[];
  categories: Category[];
  selectedCategoryIds: string[];
  dirHandle: any | null;
  lastExportDirHandle?: any | null;
  onRememberExportDirHandle?: (handle: any) => void;
  onSetDirHandle?: (handle: any | null) => void;
  onPickDirectoryHandle: () => Promise<any | null>;
  scopedPhotoIds?: string[] | null;
  onClearScopedPhotoIds?: () => void;
  onOrganized?: (info: {
    createdFolderNames: string[];
    writtenCount: number;
    removedOriginalsCount: number;
    targetFolderLabel: string;
  }) => void;
  embedded?: boolean;
}

async function ensureReadWritePermission(handle: any): Promise<boolean> {
  if (!handle) return false;
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const requested = await handle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function isSameDirectoryHandle(a: any, b: any): Promise<boolean> {
  if (!a || !b) return false;
  if (a === b) return true;
  try {
    if (typeof a.isSameEntry === 'function') {
      return await a.isSameEntry(b);
    }
  } catch {
    // Fallback if browser does not support isSameEntry
  }
  return false;
}

function formatTotalSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

const FileOrganizerModalImpl: React.FC<FileOrganizerModalProps> = ({
  open,
  onClose,
  photos,
  categories,
  selectedCategoryIds,
  dirHandle,
  lastExportDirHandle,
  onRememberExportDirHandle,
  onSetDirHandle,
  onPickDirectoryHandle,
  scopedPhotoIds,
  onClearScopedPhotoIds,
  onOrganized,
  embedded = false,
}) => {
  const [enableFolderTransfer, setEnableFolderTransfer] = useState<boolean>(true);
  const [enableRename, setEnableRename] = useState<boolean>(false);
  const [renameMode, setRenameMode] = useState<OrganizerRenameMode>('prefix');
  const [tagConfigs, setTagConfigs] = useState<Record<string, OrganizerTagConfig>>({});

  const [askFolderBeforeRun, setAskFolderBeforeRun] = useState(true);
  const [customDirHandle, setCustomDirHandle] = useState<any | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);
  const [transferStats, setTransferStats] = useState<{
    completedFiles: number;
    totalFiles: number;
    writtenCount: number;
    failedCount: number;
    removedOriginalsCount: number;
    currentFile: string;
    bytesTransferred: number;
    totalBytes: number;
    speedMbps: number;
    done: boolean;
    targetFolderLabel: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setTagConfigs((prev) => {
      const next: Record<string, OrganizerTagConfig> = {};
      const hasSidebarFilter = selectedCategoryIds.length > 0;
      for (const cat of categories) {
        const existing = prev[cat.id];
        next[cat.id] = {
          categoryId: cat.id,
          enabled: existing
            ? existing.enabled
            : hasSidebarFilter
            ? selectedCategoryIds.includes(cat.id)
            : true,
          mode: existing?.mode || 'move',
          customName: existing?.customName ?? '',
        };
      }
      return next;
    });
  }, [categories, selectedCategoryIds, open]);

  const isScopedSelection = Boolean(scopedPhotoIds && scopedPhotoIds.length > 0);
  const scopedCount = scopedPhotoIds?.length ?? 0;

  const effectivePhotos = useMemo(() => {
    if (!scopedPhotoIds || scopedPhotoIds.length === 0) return photos;
    const set = new Set(scopedPhotoIds);
    return photos
      .filter((p) => set.has(p.id))
      .map((p) => (p.rejected ? { ...p, rejected: false } : p));
  }, [photos, scopedPhotoIds]);

  const tagPhotoCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!open) return counts;
    for (const p of effectivePhotos) {
      if (p.rejected) continue;
      for (const cid of p.categoryIds) {
        counts.set(cid, (counts.get(cid) || 0) + 1);
      }
    }
    return counts;
  }, [open, effectivePhotos]);

  const tasks = useMemo(
    () =>
      open
        ? buildOrganizerTransferPlan(
            effectivePhotos,
            categories,
            isScopedSelection ? [] : selectedCategoryIds,
            'move',
            {
              tagConfigs,
              enableFolderTransfer,
              enableRename,
              renameMode,
            }
          )
        : [],
    [
      open,
      effectivePhotos,
      categories,
      isScopedSelection,
      selectedCategoryIds,
      tagConfigs,
      enableFolderTransfer,
      enableRename,
      renameMode,
    ]
  );

  if (!open) return null;

  const activeDirHandle = customDirHandle || dirHandle || lastExportDirHandle || null;
  const moveTasksCount = tasks.filter((t) => t.deleteOriginalAfterCopies).length;
  const copyKeepOriginalCount = tasks.filter((t) => !t.deleteOriginalAfterCopies).length;
  const totalBytes = tasks.reduce(
    (acc, t) => acc + t.byteSize * Math.max(1, t.outputs.length),
    0
  );
  const allTagsMove =
    categories.length > 0 && categories.every((c) => tagConfigs[c.id]?.mode === 'move');

  const handleSelectAllTags = () => {
    setTagConfigs((prev) => {
      const next: Record<string, OrganizerTagConfig> = {};
      for (const c of categories) {
        next[c.id] = {
          ...(prev[c.id] || { categoryId: c.id, mode: 'move', customName: '' }),
          enabled: true,
        };
      }
      return next;
    });
  };

  const handleDeselectAllTags = () => {
    setTagConfigs((prev) => {
      const next: Record<string, OrganizerTagConfig> = {};
      for (const c of categories) {
        next[c.id] = {
          ...(prev[c.id] || { categoryId: c.id, mode: 'move', customName: '' }),
          enabled: false,
        };
      }
      return next;
    });
  };

  const handleToggleAllMoveCopy = () => {
    const nextMode: 'move' | 'copy' = allTagsMove ? 'copy' : 'move';
    setTagConfigs((prev) => {
      const next: Record<string, OrganizerTagConfig> = {};
      for (const c of categories) {
        next[c.id] = {
          ...(prev[c.id] || { categoryId: c.id, enabled: true, customName: '' }),
          mode: nextMode,
        };
      }
      return next;
    });
  };

  const handleToggleSingleTagEnabled = (catId: string) => {
    setTagConfigs((prev) => ({
      ...prev,
      [catId]: {
        ...(prev[catId] || { categoryId: catId, mode: 'move', customName: '' }),
        enabled: !prev[catId]?.enabled,
      },
    }));
  };

  const handleSetSingleTagMode = (catId: string, mode: 'move' | 'copy') => {
    setTagConfigs((prev) => ({
      ...prev,
      [catId]: {
        ...(prev[catId] || { categoryId: catId, enabled: true, customName: '' }),
        mode,
      },
    }));
  };

  const handleChangeTagCustomName = (catId: string, customName: string) => {
    setTagConfigs((prev) => ({
      ...prev,
      [catId]: {
        ...(prev[catId] || { categoryId: catId, enabled: true, mode: 'move' }),
        customName,
      },
    }));
  };

  const handleBrowseFolder = async (): Promise<any | null> => {
    setTransferError(null);
    setFolderNotice(null);
    const pickRes = await pickDirectorySafe(
      lastExportDirHandle || customDirHandle || dirHandle,
      'luminance-organizer-export'
    );
    if (pickRes.status === 'picked' && pickRes.handle) {
      setCustomDirHandle(pickRes.handle);
      onRememberExportDirHandle?.(pickRes.handle);
      if (!dirHandle) {
        onSetDirHandle?.(pickRes.handle);
      }
      return pickRes.handle;
    }
    if (pickRes.status === 'blocked_iframe' || pickRes.status === 'unavailable') {
      setFolderNotice(
        'Folder picker is blocked in embedded previews. Use Chrome/Edge standalone or the desktop .EXE to write directly to disk.'
      );
      return null;
    }
    if (pickRes.status === 'error') {
      setFolderNotice('Could not open the folder picker. Please try again.');
      return null;
    }
    if (typeof (window as any).showDirectoryPicker !== 'function') {
      return onPickDirectoryHandle();
    }
    return null;
  };

  const handleOpenSortedFolder = async () => {
    const label = transferStats?.targetFolderLabel || activeDirHandle?.name || 'Organized';
    const openedNative = await tryOpenNativeFolderInExe(label);
    if (!openedNative) {
      const isElectron = Boolean(typeof window !== 'undefined' && window.lumiNative?.isElectron);
      setFolderNotice(
        isElectron
          ? `Could not locate "${label}" on disk. Choose a destination folder first.`
          : `Saved to ${label}. Direct folder opening works inside the desktop .EXE app.`
      );
      window.setTimeout(() => setFolderNotice(null), 4500);
    }
  };

  const handleExecuteOrganization = async () => {
    if (tasks.length === 0 || isRunning) return;
    setTransferError(null);
    setFolderNotice(null);

    let workingDirHandle = customDirHandle || dirHandle;

    if (askFolderBeforeRun || !workingDirHandle) {
      const pickRes = await pickDirectorySafe(
        lastExportDirHandle || workingDirHandle,
        'luminance-organizer-export'
      );
      if (pickRes.status === 'picked' && pickRes.handle) {
        workingDirHandle = pickRes.handle;
        setCustomDirHandle(pickRes.handle);
        onRememberExportDirHandle?.(pickRes.handle);
        if (!dirHandle) {
          onSetDirHandle?.(pickRes.handle);
        }
      } else if (pickRes.status === 'cancelled') {
        return;
      } else if (pickRes.status === 'blocked_iframe' || pickRes.status === 'unavailable') {
        setTransferError(
          'Direct disk folder writing is blocked in embedded previews or unsupported browsers. Open in standalone Chrome/Edge or the Windows Desktop .EXE.'
        );
        return;
      }
    }

    if (!workingDirHandle || typeof workingDirHandle.getDirectoryHandle !== 'function') {
      setTransferError(
        'No writable disk folder is linked. Click "Change..." to link your destination folder before executing.'
      );
      return;
    }

    // Explicitly verify/request readwrite permission (restored IndexedDB handles lose permission after reload!)
    const targetWritable = await ensureReadWritePermission(workingDirHandle);
    if (!targetWritable) {
      setTransferError(
        `Read/Write permission was denied for "${workingDirHandle.name}". Please grant folder access or pick another folder.`
      );
      return;
    }

    const sourceDirHandle = dirHandle || workingDirHandle;
    const sameSourceAndTarget = await isSameDirectoryHandle(sourceDirHandle, workingDirHandle);
    const anyMoveTask = tasks.some((t) => t.deleteOriginalAfterCopies);
    let sourceWritable = sameSourceAndTarget ? targetWritable : false;
    if (!sameSourceAndTarget && sourceDirHandle && anyMoveTask) {
      sourceWritable = await ensureReadWritePermission(sourceDirHandle);
    }

    setIsRunning(true);
    const startTime = performance.now();
    let bytesDone = 0;
    const createdFolderNamesSet = new Set<string>();
    let writtenCount = 0;
    let failedCount = 0;
    let removedOriginalsCount = 0;
    let lastErrorReason = '';

    const targetFolderLabel = `${workingDirHandle.name}/`;
    const photoById = new Map<string, PhotoAsset>();
    for (const p of photos) {
      photoById.set(p.id, p);
    }

    try {
      for (let i = 0; i < tasks.length; i++) {
        const task = tasks[i];
        const matchingPhoto = photoById.get(task.photoId);
        let allWritesSucceeded = true;
        let wroteToDifferentLocationOrName = false;

        let resolvedSourceFile: File | null = null;
        try {
          if (task.fileObj) {
            resolvedSourceFile = task.fileObj;
          } else if (task.fileHandle && typeof task.fileHandle.getFile === 'function') {
            resolvedSourceFile = await task.fileHandle.getFile();
          } else if (
            sourceDirHandle &&
            typeof sourceDirHandle.getFileHandle === 'function'
          ) {
            try {
              const fh = await sourceDirHandle.getFileHandle(task.sourceFilename);
              resolvedSourceFile = await fh.getFile();
            } catch {
              if (
                !sameSourceAndTarget &&
                typeof workingDirHandle.getFileHandle === 'function'
              ) {
                try {
                  const fh2 = await workingDirHandle.getFileHandle(task.sourceFilename);
                  resolvedSourceFile = await fh2.getFile();
                } catch {
                  resolvedSourceFile = null;
                }
              }
            }
          }
          if (!resolvedSourceFile && (matchingPhoto?.fullBlob || matchingPhoto?.thumbBlob)) {
            const blob = matchingPhoto.fullBlob || matchingPhoto.thumbBlob;
            if (blob) {
              resolvedSourceFile = new File([blob], task.sourceFilename, {
                type: blob.type || 'image/jpeg',
              });
            }
          }
        } catch (err: any) {
          lastErrorReason = err?.message || `Could not read ${task.sourceFilename}`;
          resolvedSourceFile = null;
        }

        for (const out of task.outputs) {
          try {
            const targetDir = out.folderName
              ? await workingDirHandle.getDirectoryHandle(out.folderName, {
                  create: true,
                })
              : workingDirHandle;
            if (out.folderName) createdFolderNamesSet.add(out.folderName);

            const isSameDirAsSource = await isSameDirectoryHandle(
              targetDir,
              sourceDirHandle
            );
            const isExactSameFile =
              isSameDirAsSource && out.outputFilename === task.sourceFilename;

            if (!isExactSameFile) {
              wroteToDifferentLocationOrName = true;
              if (!resolvedSourceFile) {
                allWritesSucceeded = false;
                failedCount++;
                lastErrorReason = `Source file "${task.sourceFilename}" was not found on disk.`;
              } else {
                const destHandle = await targetDir.getFileHandle(out.outputFilename, {
                  create: true,
                });
                const writable = await destHandle.createWritable();
                await writable.write(resolvedSourceFile);
                await writable.close();
                writtenCount++;
              }
            }
          } catch (err: any) {
            allWritesSucceeded = false;
            failedCount++;
            lastErrorReason = err?.message || `Failed to write ${out.outputFilename}`;
          }

          bytesDone += task.byteSize;
        }

        // Remove original file from source root directory ONLY if task is MOVE and all writes succeeded
        if (
          task.deleteOriginalAfterCopies &&
          wroteToDifferentLocationOrName &&
          allWritesSucceeded &&
          sourceDirHandle &&
          sourceWritable &&
          typeof sourceDirHandle.removeEntry === 'function'
        ) {
          try {
            await sourceDirHandle.removeEntry(task.sourceFilename);
            removedOriginalsCount++;
          } catch {
            // Keep safe if original file is not inside sourceDirHandle or locked by OS
          }
        }

        const elapsedSec = Math.max(0.05, (performance.now() - startTime) / 1000);
        const speedMbps = Number((bytesDone / (1024 * 1024) / elapsedSec).toFixed(1));
        const lastOut = task.outputs[task.outputs.length - 1];

        setTransferStats({
          completedFiles: i + 1,
          totalFiles: tasks.length,
          writtenCount,
          failedCount,
          removedOriginalsCount,
          currentFile: `${task.sourceFilename} → ${
            lastOut
              ? `${lastOut.folderName ? `${lastOut.folderName}/` : ''}${lastOut.outputFilename}`
              : ''
          }`,
          bytesTransferred: bytesDone,
          totalBytes,
          speedMbps,
          done: i + 1 === tasks.length,
          targetFolderLabel,
        });
      }

      if (failedCount > 0) {
        setTransferError(
          `${failedCount} file(s) could not be written (${writtenCount} written). ${lastErrorReason}`
        );
      }
      if (onOrganized && (writtenCount > 0 || createdFolderNamesSet.size > 0)) {
        onOrganized({
          createdFolderNames: Array.from(createdFolderNamesSet),
          writtenCount,
          removedOriginalsCount,
          targetFolderLabel,
        });
      }
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div
      role={embedded ? 'region' : 'dialog'}
      aria-label="File Organizer"
      data-testid="file-organizer-modal"
      className={
        embedded
          ? 'flex-1 min-h-0 min-w-0 h-full w-full bg-[#0F1012] flex flex-col overflow-hidden select-none'
          : 'fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 select-none'
      }
    >
      <div
        className={
          embedded
            ? 'flex-1 min-h-0 min-w-0 w-full h-full bg-[#0F1012] overflow-hidden flex flex-col'
            : 'w-full max-w-4xl bg-[#141518] border border-neutral-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]'
        }
      >
        {/* Minimal Header */}
        <div className="px-6 py-4 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Folder className="w-5 h-5 text-neutral-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-white leading-tight">
                File Organizer
              </h2>
              <p className="text-xs text-neutral-400 leading-tight mt-0.5 tabular-nums">
                Organize {tasks.length} source files ({formatTotalSize(totalBytes)})
              </p>
            </div>
          </div>
          {!embedded && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close File Organizer"
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto flex-1 min-h-0 flex flex-col gap-5 max-w-5xl w-full mx-auto">
          {isScopedSelection && (
            <div
              data-testid="organizer-scoped-banner"
              className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/35"
            >
              <span className="text-xs font-medium text-amber-300 tabular-nums">
                Scoped to Selection: {scopedCount} photo{scopedCount === 1 ? '' : 's'}
              </span>
              {onClearScopedPhotoIds && (
                <button
                  type="button"
                  data-testid="organizer-clear-scope-btn"
                  onClick={onClearScopedPhotoIds}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700 text-[11px] font-medium text-neutral-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Show All</span>
                </button>
              )}
            </div>
          )}

          {/* Section 1: Operation */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-medium text-neutral-400">Operation</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                data-testid="organizer-enable-folder-transfer"
                aria-pressed={enableFolderTransfer}
                onClick={() => setEnableFolderTransfer((v) => !v)}
                className={`h-12 px-4 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                  enableFolderTransfer
                    ? 'bg-amber-500/8 border-amber-500/80 text-white'
                    : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:border-neutral-700'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                    enableFolderTransfer
                      ? 'bg-amber-500 border-amber-400 text-neutral-950'
                      : 'bg-[#0F1012] border-neutral-600'
                  }`}
                >
                  {enableFolderTransfer && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className="text-[13px] font-semibold">Move &amp; Copy to Folders</span>
              </button>

              <button
                type="button"
                data-testid="organizer-enable-rename"
                aria-pressed={enableRename}
                onClick={() => setEnableRename((v) => !v)}
                className={`h-12 px-4 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                  enableRename
                    ? 'bg-amber-500/8 border-amber-500/80 text-white'
                    : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:border-neutral-700'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                    enableRename
                      ? 'bg-amber-500 border-amber-400 text-neutral-950'
                      : 'bg-[#0F1012] border-neutral-600'
                  }`}
                >
                  {enableRename && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className="text-[13px] font-semibold">Rename Files by Tag</span>
              </button>
            </div>

            {enableRename && (
              <div
                data-testid="organizer-rename-mode-panel"
                className="flex flex-wrap items-center gap-2 pt-0.5"
              >
                <button
                  type="button"
                  data-testid="organizer-rename-mode-prefix"
                  onClick={() => setRenameMode('prefix')}
                  className={`h-8 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    renameMode === 'prefix'
                      ? 'bg-amber-500/12 border-amber-500/60 text-amber-300'
                      : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:border-neutral-700'
                  }`}
                >
                  Prefix Tag: <span className="opacity-75">Tag_001_DSC_4801.RAW</span>
                </button>
                <button
                  type="button"
                  data-testid="organizer-rename-mode-replace"
                  onClick={() => setRenameMode('replace')}
                  className={`h-8 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    renameMode === 'replace'
                      ? 'bg-amber-500/12 border-amber-500/60 text-amber-300'
                      : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:border-neutral-700'
                  }`}
                >
                  Replace Name: <span className="opacity-75">Tag_001.RAW</span>
                </button>
              </div>
            )}
          </div>

          {/* Section 2: Tags & Rules */}
          <div className="flex-1 min-h-[220px] rounded-xl bg-[#141518] border border-neutral-800 flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span className="text-xs font-semibold text-white">Tags &amp; Rules</span>
              <div className="flex items-center gap-3 text-[11px]">
                <button
                  type="button"
                  data-testid="organizer-select-all-tags-btn"
                  onClick={handleSelectAllTags}
                  className="text-neutral-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Select All</span>
                </button>
                <button
                  type="button"
                  data-testid="organizer-deselect-all-tags-btn"
                  onClick={handleDeselectAllTags}
                  className="text-neutral-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 text-neutral-500" />
                  <span>Deselect All</span>
                </button>
                <span className="w-px h-3.5 bg-neutral-800" />
                <button
                  type="button"
                  data-testid="organizer-toggle-all-mode-btn"
                  onClick={handleToggleAllMoveCopy}
                  className="text-neutral-300 hover:text-amber-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Set All: {allTagsMove ? 'Copy' : 'Move'}</span>
                </button>
              </div>
            </div>

            <div className="p-3 space-y-2 overflow-y-auto flex-1 min-h-0">
              {categories.length === 0 ? (
                <div className="py-12 text-center text-xs text-neutral-500">
                  No tags created yet. Add tags in the Catalog to organize files into folders.
                </div>
              ) : (
                categories.map((cat, idx) => {
                  const cfg = tagConfigs[cat.id] || {
                    categoryId: cat.id,
                    enabled: true,
                    mode: 'move',
                    customName: '',
                  };
                  const count = tagPhotoCounts.get(cat.id) || 0;
                  const effectiveLabel = (cfg.customName || '').trim() || cat.name;
                  const samplePreview = enableRename
                    ? renameMode === 'prefix'
                      ? `${effectiveLabel}_001_DSC_4801.RAW`
                      : `${effectiveLabel}_001.RAW`
                    : 'DSC_4801.RAW';

                  return (
                    <div
                      key={cat.id}
                      data-testid={`organizer-tag-row-${idx}`}
                      className={`px-3 py-2.5 rounded-lg border flex flex-wrap md:flex-nowrap items-center gap-3 transition-colors ${
                        cfg.enabled
                          ? 'bg-[#0F1012]/70 border-neutral-800 text-white'
                          : 'bg-[#0F1012]/35 border-neutral-800/50 text-neutral-500 opacity-60'
                      }`}
                    >
                      {/* Checkbox + Color Dot + Tag Name */}
                      <label className="flex items-center gap-2.5 w-[205px] shrink-0 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid={`organizer-tag-checkbox-${idx}`}
                          checked={cfg.enabled}
                          onChange={() => handleToggleSingleTagEnabled(cat.id)}
                          className="sr-only"
                        />
                        <span
                          className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                            cfg.enabled
                              ? 'bg-amber-500 border-amber-400 text-neutral-950'
                              : 'bg-[#141518] border-neutral-600'
                          }`}
                        >
                          {cfg.enabled && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        {cat.avatarUrl ? (
                          <img
                            src={cat.avatarUrl}
                            alt=""
                            className="w-4 h-4 rounded-full object-cover shrink-0 border border-neutral-700"
                          />
                        ) : (
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: cat.color }}
                          />
                        )}
                        <span className="text-xs font-semibold truncate">{cat.name}</span>
                        <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
                          {count}
                        </span>
                      </label>

                      {/* Optional Custom Folder Name Input */}
                      <input
                        type="text"
                        data-testid={`organizer-tag-custom-name-${idx}`}
                        aria-label={`Custom folder name for ${cat.name}`}
                        value={cfg.customName || ''}
                        onChange={(e) => handleChangeTagCustomName(cat.id, e.target.value)}
                        placeholder="Custom folder name... (Optional)"
                        className="flex-1 min-w-[170px] h-8 px-3 rounded-md bg-[#141518] border border-neutral-800 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-amber-500/70 transition-colors"
                      />

                      {/* Live Path Preview */}
                      <span
                        title="Live output path preview"
                        className="hidden lg:inline-block text-[11px] text-neutral-400 truncate w-[220px] text-right shrink-0 tabular-nums"
                      >
                        → {enableFolderTransfer ? `${effectiveLabel}/` : ''}
                        {samplePreview}
                      </span>

                      {/* Move / Copy Dropdown */}
                      <div className="relative shrink-0">
                        <select
                          aria-label={`Transfer mode for ${cat.name}`}
                          data-testid={`organizer-tag-mode-toggle-${idx}`}
                          value={cfg.mode}
                          onChange={(e) =>
                            handleSetSingleTagMode(
                              cat.id,
                              e.target.value === 'copy' ? 'copy' : 'move'
                            )
                          }
                          className={`h-8 pl-2.5 pr-7 rounded-md border text-xs font-medium cursor-pointer focus:outline-none transition-colors ${
                            cfg.mode === 'move'
                              ? 'bg-amber-500/12 border-amber-500/45 text-amber-300'
                              : 'bg-emerald-500/12 border-emerald-500/45 text-emerald-300'
                          }`}
                        >
                          <option value="move" className="bg-[#141518] text-white">
                            Move
                          </option>
                          <option value="copy" className="bg-[#141518] text-white">
                            Copy
                          </option>
                        </select>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Section 3: Single Consolidated Destination Folder Row */}
          <div className="space-y-2 shrink-0">
            <h3 className="text-xs font-medium text-neutral-400">Destination Folder</h3>
            <div className="px-4 py-3 rounded-xl bg-[#141518] border border-neutral-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Folder className="w-4 h-4 text-neutral-400 shrink-0" />
                <span className="text-xs font-medium text-neutral-200 truncate">
                  {activeDirHandle?.name || 'Choose folder...'}
                </span>
                <button
                  type="button"
                  data-testid="organizer-change-folder-btn"
                  onClick={handleBrowseFolder}
                  className="h-7 px-3 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700 text-[11px] font-medium text-neutral-200 transition-colors cursor-pointer shrink-0"
                >
                  Change...
                </button>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-neutral-300 select-none">
                <input
                  type="checkbox"
                  data-testid="organizer-ask-folder-checkbox"
                  checked={askFolderBeforeRun}
                  onChange={(e) => setAskFolderBeforeRun(e.target.checked)}
                  className="sr-only"
                />
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                    askFolderBeforeRun
                      ? 'bg-amber-500 border-amber-400 text-neutral-950'
                      : 'bg-[#0F1012] border-neutral-600'
                  }`}
                >
                  {askFolderBeforeRun && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span>Ask for target directory before organizing</span>
              </label>
            </div>

            {folderNotice && (
              <div
                data-testid="organizer-folder-notice"
                className="px-3.5 py-2 rounded-lg bg-[#141518] border border-neutral-800 text-[11px] text-neutral-300"
              >
                {folderNotice}
              </div>
            )}
          </div>

          {transferError && (
            <div
              role="alert"
              data-testid="organizer-error-banner"
              className="px-3.5 py-2.5 rounded-lg bg-rose-500/12 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0">{transferError}</div>
            </div>
          )}

          {/* Compact Transfer Progress */}
          {transferStats && (
            <div
              className={`p-3.5 rounded-xl bg-[#141518] border space-y-2 ${
                transferStats.failedCount > 0
                  ? 'border-amber-500/45'
                  : 'border-emerald-500/40'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-white flex items-center gap-2">
                  {transferStats.done ? (
                    transferStats.failedCount > 0 ? (
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    )
                  ) : (
                    <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />
                  )}
                  {transferStats.done
                    ? `Saved ${transferStats.writtenCount} file${
                        transferStats.writtenCount === 1 ? '' : 's'
                      } to ${transferStats.targetFolderLabel}${
                        transferStats.removedOriginalsCount > 0
                          ? ` (${transferStats.removedOriginalsCount} moved)`
                          : ''
                      }`
                    : 'Processing files...'}
                </span>

                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] text-neutral-400 tabular-nums">
                    {transferStats.completedFiles}/{transferStats.totalFiles} ·{' '}
                    {transferStats.speedMbps} MB/s
                  </span>
                  {transferStats.done && (
                    <button
                      type="button"
                      data-testid="organizer-open-folder-btn"
                      onClick={handleOpenSortedFolder}
                      className="h-7 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Open Folder</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                <div
                  style={{
                    width: `${Math.round(
                      (transferStats.completedFiles / Math.max(1, transferStats.totalFiles)) *
                        100
                    )}%`,
                  }}
                  className="h-full bg-emerald-500 transition-all duration-150"
                />
              </div>

              <div className="text-[11px] text-neutral-400 truncate tabular-nums">
                {transferStats.currentFile}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-neutral-800/80 bg-[#141518] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-neutral-400 tabular-nums">
            {tasks.length} files • {moveTasksCount} to move • {copyKeepOriginalCount} to copy •{' '}
            {formatTotalSize(totalBytes)}
          </div>

          <div className="flex items-center gap-2">
            {!embedded && (
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-4 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              data-testid="organizer-execute-btn"
              disabled={tasks.length === 0 || isRunning || (!enableFolderTransfer && !enableRename)}
              onClick={handleExecuteOrganization}
              className="h-8 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Execute ({tasks.length} Files)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const FileOrganizerModal = React.memo(
  FileOrganizerModalImpl,
  (prev, next) => !prev.open && !next.open
);
FileOrganizerModal.displayName = 'FileOrganizerModal';
