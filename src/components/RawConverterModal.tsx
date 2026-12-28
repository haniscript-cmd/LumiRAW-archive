import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  CheckCircle2,
  CheckSquare,
  FileImage,
  FolderOpen,
  FolderPlus,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { PhotoAsset, RawConversionMode, RawQueueItem } from '../types/studio';
import {
  listDirectoryFilenames,
  resolveNonCollidingFilename,
} from '../utils/cullingLogic';
import {
  ensureHandleReadPermission,
  pickDirectorySafe,
  tryOpenNativeFolderInExe,
} from '../utils/folderOpener';
import {
  JPEG_QUALITY_LEVELS,
  processRawBlobToJpeg,
  scanDirectoryForRawHandles,
} from '../utils/rawConverter';
import {
  addItemsToRawQueue,
  buildRawOutputJpegFilename,
  computeQueueSelection,
  diskFileToRawQueueItem,
  formatDurationMs,
  isRawConverterFilename,
  moveQueueItems,
  photoAssetToRawQueueItem,
  RAW_CONVERTER_EXTENSIONS,
  removeItemsFromRawQueue,
} from '../utils/rawConverterQueue';
import { ContextMenuItem } from './ContextMenu';
import { getLumiNative } from '../utils/nativeBridge';

const RAW_CONVERTER_OUTPUT_DIR_KEY = 'lumiraw_raw_converter_output_dir_v1';

function joinOutputPath(dirPath: string, fileName: string): string {
  const sep = dirPath.includes('\\') ? '\\' : '/';
  const cleanDir = dirPath.replace(/[\\/]+$/, '');
  return `${cleanDir}${sep}${fileName}`;
}

function loadSavedOutputDirPath(): string {
  try {
    return localStorage.getItem(RAW_CONVERTER_OUTPUT_DIR_KEY) || '';
  } catch {
    return '';
  }
}

function saveOutputDirPath(dirPath: string): void {
  try {
    if (dirPath) {
      localStorage.setItem(RAW_CONVERTER_OUTPUT_DIR_KEY, dirPath);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface OtherProjectSource {
  id: string;
  name: string;
  photos: PhotoAsset[];
}

interface RawConverterModalProps {
  open: boolean;
  onClose: () => void;
  queue: RawQueueItem[];
  onUpdateQueue: React.Dispatch<React.SetStateAction<RawQueueItem[]>>;
  currentProjectId: string;
  currentProjectName: string;
  currentProjectPhotos: PhotoAsset[];
  otherProjects: OtherProjectSource[];
  lastExportDirHandle: any | null;
  onRememberExportDirHandle: (handle: any) => void;
  onOpenContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  embedded?: boolean;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function readFileFromHandleSafe(handle: any): Promise<File | null> {
  if (!handle || typeof handle.getFile !== 'function') return null;
  try {
    return await handle.getFile();
  } catch (err: any) {
    // Retry once after requesting read permission if the browser reports permission error
    if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
      try {
        if (typeof handle.requestPermission === 'function') {
          const perm = await handle.requestPermission({ mode: 'read' });
          if (perm === 'granted') {
            return await handle.getFile();
          }
        }
      } catch {
        // Fall through
      }
    }
    return null;
  }
}

async function resolveQueueItemBlob(
  item: RawQueueItem,
  livePhoto?: PhotoAsset
): Promise<Blob> {
  // 1. Prefer in-memory File objects (fastest & immune to expired handles)
  if (item.fileObj) return item.fileObj;
  if (livePhoto?.nefFile) return livePhoto.nefFile;
  if (livePhoto?.jpgFile) return livePhoto.jpgFile;

  // 2. Try FileSystemFileHandle with safe permission handling
  const itemFile = await readFileFromHandleSafe(item.fileHandle);
  if (itemFile) return itemFile;

  const liveHandle = livePhoto?.nefHandle || livePhoto?.jpgHandle;
  if (liveHandle && liveHandle !== item.fileHandle) {
    const liveFile = await readFileFromHandleSafe(liveHandle);
    if (liveFile) return liveFile;
  }

  // 3. Fallback to already-extracted high-res or thumbnail Blob
  if (item.fallbackBlob) return item.fallbackBlob;
  if (livePhoto?.fullBlob) return livePhoto.fullBlob;
  if (livePhoto?.thumbBlob) return livePhoto.thumbBlob;

  // 4. Last resort: fetch existing thumbnail/fullRes blob URL
  const candidateUrl = livePhoto?.fullResUrl || livePhoto?.thumbnailUrl || item.thumbnailUrl;
  if (candidateUrl) {
    try {
      const res = await fetch(candidateUrl);
      if (res.ok) {
        return await res.blob();
      }
    } catch {
      // Fall through to descriptive error
    }
  }

  throw new Error(
    item.fileHandle
      ? 'File handle permission expired or moved — re-open the source folder in the project and retry.'
      : 'Source RAW/image data is unavailable for this item.'
  );
}

const RAW_QUEUE_ROW_HEIGHT = 44;
const RAW_QUEUE_OVERSCAN = 8;
const QUEUE_GRID_COLS =
  'grid-cols-[54px_minmax(0,1fr)_150px_88px_185px]';

interface RawQueueRowProps {
  item: RawQueueItem;
  index: number;
  selected: boolean;
  onRowClick: (
    itemId: string,
    modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  ) => void;
  onRowContextMenu: (e: React.MouseEvent, itemId: string) => void;
}

const RawQueueRow = React.memo<RawQueueRowProps>(
  ({ item, index, selected, onRowClick, onRowContextMenu }) => {
    return (
      <div
        role="row"
        data-testid={`raw-queue-row-${index}`}
        data-selected={selected ? 'true' : 'false'}
        onClick={(e) =>
          onRowClick(item.id, {
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          })
        }
        onContextMenu={(e) => onRowContextMenu(e, item.id)}
        style={{ height: RAW_QUEUE_ROW_HEIGHT }}
        className={`grid ${QUEUE_GRID_COLS} items-center border-b border-neutral-800/60 text-xs cursor-pointer select-none [contain:layout_style_paint] transition-colors ${
          selected
            ? 'bg-amber-500/12 text-white'
            : 'hover:bg-[#1B1D21]/60 text-neutral-200'
        }`}
      >
        <div className="px-3 text-[11.5px] text-neutral-400 tabular-nums flex items-center gap-2">
          <span
            className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
              selected
                ? 'bg-amber-500 border-amber-400 text-neutral-950'
                : 'border-neutral-700 bg-[#0F1012]'
            }`}
          >
            {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
          </span>
          <span className="truncate">{index + 1}</span>
        </div>

        <div className="px-2 flex items-center gap-2.5 min-w-0">
          {item.thumbnailUrl ? (
            <img
              src={item.thumbnailUrl}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="w-10 h-7 rounded-[4px] object-cover bg-[#141518] border border-neutral-800 shrink-0"
            />
          ) : (
            <div className="w-10 h-7 rounded-[4px] bg-[#141518] border border-neutral-800 flex items-center justify-center text-[9px] font-semibold text-neutral-500 shrink-0">
              RAW
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-medium truncate tabular-nums">
              {item.filename}
            </div>
            {item.outputFilename && item.outputFilename !== item.filename && (
              <div className="text-[10.5px] text-emerald-400 truncate tabular-nums">
                → {item.outputFilename}
              </div>
            )}
          </div>
        </div>

        <div className="px-2 text-[11.5px] text-neutral-400 truncate">
          {item.sourceLabel}
        </div>

        <div className="px-2 text-[11.5px] text-neutral-400 text-right tabular-nums truncate">
          {formatBytes(item.fileSize)}
        </div>

        <div className="px-3 text-right truncate">
          {item.status === 'pending' && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/25 text-[10.5px] font-medium text-amber-300">
              Pending
            </span>
          )}
          {item.status === 'converting' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[10.5px] font-medium text-amber-300">
              <Loader2 className="w-3 h-3 animate-spin" />
              Converting
            </span>
          )}
          {item.status === 'done' && (
            <span
              title={item.outputMethod || 'Converted'}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[10.5px] font-medium text-emerald-300 tabular-nums"
            >
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {item.outputDims || 'Done'} · {formatBytes(item.outputSize)}
              </span>
            </span>
          )}
          {item.status === 'error' && (
            <span
              title={item.errorMessage}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/12 border border-rose-500/30 text-[10.5px] font-medium text-rose-300"
            >
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span className="truncate">{item.errorMessage || 'Error'}</span>
            </span>
          )}
        </div>
      </div>
    );
  }
);
RawQueueRow.displayName = 'RawQueueRow';

const RawConverterModalImpl: React.FC<RawConverterModalProps> = ({
  open,
  onClose,
  queue,
  onUpdateQueue,
  currentProjectId,
  currentProjectName,
  currentProjectPhotos,
  otherProjects,
  lastExportDirHandle,
  onRememberExportDirHandle,
  onOpenContextMenu,
  embedded = false,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [recursiveScan, setRecursiveScan] = useState(true);
  const [isDragOver, setIsDragOver] = useState(false);

  const [qualityLevel, setQualityLevel] = useState(12);
  const [conversionMode, setConversionMode] = useState<RawConversionMode>('embedded_auto');
  const [concurrency, setConcurrency] = useState(4);
  const [alwaysAskOutputDir, setAlwaysAskOutputDir] = useState(true);
  const [localOutputDirHandle, setLocalOutputDirHandle] = useState<any | null>(null);
  const [outputDirPath, setOutputDirPath] = useState<string>(() => loadSavedOutputDirPath());

  const [isConverting, setIsConverting] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [progressStats, setProgressStats] = useState<{
    done: number;
    errors: number;
    total: number;
    elapsedMs: number;
    etaMs: number;
    filesPerMin: number;
    folderLabel: string;
    fullOutputPath?: string;
    finished: boolean;
  } | null>(null);

  const [nativeFolderNotice, setNativeFolderNotice] = useState<string | null>(null);

  const abortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const addDropdownRef = useRef<HTMLDivElement>(null);
  const queueScrollRef = useRef<HTMLDivElement>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);

  // Refs for stable row callbacks (prevents re-rendering every row on selection changes)
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const anchorIdRef = useRef(anchorId);
  anchorIdRef.current = anchorId;
  const isConvertingRef = useRef(isConverting);
  isConvertingRef.current = isConverting;
  const onOpenContextMenuRef = useRef(onOpenContextMenu);
  onOpenContextMenuRef.current = onOpenContextMenu;

  const activeDirHandle = localOutputDirHandle || lastExportDirHandle;

  // Observe queue scroll container height for windowed virtualization
  useEffect(() => {
    if (!open) return;
    const el = queueScrollRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 320);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, queue.length > 0]);

  // Scroll viewport stays clean with zero retained output blob URLs

  // Prune selection when queue shrinks
  useEffect(() => {
    if (selectedIdsRef.current.size === 0) return;
    const validIds = new Set(queue.map((i) => i.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let removedAny = false;
      prev.forEach((id) => {
        if (!validIds.has(id)) removedAny = true;
      });
      if (!removedAny) return prev;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      return next;
    });
  }, [queue]);

  // Close +Add menu on outside click
  useEffect(() => {
    if (!addMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (addDropdownRef.current && !addDropdownRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [addMenuOpen]);

  // Keyboard management inside the modal (Ctrl+A, Delete/Backspace, Escape)
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA');

      if (e.key === 'Escape') {
        if (addMenuOpen) {
          e.preventDefault();
          e.stopPropagation();
          setAddMenuOpen(false);
        } else {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        return;
      }
      if (isInput) return;

      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        setSelectedIds(new Set(queue.map((q) => q.id)));
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdsRef.current.size > 0 && !isConverting) {
        e.preventDefault();
        const toRemove = selectedIdsRef.current;
        onUpdateQueue((prev) => removeItemsFromRawQueue(prev, toRemove));
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, addMenuOpen, queue, isConverting, onClose, onUpdateQueue]);

  const counts = useMemo(() => {
    let pending = 0;
    let processing = 0;
    let done = 0;
    let error = 0;
    for (const q of queue) {
      if (q.status === 'pending') pending++;
      else if (q.status === 'converting') processing++;
      else if (q.status === 'done') done++;
      else if (q.status === 'error') error++;
    }
    return { pending, processing, done, error };
  }, [queue]);

  const addIncomingItems = useCallback(
    (incoming: RawQueueItem[]) => {
      if (incoming.length === 0) return;
      onUpdateQueue((prev) => addItemsToRawQueue(prev, incoming).nextQueue);
      setStatusError(null);
    },
    [onUpdateQueue]
  );

  const handleAddFromCurrentProject = () => {
    const items = currentProjectPhotos.map((p) =>
      photoAssetToRawQueueItem(p, currentProjectId, currentProjectName, 'catalog')
    );
    addIncomingItems(items);
    setAddMenuOpen(false);
  };

  const handleAddFromOtherProject = (proj: OtherProjectSource) => {
    const items = proj.photos.map((p) =>
      photoAssetToRawQueueItem(p, proj.id, proj.name, 'other_project')
    );
    addIncomingItems(items);
    setAddMenuOpen(false);
  };

  const handleAddLocalFiles = (files: FileList | File[]) => {
    const rawItems: RawQueueItem[] = [];
    for (const file of Array.from(files)) {
      if (isRawConverterFilename(file.name)) {
        rawItems.push(diskFileToRawQueueItem(file, 'Local File'));
      }
    }
    if (rawItems.length === 0) {
      setStatusError(
        `No supported RAW files found (${Array.from(RAW_CONVERTER_EXTENSIONS).map((e) => '.' + e.toUpperCase()).join(', ')}).`
      );
      return;
    }
    addIncomingItems(rawItems);
  };

  const handlePickLocalFolder = async () => {
    setAddMenuOpen(false);
    setStatusError(null);
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        const dir = await (window as any).showDirectoryPicker({ mode: 'read' });
        if (!dir) return;
        const handles = await scanDirectoryForRawHandles(dir, recursiveScan);
        if (handles.length === 0) {
          setStatusError(`No RAW files found in "${dir.name}".`);
          return;
        }
        const items = handles.map((h) => diskFileToRawQueueItem(h, dir.name));
        addIncomingItems(items);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setStatusError(err?.message || 'Could not scan selected folder.');
        }
      }
    } else {
      folderInputRef.current?.click();
    }
  };

  const handleChooseOutputDir = async () => {
    setStatusError(null);
    const native = getLumiNative();
    if (native) {
      try {
        const picked = await native.fs.pickDirectory(outputDirPath || undefined);
        if (picked) {
          setOutputDirPath(picked);
          saveOutputDirPath(picked);
        }
      } catch {
        setStatusError('Could not pick output directory.');
      }
      return;
    }
    const pickRes = await pickDirectorySafe(activeDirHandle, 'luminance-raw-export');
    if (pickRes.status === 'picked' && pickRes.handle) {
      setLocalOutputDirHandle(pickRes.handle);
      onRememberExportDirHandle(pickRes.handle);
    } else if (pickRes.status === 'blocked_iframe') {
      setStatusError(
        'Folder picker is blocked in embedded previews. Output JPEGs will download directly to your Downloads folder.'
      );
    } else if (pickRes.status === 'error') {
      setStatusError('Could not pick output directory.');
    }
  };

  const runConversionBatch = useCallback(
    async (targetItemIds?: Set<string>) => {
      if (isConverting || queue.length === 0) return;
      setStatusError(null);

      const itemsToRun = queue.filter((item) => {
        if (targetItemIds && targetItemIds.size > 0) {
          return targetItemIds.has(item.id);
        }
        return item.status !== 'done';
      });

      if (itemsToRun.length === 0) {
        setStatusError('No pending items to convert. Select items or clear completed rows.');
        return;
      }

      // Build live lookup map from currently loaded projects so stale queue handles can use fresh File/Blob objects
      const livePhotoMap = new Map<string, PhotoAsset>();
      for (const p of currentProjectPhotos) {
        livePhotoMap.set(`${currentProjectId}:${p.id}`, p);
      }
      for (const proj of otherProjects) {
        for (const p of proj.photos) {
          livePhotoMap.set(`${proj.id}:${p.id}`, p);
        }
      }

      // Pre-check/request read permission on queued handles once inside this user gesture
      const checkedHandles = new Set<any>();
      for (const item of itemsToRun) {
        if (!item.fileObj && item.fileHandle && !checkedHandles.has(item.fileHandle)) {
          checkedHandles.add(item.fileHandle);
          await ensureHandleReadPermission(item.fileHandle, true);
          // Usually all handles share permission state; don't spam prompts after first check
          break;
        }
      }

      // Always prompt for output directory on export when enabled or none chosen yet
      const native = getLumiNative();
      let targetNativeDirPath = outputDirPath;
      let targetDir = activeDirHandle;

      if (native) {
        if (alwaysAskOutputDir || !targetNativeDirPath) {
          const picked = await native.fs.pickDirectory(targetNativeDirPath || undefined);
          if (!picked) return; // User cancelled picker
          targetNativeDirPath = picked;
          setOutputDirPath(picked);
          saveOutputDirPath(picked);
        }
        targetDir = null;
      } else {
        const hasDirPicker = typeof (window as any).showDirectoryPicker === 'function';
        if (hasDirPicker && (alwaysAskOutputDir || !targetDir)) {
          const pickRes = await pickDirectorySafe(activeDirHandle, 'luminance-raw-export');
          if (pickRes.status === 'cancelled') return; // User cancelled picker
          if (pickRes.status === 'picked' && pickRes.handle) {
            targetDir = pickRes.handle;
            setLocalOutputDirHandle(pickRes.handle);
            onRememberExportDirHandle(pickRes.handle);
          } else {
            // Embedded iframe or unavailable picker -> seamlessly download JPEGs directly
            targetDir = null;
          }
        }
      }

      abortRef.current = false;
      setIsConverting(true);

      const fullOutputPath = native && targetNativeDirPath ? targetNativeDirPath : undefined;
      const folderLabel = fullOutputPath
        ? fullOutputPath
        : targetDir
        ? `${targetDir.name}/`
        : 'Browser Downloads/';
      const existingNames = new Set<string>();
      if (native && targetNativeDirPath) {
        try {
          const entries = await native.fs.listDir(targetNativeDirPath);
          for (const entry of entries) {
            if (entry.isFile && entry.name) existingNames.add(entry.name.toLowerCase());
          }
        } catch {
          // Proceed with empty set if dir listing fails
        }
      } else if (targetDir) {
        const list = await listDirectoryFilenames(targetDir);
        for (const n of list) existingNames.add(n);
      }

      const startTime = performance.now();
      let doneCount = 0;
      let errorCount = 0;
      const totalCount = itemsToRun.length;

      setProgressStats({
        done: 0,
        errors: 0,
        total: totalCount,
        elapsedMs: 0,
        etaMs: 0,
        filesPerMin: 0,
        folderLabel,
        fullOutputPath,
        finished: false,
      });

      // Reset target items to pending
      const targetIdSet = new Set(itemsToRun.map((i) => i.id));
      onUpdateQueue((prev) =>
        prev.map((q) =>
          targetIdSet.has(q.id)
            ? { ...q, status: 'pending', errorMessage: undefined, outputDims: undefined }
            : q
        )
      );

      let cursor = 0;
      const workerCount = Math.max(1, Math.min(concurrency, totalCount));
      const pendingPatchMap = new Map<string, Partial<RawQueueItem>>();
      let flushTimer: number | null = null;

      const flushConversionUpdates = (forceFinished = false) => {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (pendingPatchMap.size > 0) {
          const batch = new Map(pendingPatchMap);
          pendingPatchMap.clear();
          onUpdateQueue((prev) =>
            prev.map((q) => {
              const patch = batch.get(q.id);
              return patch ? { ...q, ...patch } : q;
            })
          );
        }
        const finished = doneCount + errorCount;
        const elapsedMs = performance.now() - startTime;
        const avgPerFile = elapsedMs / Math.max(1, finished);
        const etaMs = avgPerFile * Math.max(0, totalCount - finished);
        const filesPerMin =
          elapsedMs > 0 ? Math.round(finished / (elapsedMs / 60000)) : 0;

        setProgressStats({
          done: doneCount,
          errors: errorCount,
          total: totalCount,
          elapsedMs,
          etaMs,
          filesPerMin,
          folderLabel,
          fullOutputPath,
          finished: forceFinished || finished === totalCount,
        });
      };

      const scheduleFlush = () => {
        if (flushTimer !== null) return;
        flushTimer = window.setTimeout(() => {
          flushTimer = null;
          flushConversionUpdates(false);
        }, 100);
      };

      const worker = async () => {
        while (!abortRef.current) {
          const myIdx = cursor++;
          if (myIdx >= totalCount) break;
          const item = itemsToRun[myIdx];

          pendingPatchMap.set(item.id, { status: 'converting' });
          scheduleFlush();

          try {
            const livePhoto = item.photoId
              ? livePhotoMap.get(`${item.projectId || currentProjectId}:${item.photoId}`)
              : undefined;
            const sourceBlob = await resolveQueueItemBlob(item, livePhoto);
            const result = await processRawBlobToJpeg(sourceBlob, conversionMode, qualityLevel);
            if (abortRef.current) break;

            const desiredName = buildRawOutputJpegFilename(item.filename);
            const finalName = resolveNonCollidingFilename(desiredName, existingNames);
            existingNames.add(finalName.toLowerCase());

            if (native && targetNativeDirPath) {
              const bytes = new Uint8Array(await result.blob.arrayBuffer());
              const outFilePath = joinOutputPath(targetNativeDirPath, finalName);
              await native.fs.writeFile(outFilePath, bytes);
            } else if (targetDir && typeof targetDir.getFileHandle === 'function') {
              const outHandle = await targetDir.getFileHandle(finalName, { create: true });
              const writable = await outHandle.createWritable();
              await writable.write(result.blob);
              await writable.close();
            } else {
              const dlUrl = URL.createObjectURL(result.blob);
              const a = document.createElement('a');
              a.href = dlUrl;
              a.download = finalName;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => URL.revokeObjectURL(dlUrl), 5000);
            }

            doneCount++;
            pendingPatchMap.set(item.id, {
              status: 'done',
              outputFilename: finalName,
              outputDims: result.dims,
              outputSize: result.blob.size,
              outputMethod: result.method,
              errorMessage: undefined,
            });
          } catch (err: any) {
            errorCount++;
            pendingPatchMap.set(item.id, {
              status: 'error',
              errorMessage: err?.message || 'Conversion failed',
            });
          }

          scheduleFlush();
        }
      };

      try {
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      } finally {
        flushConversionUpdates(true);
        setIsConverting(false);
      }
    },
    [
      isConverting,
      queue,
      activeDirHandle,
      outputDirPath,
      alwaysAskOutputDir,
      onRememberExportDirHandle,
      onUpdateQueue,
      concurrency,
      conversionMode,
      qualityLevel,
    ]
  );

  const runConversionBatchRef = useRef(runConversionBatch);
  runConversionBatchRef.current = runConversionBatch;

  const handleSelectAll = useCallback(() => {
    setSelectedIds(new Set(queueRef.current.map((q) => q.id)));
  }, []);

  const handleDeselectAll = useCallback(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
    setAnchorId(null);
  }, []);

  const handleRowClick = useCallback(
    (
      itemId: string,
      modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
    ) => {
      const res = computeQueueSelection(
        queueRef.current,
        selectedIdsRef.current,
        anchorIdRef.current,
        itemId,
        modifiers
      );
      setSelectedIds(res.selectedIds);
      setAnchorId(res.anchorId);
    },
    []
  );

  const handleRowContextMenu = useCallback(
    (e: React.MouseEvent, itemId: string) => {
      const openMenu = onOpenContextMenuRef.current;
      if (!openMenu) return;
      const currentQueue = queueRef.current;
      const item = currentQueue.find((q) => q.id === itemId);
      if (!item) return;

      e.preventDefault();
      e.stopPropagation();

      let effectiveSelection = selectedIdsRef.current;
      if (!effectiveSelection.has(item.id)) {
        effectiveSelection = new Set([item.id]);
        setSelectedIds(effectiveSelection);
        setAnchorId(item.id);
      }
      const selCount = effectiveSelection.size;
      const convertingNow = isConvertingRef.current;

      const menuItems: ContextMenuItem[] = [
        { id: 'hdr', type: 'header', label: selCount > 1 ? `${selCount} Queue Items` : item.filename },
        {
          id: 'raw-convert-selected',
          label: selCount > 1 ? `Convert ${selCount} Selected Now` : 'Convert This File Now',
          icon: <Play className="w-3.5 h-3.5 text-emerald-400" />,
          disabled: convertingNow,
          onSelect: () => runConversionBatchRef.current(new Set(effectiveSelection)),
        },
        { id: 'sep1', type: 'separator' },
        {
          id: 'raw-move-top',
          label: 'Move to Top of Queue',
          icon: <ArrowUpToLine className="w-3.5 h-3.5" />,
          disabled: convertingNow,
          onSelect: () => onUpdateQueue((prev) => moveQueueItems(prev, effectiveSelection, 'top')),
        },
        {
          id: 'raw-move-bottom',
          label: 'Move to Bottom of Queue',
          icon: <ArrowDownToLine className="w-3.5 h-3.5" />,
          disabled: convertingNow,
          onSelect: () => onUpdateQueue((prev) => moveQueueItems(prev, effectiveSelection, 'bottom')),
        },
        { id: 'sep2', type: 'separator' },
        {
          id: 'raw-select-all',
          label: 'Select All Queue Items',
          icon: <CheckSquare className="w-3.5 h-3.5" />,
          shortcut: 'Ctrl+A',
          onSelect: handleSelectAll,
        },
        {
          id: 'raw-clear-selection',
          label: 'Deselect All',
          icon: <Square className="w-3.5 h-3.5" />,
          disabled: effectiveSelection.size === 0,
          onSelect: handleDeselectAll,
        },
        { id: 'sep3', type: 'separator' },
        {
          id: 'raw-remove-selected',
          label: selCount > 1 ? `Remove ${selCount} from Queue` : 'Remove from Queue',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          shortcut: 'Del',
          danger: true,
          disabled: convertingNow,
          onSelect: () => {
            onUpdateQueue((prev) => removeItemsFromRawQueue(prev, effectiveSelection));
            setSelectedIds(new Set());
          },
        },
      ];
      openMenu(e, menuItems);
    },
    [onUpdateQueue, handleSelectAll, handleDeselectAll]
  );

  const handleOpenOutputFolder = async () => {
    const target =
      progressStats?.fullOutputPath ||
      outputDirPath ||
      progressStats?.folderLabel ||
      activeDirHandle?.name ||
      '';
    if (!target) {
      setNativeFolderNotice('Choose an output folder first.');
      window.setTimeout(() => setNativeFolderNotice(null), 4000);
      return;
    }
    const openedNative = await tryOpenNativeFolderInExe(target);
    if (!openedNative) {
      const isElectron = Boolean(typeof window !== 'undefined' && window.lumiNative?.isElectron);
      setNativeFolderNotice(
        isElectron
          ? `Could not locate "${target}" on disk. Choose an output folder first.`
          : `Saved to ${target}. Direct folder opening works inside the desktop .EXE app.`
      );
      window.setTimeout(() => setNativeFolderNotice(null), 4500);
    }
  };

  if (!open) return null;

  const pct =
    progressStats && progressStats.total > 0
      ? Math.round(((progressStats.done + progressStats.errors) / progressStats.total) * 100)
      : 0;

  return (
    <div
      role={embedded ? 'region' : 'dialog'}
      aria-label="Batch RAW to JPEG Converter"
      data-testid="raw-converter-modal"
      onClick={embedded ? undefined : onClose}
      className={
        embedded
          ? 'flex-1 min-h-0 min-w-0 h-full w-full bg-[#0F1012] flex flex-col overflow-hidden'
          : 'fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4'
      }
    >
      {/* Hidden inputs for local files / folder fallback */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={Array.from(RAW_CONVERTER_EXTENSIONS)
          .map((ext) => `.${ext}`)
          .join(',')}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            handleAddLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as any)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            handleAddLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!isDragOver) setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
          if (e.dataTransfer?.files?.length) {
            handleAddLocalFiles(e.dataTransfer.files);
          }
        }}
        className={
          embedded
            ? `flex-1 min-h-0 min-w-0 w-full h-full bg-[#0F1012] flex flex-col overflow-hidden ${
                isDragOver ? 'ring-2 ring-inset ring-amber-400/60' : ''
              }`
            : `w-full max-w-5xl max-h-[90vh] bg-[#141518] border rounded-xl flex flex-col overflow-hidden ${
                isDragOver ? 'border-amber-400 ring-2 ring-amber-400/40' : 'border-neutral-800'
              }`
        }
      >
        {/* Minimal Header */}
        <div className="px-6 py-3.5 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#1B1D21] border border-neutral-800 flex items-center justify-center shrink-0">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <h2 className="text-[15px] font-semibold text-white truncate">
              RAW Converter
            </h2>
            <span
              data-testid="raw-queue-header-count"
              className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-amber-300 tabular-nums"
            >
              {queue.length}
            </span>
          </div>
          {!embedded && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close RAW Converter"
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Action Bar */}
        <div className="px-6 py-3 bg-[#0F1012] border-b border-neutral-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {/* + Add Files Dropdown */}
            <div ref={addDropdownRef} className="relative">
              <button
                type="button"
                data-testid="raw-add-menu-btn"
                onClick={() => setAddMenuOpen((o) => !o)}
                className="h-8 px-3.5 rounded-md bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Add Files</span>
              </button>

              {addMenuOpen && (
                <div
                  data-testid="raw-add-dropdown"
                  className="absolute left-0 top-9 z-40 w-64 rounded-lg bg-[#141518] border border-neutral-700 shadow-2xl p-1.5 space-y-0.5"
                >
                  <button
                    type="button"
                    data-testid="raw-add-current-project-btn"
                    onClick={handleAddFromCurrentProject}
                    disabled={currentProjectPhotos.length === 0}
                    className="w-full px-2.5 py-2 rounded-md text-left text-xs text-neutral-100 hover:bg-amber-500/12 hover:text-amber-200 disabled:opacity-40 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FileImage className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">Current: {currentProjectName}</span>
                    </span>
                    <span className="text-[11px] text-neutral-400 tabular-nums">
                      {currentProjectPhotos.length}
                    </span>
                  </button>

                  {otherProjects.length > 0 && (
                    <div className="pt-1 mt-1 border-t border-neutral-800 space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                        Other Projects
                      </div>
                      {otherProjects.map((proj) => (
                        <button
                          key={proj.id}
                          type="button"
                          data-testid={`raw-add-project-${proj.id}`}
                          onClick={() => handleAddFromOtherProject(proj)}
                          disabled={proj.photos.length === 0}
                          className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-neutral-200 hover:bg-[#1B1D21] disabled:opacity-40 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <span className="truncate">{proj.name}</span>
                          <span className="text-[11px] text-neutral-400 tabular-nums">
                            {proj.photos.length}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pt-1 mt-1 border-t border-neutral-800 space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      Local Disk
                    </div>
                    <button
                      type="button"
                      data-testid="raw-add-local-files-btn"
                      onClick={() => {
                        setAddMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-neutral-200 hover:bg-[#1B1D21] flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-neutral-400" />
                      <span>Select Local RAW Files...</span>
                    </button>
                    <button
                      type="button"
                      data-testid="raw-add-local-folder-btn"
                      onClick={handlePickLocalFolder}
                      className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-neutral-200 hover:bg-[#1B1D21] flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-neutral-400" />
                      <span>Scan Local RAW Folder...</span>
                    </button>
                    <label className="px-2.5 py-1 flex items-center justify-between text-[11px] text-neutral-400 cursor-pointer">
                      <span>Include subfolders</span>
                      <input
                        type="checkbox"
                        checked={recursiveScan}
                        onChange={(e) => setRecursiveScan(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-neutral-600 bg-[#0F1012] accent-amber-500"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              data-testid="raw-remove-selected-btn"
              onClick={() => {
                onUpdateQueue((prev) => removeItemsFromRawQueue(prev, selectedIds));
                setSelectedIds(new Set());
              }}
              disabled={selectedIds.size === 0 || isConverting}
              className="h-8 px-3 rounded-md bg-[#141518] hover:bg-rose-500/15 disabled:opacity-40 border border-neutral-800 hover:border-rose-500/40 text-xs font-medium text-neutral-200 hover:text-rose-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5 text-neutral-400" />
              <span>Remove{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}</span>
            </button>

            <button
              type="button"
              data-testid="raw-select-all-btn"
              onClick={handleSelectAll}
              disabled={queue.length === 0 || selectedIds.size === queue.length}
              className="h-8 px-3 rounded-md bg-[#141518] hover:bg-[#1B1D21] disabled:opacity-40 border border-neutral-800 text-xs font-medium text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Select All
            </button>

            <button
              type="button"
              data-testid="raw-deselect-all-btn"
              onClick={handleDeselectAll}
              disabled={selectedIds.size === 0}
              className="h-8 px-3 rounded-md bg-[#141518] hover:bg-[#1B1D21] disabled:opacity-40 border border-neutral-800 text-xs font-medium text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Deselect All
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="text-neutral-400 tabular-nums">
              {counts.pending} Pending
              {counts.done > 0 ? ` · ${counts.done} Done` : ''}
              {counts.error > 0 ? ` · ${counts.error} Err` : ''}
            </span>
            <button
              type="button"
              data-testid="raw-clear-all-btn"
              onClick={() => {
                onUpdateQueue([]);
                setSelectedIds(new Set());
                setProgressStats(null);
              }}
              disabled={queue.length === 0 || isConverting}
              className="h-8 px-2.5 rounded-md text-neutral-300 hover:text-white hover:bg-[#1B1D21] disabled:opacity-40 font-medium transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Clear Queue
            </button>
          </div>
        </div>

        {/* Virtualized Queue Table */}
        {(() => {
          const totalHeight = queue.length * RAW_QUEUE_ROW_HEIGHT;
          const visibleStart = Math.max(
            0,
            Math.floor(scrollTop / RAW_QUEUE_ROW_HEIGHT) - RAW_QUEUE_OVERSCAN
          );
          const visibleEnd = Math.min(
            queue.length,
            Math.ceil((scrollTop + viewportHeight) / RAW_QUEUE_ROW_HEIGHT) +
              RAW_QUEUE_OVERSCAN
          );
          const topSpacer = visibleStart * RAW_QUEUE_ROW_HEIGHT;
          const bottomSpacer = Math.max(
            0,
            totalHeight - visibleEnd * RAW_QUEUE_ROW_HEIGHT
          );
          const visibleSlice = queue.slice(visibleStart, visibleEnd);

          return (
            <div
              className={`flex-1 min-h-[220px] flex flex-col bg-[#0F1012] overflow-hidden ${
                embedded ? '' : 'max-h-[380px]'
              }`}
            >
              {queue.length > 0 && (
                <div
                  className={`grid ${QUEUE_GRID_COLS} items-center bg-[#141518] border-b border-neutral-800/80 text-[10.5px] font-medium uppercase tracking-wider text-neutral-500 shrink-0 select-none`}
                >
                  <div className="px-3 py-2">#</div>
                  <div className="px-2 py-2">File</div>
                  <div className="px-2 py-2">Source</div>
                  <div className="px-2 py-2 text-right">Size</div>
                  <div className="px-3 py-2 text-right">Status</div>
                </div>
              )}

              <div
                ref={queueScrollRef}
                data-testid="raw-queue-list"
                onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                className="flex-1 overflow-y-auto overscroll-contain"
              >
                {queue.length === 0 ? (
                  <div className="h-full min-h-[220px] flex flex-col items-center justify-center p-8 text-center space-y-2 select-none">
                    <FileImage className="w-9 h-9 text-neutral-600" />
                    <p className="text-sm font-medium text-neutral-300">
                      Queue list is empty
                    </p>
                    <p className="text-xs text-neutral-500 max-w-md">
                      Click <strong className="text-amber-300">+ Add Files</strong> to pull photos from your catalog, another project, or local disk — or drag &amp; drop RAW files right here.
                    </p>
                  </div>
                ) : (
                  <div
                    role="rowgroup"
                    style={{
                      paddingTop: topSpacer,
                      paddingBottom: bottomSpacer,
                    }}
                  >
                    {visibleSlice.map((item, offset) => {
                      const idx = visibleStart + offset;
                      return (
                        <RawQueueRow
                          key={item.id}
                          item={item}
                          index={idx}
                          selected={selectedIds.has(item.id)}
                          onRowClick={handleRowClick}
                          onRowContextMenu={handleRowContextMenu}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Bottom 3-Card Settings Panel */}
        <div className="px-6 py-4 bg-[#141518] border-t border-neutral-800/80 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[1.05fr_1fr_1.7fr] gap-3 shrink-0">
          {/* Card 1: Destination */}
          <div className="p-3 rounded-xl bg-[#0F1012] border border-neutral-800 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-neutral-200">Destination</span>
              <button
                type="button"
                role="switch"
                aria-checked={alwaysAskOutputDir}
                onClick={() => setAlwaysAskOutputDir((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400 cursor-pointer"
              >
                <span
                  className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${
                    alwaysAskOutputDir ? 'bg-amber-500 justify-end' : 'bg-neutral-700 justify-start'
                  }`}
                >
                  <span className="w-3 h-3 rounded-full bg-white shadow-sm" />
                </span>
                <span>Always ask</span>
              </button>
            </div>
            <button
              type="button"
              onClick={handleChooseOutputDir}
              className="w-full h-8 px-3 rounded-md bg-[#141518] hover:bg-[#1B1D21] border border-neutral-800 text-xs text-neutral-300 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="truncate" title={outputDirPath || activeDirHandle?.name || ''}>
                {outputDirPath || (activeDirHandle ? activeDirHandle.name : 'Choose output folder...')}
              </span>
              <FolderOpen className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            </button>
          </div>

          {/* Card 2: JPEG Quality */}
          <div className="p-3 rounded-xl bg-[#0F1012] border border-neutral-800 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-neutral-200">JPEG Quality</span>
              <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-amber-300 tabular-nums truncate">
                {JPEG_QUALITY_LEVELS[qualityLevel].label}
              </span>
            </div>
            <div className="h-8 flex items-center">
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={qualityLevel}
                onChange={(e) => setQualityLevel(Number(e.target.value))}
                aria-label="JPEG quality level"
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>
          </div>

          {/* Card 3: Settings (Method + Concurrency) */}
          <div className="p-3 rounded-xl bg-[#0F1012] border border-neutral-800 flex flex-col justify-between gap-2.5 md:col-span-2 lg:col-span-1">
            <div className="text-xs font-semibold text-neutral-200">Settings</div>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
              <select
                value={conversionMode}
                onChange={(e) => setConversionMode(e.target.value as RawConversionMode)}
                aria-label="RAW conversion method"
                className="h-8 px-2.5 rounded-md bg-[#141518] border border-neutral-800 text-xs text-neutral-200 focus:outline-none focus:border-amber-500/70 min-w-[205px] shrink-0 cursor-pointer"
              >
                <option value="embedded_auto">Method: Smart Embedded (Fastest)</option>
                <option value="raw_linear">Method: Full Sensor Linear (LibRaw)</option>
                <option value="raw_ahd">Method: Full Sensor AHD (Detail)</option>
              </select>

              <div className="flex-1 min-w-[150px] flex items-center gap-2.5">
                <span className="text-[11px] text-neutral-400 whitespace-nowrap tabular-nums">
                  Concurrency: {concurrency} worker{concurrency === 1 ? '' : 's'}
                </span>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  aria-label="Parallel conversion workers"
                  className="flex-1 min-w-[70px] accent-amber-500 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Inline notices / errors / progress */}
        {nativeFolderNotice && (
          <div className="mx-6 mb-2 px-3 py-2 rounded-lg bg-[#141518] border border-neutral-800 text-[11px] text-neutral-300">
            {nativeFolderNotice}
          </div>
        )}

        {statusError && (
          <div className="mx-6 mb-2 px-3 py-2 rounded-lg bg-rose-500/12 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{statusError}</span>
          </div>
        )}

        {progressStats && (
          <div className="px-6 py-2.5 bg-[#0F1012] border-t border-neutral-800/80 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="text-neutral-300">
                {progressStats.finished ? 'Completed' : 'Converting'} ·{' '}
                <strong className="text-emerald-300">{progressStats.done}</strong>/{progressStats.total}
                {progressStats.errors > 0 ? (
                  <span className="text-rose-400"> · {progressStats.errors} err</span>
                ) : null}
                <span className="text-neutral-500"> · {progressStats.folderLabel}</span>
              </span>
              <span className="text-neutral-400 tabular-nums">
                {pct}% · Elapsed {formatDurationMs(progressStats.elapsedMs)}
                {!progressStats.finished ? ` · ETA ${formatDurationMs(progressStats.etaMs)}` : ''}
                {progressStats.filesPerMin > 0 ? ` · ${progressStats.filesPerMin}/min` : ''}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden">
              <div
                style={{ width: `${pct}%` }}
                className={`h-full transition-all duration-150 ${
                  progressStats.errors > 0 && progressStats.finished
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                }`}
              />
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-6 py-3 bg-[#141518] border-t border-neutral-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-neutral-500">
            Shift + Click for multi-select · Right-click for options
          </div>

          <div className="flex items-center gap-2">
            {progressStats?.finished && (
              <button
                type="button"
                data-testid="raw-open-folder-btn"
                onClick={handleOpenOutputFolder}
                className="h-8 px-3 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Open Folder</span>
              </button>
            )}

            {!embedded && (
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-4 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
              >
                Close
              </button>
            )}

            {isConverting ? (
              <button
                type="button"
                data-testid="raw-stop-btn"
                onClick={() => {
                  abortRef.current = true;
                }}
                className="h-8 px-4 rounded-md bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="raw-start-convert-btn"
                disabled={queue.length === 0}
                onClick={() => runConversionBatch()}
                className="h-8 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>
                  Convert {queue.length} File{queue.length === 1 ? '' : 's'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const RawConverterModal = React.memo(
  RawConverterModalImpl,
  (prev, next) => !prev.open && !next.open
);
RawConverterModal.displayName = 'RawConverterModal';
