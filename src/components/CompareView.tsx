import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Film,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Repeat2,
  Rows2,
  SlidersHorizontal,
  Star,
  Unlink2,
  X,
} from 'lucide-react';
import { PhotoAsset } from '../types/studio';
import {
  applyCompareTransformDelta,
  CompareDisplayMode,
  CompareOrientation,
  ComparePaneTransform,
  CompareSlotCount,
  resolveCompareSlotIds,
  sanitizeCompareDisplayMode,
} from '../utils/exifAndRating';
import {
  getCachedTrueFullResPreview,
  getCachedTrueRawPreview,
  resolveTrueFullResPreview,
  resolveTrueRawDemosaicPreview,
} from '../utils/rawPreviewCache';
import {
  formatPreviewSourceLabel,
  isTrueRawSource,
  RAW_DEEP_ZOOM_DEBOUNCE_MS,
  shouldTriggerRawDeepZoomUpgrade,
} from '../utils/developerMode';
import { logInfo } from '../utils/debugLogger';
import { useHorizontalWheelScroll } from '../utils/useHorizontalWheelScroll';

interface CompareViewProps {
  leftPhoto: PhotoAsset | null;
  rightPhoto: PhotoAsset | null;
  allVisiblePhotos: PhotoAsset[];
  onSetLeftPhotoId: (id: string) => void;
  onSetRightPhotoId: (id: string) => void;
  onSwap: () => void;
  onClose: () => void;
  onSetRating: (photoId: string, rating: number) => void;
  onToggleReject: (photoId: string) => void;
  onPickKeep: (photoId: string) => void;
  onHoverPhotoChange?: (photoId: string | null) => void;
  topBarLeftSlot?: React.ReactNode;
  showPreviewSourceBadge?: boolean;
  forceTrueRaw?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

const DEFAULT_TF: ComparePaneTransform = { zoom: 1, pan: { x: 0, y: 0 } };
const SLOT_COUNTS: CompareSlotCount[] = [2, 3, 4];

export const CompareView: React.FC<CompareViewProps> = ({
  leftPhoto,
  rightPhoto,
  allVisiblePhotos,
  onSetLeftPhotoId,
  onSetRightPhotoId,
  onSwap,
  onClose,
  onSetRating,
  onToggleReject,
  onPickKeep,
  onHoverPhotoChange,
  topBarLeftSlot,
  showPreviewSourceBadge = false,
  forceTrueRaw = false,
  isFullscreen = false,
  onToggleFullscreen,
}) => {
  const [slotCount, setSlotCount] = useState<CompareSlotCount>(2);
  const [displayMode, setDisplayMode] = useState<CompareDisplayMode>('side-by-side');
  const [orientation, setOrientation] = useState<CompareOrientation>('horizontal');
  const [abFlipSlot, setAbFlipSlot] = useState<0 | 1>(0);
  const [syncZoomPan, setSyncZoomPan] = useState(true);
  const [pinFirst, setPinFirst] = useState(true);
  const [activeSlotIdx, setActiveSlotIdx] = useState<number>(0);
  const [hoveredSlotIdx, setHoveredSlotIdx] = useState<number>(0);
  const [showFilmstrip, setShowFilmstrip] = useState<boolean>(true);
  const [openPickerSlot, setOpenPickerSlot] = useState<number | null>(null);
  const [pickerSearch, setPickerSearch] = useState<string>('');
  const [dropHoverSlot, setDropHoverSlot] = useState<number | null>(null);
  const [overlaySplit, setOverlaySplit] = useState<number>(50);
  const [isDraggingOverlay, setIsDraggingOverlay] = useState<boolean>(false);
  const [isCtrlHeld, setIsCtrlHeld] = useState<boolean>(false);
  const [isZHeld, setIsZHeld] = useState<boolean>(false);

  // Extra photo IDs for slots 3 and 4 (slots 0 and 1 stay synced with parent left/right IDs)
  const [extraSlotIds, setExtraSlotIds] = useState<[string | null, string | null]>([null, null]);

  // Per-slot transforms supporting independent Ctrl alignment offsets
  const [transforms, setTransforms] = useState<ComparePaneTransform[]>([
    { ...DEFAULT_TF },
    { ...DEFAULT_TF },
    { ...DEFAULT_TF },
    { ...DEFAULT_TF },
  ]);

  // Upgraded true 100% native RAW preview URLs keyed by photo.id
  const [trueFullResUrls, setTrueFullResUrls] = useState<Record<string, string>>({});
  const [trueFullResMeta, setTrueFullResMeta] = useState<
    Record<string, { source: string; width: number; height: number; decodeMs?: number }>
  >({});
  const [trueRawStatus, setTrueRawStatus] = useState<Record<string, 'decoding' | 'ready'>>({});
  const trueFullResMetaRef = useRef(trueFullResMeta);
  trueFullResMetaRef.current = trueFullResMeta;
  const fullResControllersRef = useRef<Map<string, AbortController>>(new Map());
  const trueRawControllersRef = useRef<Map<string, AbortController>>(new Map());
  const trueRawTimersRef = useRef<Map<string, number>>(new Map());
  const rawReadyTimersRef = useRef<Record<string, number>>({});
  const filmstripScrollRef = useHorizontalWheelScroll<HTMLDivElement>();
  const overlayContainerRef = useRef<HTMLDivElement>(null);

  const zRestoreRef = useRef<ComparePaneTransform[] | null>(null);
  const cursorRelRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    slotIdx: number;
    startX: number;
    startY: number;
    originPan: { x: number; y: number };
    lastClientX: number;
    lastClientY: number;
    independent: boolean;
  } | null>(null);

  const effectiveDisplayMode = sanitizeCompareDisplayMode(displayMode, slotCount);

  const photoMap = useMemo(() => {
    const map = new Map<string, PhotoAsset>();
    for (const p of allVisiblePhotos) map.set(p.id, p);
    return map;
  }, [allVisiblePhotos]);

  const visibleIds = useMemo(() => allVisiblePhotos.map((p) => p.id), [allVisiblePhotos]);

  const resolvedSlotIds = useMemo(() => {
    return resolveCompareSlotIds(
      visibleIds,
      [leftPhoto?.id || null, rightPhoto?.id || null, extraSlotIds[0], extraSlotIds[1]],
      slotCount
    );
  }, [visibleIds, leftPhoto?.id, rightPhoto?.id, extraSlotIds, slotCount]);

  const slotPhotos = useMemo(
    () => resolvedSlotIds.map((id) => (id ? photoMap.get(id) || null : null)),
    [resolvedSlotIds, photoMap]
  );

  // Auto-switch Overlay Slider back to Side-by-Side whenever slot count changes to 3 or 4
  const handleChangeSlotCount = useCallback((nextCount: CompareSlotCount) => {
    setSlotCount(nextCount);
    setDisplayMode((prev) => sanitizeCompareDisplayMode(prev, nextCount));
    setActiveSlotIdx((prev) => (prev >= nextCount ? 0 : prev));
    setOpenPickerSlot(null);
  }, []);

  const setSlotPhotoId = useCallback(
    (slotIdx: number, photoId: string) => {
      if (slotIdx === 0) {
        onSetLeftPhotoId(photoId);
      } else if (slotIdx === 1) {
        onSetRightPhotoId(photoId);
      } else {
        setExtraSlotIds((prev) => {
          const next: [string | null, string | null] = [...prev];
          next[slotIdx - 2] = photoId;
          return next;
        });
      }
      setOpenPickerSlot(null);
      setPickerSearch('');
    },
    [onSetLeftPhotoId, onSetRightPhotoId]
  );

  const handleResetAllTransforms = useCallback(() => {
    setTransforms([
      { zoom: 1, pan: { x: 0, y: 0 } },
      { zoom: 1, pan: { x: 0, y: 0 } },
      { zoom: 1, pan: { x: 0, y: 0 } },
      { zoom: 1, pan: { x: 0, y: 0 } },
    ]);
  }, []);

  const handleSwapSlots = useCallback(() => {
    if (slotCount === 2) {
      onSwap();
      return;
    }
    const nextIdx = (activeSlotIdx + 1) % slotCount;
    const a = resolvedSlotIds[activeSlotIdx];
    const b = resolvedSlotIds[nextIdx];
    if (a && b) {
      setSlotPhotoId(activeSlotIdx, b);
      setSlotPhotoId(nextIdx, a);
    }
  }, [slotCount, onSwap, activeSlotIdx, resolvedSlotIds, setSlotPhotoId]);

  const stepSlotPhoto = useCallback(
    (slotIdx: number, dir: -1 | 1) => {
      const target = slotPhotos[slotIdx];
      if (!target || allVisiblePhotos.length < 2) return;
      const idx = allVisiblePhotos.findIndex((p) => p.id === target.id);
      const nextIdx = (idx + dir + allVisiblePhotos.length) % allVisiblePhotos.length;
      setSlotPhotoId(slotIdx, allVisiblePhotos[nextIdx].id);
    },
    [slotPhotos, allVisiblePhotos, setSlotPhotoId]
  );

  // Close slot picker dropdown when clicking outside
  useEffect(() => {
    if (openPickerSlot === null) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!(e.target instanceof HTMLElement)) return;
      if (e.target.closest('[data-compare-picker]')) return;
      setOpenPickerSlot(null);
      setPickerSearch('');
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [openPickerSlot]);

  // Reset zoom/pan cleanly when primary compared photos change in 2-photo mode
  useEffect(() => {
    setTransforms((prev) =>
      prev.map((tf, i) => (i < 2 ? { zoom: 1, pan: { x: 0, y: 0 } } : tf))
    );
  }, [leftPhoto?.id, rightPhoto?.id]);

  const lastLoggedCompareRef = useRef<Record<string, string>>({});

  const slotPhotosRef = useRef(slotPhotos);
  slotPhotosRef.current = slotPhotos;
  const slotIdsKey = slotPhotos.map((p) => p?.id || '').join('|');

  // Abort all in-flight Compare controllers only on unmount
  useEffect(() => {
    return () => {
      for (const ctrl of fullResControllersRef.current.values()) ctrl.abort();
      fullResControllersRef.current.clear();
      for (const ctrl of trueRawControllersRef.current.values()) ctrl.abort();
      trueRawControllersRef.current.clear();
      for (const t of trueRawTimersRef.current.values()) window.clearTimeout(t);
      trueRawTimersRef.current.clear();
      Object.values(rawReadyTimersRef.current).forEach((t) => window.clearTimeout(t));
      rawReadyTimersRef.current = {};
    };
  }, []);

  // Two-tier instant swap in Compare mode: show thumbnail immediately while fetching
  // true full-resolution previews for active slot photos in the background.
  // Isolated per-photoId AbortControllers ensure slot 1 finishing never cancels slots 2–4.
  useEffect(() => {
    const activePhotos = slotPhotosRef.current;
    const targets = activePhotos.filter(
      (p): p is PhotoAsset =>
        Boolean(p) &&
        !p!.isSample &&
        (p!.format === 'RAW' ||
          p!.format === 'NEF' ||
          p!.format === 'RAW+JPG' ||
          Boolean(p!.jpgPath || p!.filePath))
    );
    const activeIdSet = new Set(targets.map((p) => p.id));

    // Abort only controllers for photos that left the Compare slots
    for (const [id, ctrl] of fullResControllersRef.current.entries()) {
      if (!activeIdSet.has(id)) {
        ctrl.abort();
        fullResControllersRef.current.delete(id);
      }
    }

    for (const p of targets) {
      const cached = getCachedTrueFullResPreview(p);
      if (cached) {
        setTrueFullResUrls((prev) =>
          prev[p.id] === cached.objectUrl ? prev : { ...prev, [p.id]: cached.objectUrl }
        );
        setTrueFullResMeta((prev) =>
          prev[p.id]?.source === cached.source
            ? prev
            : {
                ...prev,
                [p.id]: {
                  source: cached.source,
                  width: cached.width,
                  height: cached.height,
                  decodeMs: cached.decodeMs,
                },
              }
        );
        continue;
      }
      if (fullResControllersRef.current.has(p.id)) {
        // Already loading this exact photoId — never restart it
        continue;
      }
      const ctrl = new AbortController();
      fullResControllersRef.current.set(p.id, ctrl);
      void resolveTrueFullResPreview(p, ctrl.signal)
        .then((entry) => {
          if (ctrl.signal.aborted || !entry) return;
          setTrueFullResUrls((prev) =>
            prev[p.id] === entry.objectUrl ? prev : { ...prev, [p.id]: entry.objectUrl }
          );
          setTrueFullResMeta((prev) => ({
            ...prev,
            [p.id]: {
              source: entry.source,
              width: entry.width,
              height: entry.height,
              decodeMs: entry.decodeMs,
            },
          }));
        })
        .finally(() => {
          if (fullResControllersRef.current.get(p.id) === ctrl) {
            fullResControllersRef.current.delete(p.id);
          }
        });
    }
  }, [slotIdsKey]);

  // Auto True-RAW demosaic upgrade for zoomed Compare slot photos (debounced 500ms, per-photoId cancellable).
  // Never auto-triggers when fit-to-screen embedded previews suffice (only when Force True RAW or zoom > 100%).
  // Reads trueFullResMeta via ref so slot 1 completing never aborts or restarts slots 2–4.
  useEffect(() => {
    const activePhotos = slotPhotosRef.current;
    const eligibleIds = new Set<string>();

    activePhotos.forEach((p, idx) => {
      if (!p || p.isSample) return;
      const isRaw = p.format === 'RAW' || p.format === 'NEF' || p.format === 'RAW+JPG';
      const zoom = isZHeld ? 3.2 : transforms[idx]?.zoom ?? 1;
      const alreadyTrueRaw = isTrueRawSource(trueFullResMetaRef.current[p.id]?.source);
      if (
        !shouldTriggerRawDeepZoomUpgrade({
          isRaw,
          zoom,
          fitMode: 'fit',
          alreadyTrueRaw,
          forceTrueRaw,
        })
      ) {
        return;
      }
      eligibleIds.add(p.id);

      const cachedRaw = getCachedTrueRawPreview(p);
      if (cachedRaw) {
        setTrueFullResUrls((prev) =>
          prev[p.id] === cachedRaw.objectUrl ? prev : { ...prev, [p.id]: cachedRaw.objectUrl }
        );
        setTrueFullResMeta((prev) => ({
          ...prev,
          [p.id]: {
            source: cachedRaw.source,
            width: cachedRaw.width,
            height: cachedRaw.height,
            decodeMs: cachedRaw.decodeMs,
          },
        }));
        return;
      }

      if (trueRawControllersRef.current.has(p.id) || trueRawTimersRef.current.has(p.id)) {
        // Already scheduled or decoding this exact slot — never abort/restart it
        return;
      }

      const t = window.setTimeout(() => {
        trueRawTimersRef.current.delete(p.id);
        const ctrl = new AbortController();
        trueRawControllersRef.current.set(p.id, ctrl);
        setTrueRawStatus((prev) => ({ ...prev, [p.id]: 'decoding' }));
        void resolveTrueRawDemosaicPreview(p, ctrl.signal)
          .then((entry) => {
            if (ctrl.signal.aborted) return;
            if (!entry) {
              setTrueRawStatus((prev) => {
                const next = { ...prev };
                delete next[p.id];
                return next;
              });
              return;
            }
            setTrueFullResUrls((prev) => ({ ...prev, [p.id]: entry.objectUrl }));
            setTrueFullResMeta((prev) => ({
              ...prev,
              [p.id]: {
                source: entry.source,
                width: entry.width,
                height: entry.height,
                decodeMs: entry.decodeMs,
              },
            }));
            setTrueRawStatus((prev) => ({ ...prev, [p.id]: 'ready' }));
            if (rawReadyTimersRef.current[p.id]) {
              window.clearTimeout(rawReadyTimersRef.current[p.id]);
            }
            rawReadyTimersRef.current[p.id] = window.setTimeout(() => {
              setTrueRawStatus((prev) => {
                const next = { ...prev };
                delete next[p.id];
                return next;
              });
            }, 2500);
          })
          .catch(() => {
            if (!ctrl.signal.aborted) {
              setTrueRawStatus((prev) => {
                const next = { ...prev };
                delete next[p.id];
                return next;
              });
            }
          })
          .finally(() => {
            if (trueRawControllersRef.current.get(p.id) === ctrl) {
              trueRawControllersRef.current.delete(p.id);
            }
          });
      }, forceTrueRaw ? 0 : RAW_DEEP_ZOOM_DEBOUNCE_MS);
      trueRawTimersRef.current.set(p.id, t);
    });

    // Cancel only timers/controllers for photos no longer eligible (zoomed out or swapped out)
    for (const [id, timer] of trueRawTimersRef.current.entries()) {
      if (!eligibleIds.has(id)) {
        window.clearTimeout(timer);
        trueRawTimersRef.current.delete(id);
      }
    }
    for (const [id, ctrl] of trueRawControllersRef.current.entries()) {
      if (!eligibleIds.has(id)) {
        ctrl.abort();
        trueRawControllersRef.current.delete(id);
        setTrueRawStatus((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    }
  }, [slotIdsKey, transforms, isZHeld, forceTrueRaw]);

  // Track Ctrl key, Fit All (0), arrow stepping, and Hold Z 100% sharpness check
  useEffect(() => {
    const isEditable = (t: EventTarget | null) => {
      if (!(t instanceof HTMLElement)) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control') setIsCtrlHeld(true);
      if (isEditable(e.target)) return;

      if (e.key === '0' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleResetAllTransforms();
        return;
      }

      if (
        effectiveDisplayMode === 'ab-flip' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.code === 'Space' || e.key === ' ' || e.key === 'Tab' || e.key === '\\')
      ) {
        e.preventDefault();
        e.stopPropagation();
        setAbFlipSlot((prev) => {
          const next: 0 | 1 = prev === 0 ? 1 : 0;
          setActiveSlotIdx(next);
          return next;
        });
        return;
      }

      if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.repeat || zRestoreRef.current) return;
        zRestoreRef.current = transforms.map((t) => ({ zoom: t.zoom, pan: { ...t.pan } }));
        const cur = cursorRelRef.current;
        const zZoom = 3.2;
        const zPan = { x: -cur.x * (zZoom - 1), y: -cur.y * (zZoom - 1) };
        setIsZHeld(true);
        setTransforms((prev) => prev.map(() => ({ zoom: zZoom, pan: { ...zPan } })));
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (allVisiblePhotos.length < 2) return;
        e.preventDefault();
        const dir: -1 | 1 = e.key === 'ArrowRight' ? 1 : -1;
        if (pinFirst && slotCount >= 2) {
          const targetSlot = activeSlotIdx === 0 ? 1 : activeSlotIdx;
          stepSlotPhoto(targetSlot, dir);
        } else {
          stepSlotPhoto(activeSlotIdx, dir);
        }
      }
    };

    const restoreZ = () => {
      const snap = zRestoreRef.current;
      if (!snap) return;
      zRestoreRef.current = null;
      setIsZHeld(false);
      setTransforms(snap);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control') setIsCtrlHeld(false);
      if (e.key.toLowerCase() === 'z') restoreZ();
    };

    const onBlur = () => {
      setIsCtrlHeld(false);
      restoreZ();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    allVisiblePhotos.length,
    pinFirst,
    slotCount,
    activeSlotIdx,
    transforms,
    effectiveDisplayMode,
    handleResetAllTransforms,
    stepSlotPhoto,
  ]);

  // Overlay slider drag tracking
  useEffect(() => {
    if (!isDraggingOverlay) return;
    const onMove = (e: MouseEvent) => {
      const el = overlayContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (orientation === 'vertical') {
        const pct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
        setOverlaySplit(Math.max(4, Math.min(96, pct)));
      } else {
        const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        setOverlaySplit(Math.max(4, Math.min(96, pct)));
      }
    };
    const onUp = () => setIsDraggingOverlay(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingOverlay, orientation]);

  const handleWheelOnSlot = (slotIdx: number, e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - (rect.left + rect.width / 2);
    const cy = e.clientY - (rect.top + rect.height / 2);
    const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
    const ctrlOverride = e.ctrlKey || e.metaKey;

    setTransforms((prev) => {
      const cur = prev[slotIdx] || DEFAULT_TF;
      const nextZoom = Math.min(8, Math.max(1, Number((cur.zoom * factor).toFixed(3))));
      if (nextZoom <= 1.01) {
        return applyCompareTransformDelta(
          prev,
          slotIdx,
          { zoom: 1, pan: { x: 0, y: 0 } },
          syncZoomPan,
          ctrlOverride
        );
      }
      const ratio = nextZoom / cur.zoom;
      const nextSource: ComparePaneTransform = {
        zoom: nextZoom,
        pan: {
          x: cx - (cx - cur.pan.x) * ratio,
          y: cy - (cy - cur.pan.y) * ratio,
        },
      };
      return applyCompareTransformDelta(prev, slotIdx, nextSource, syncZoomPan, ctrlOverride);
    });
  };

  const handleMouseDownOnSlot = (slotIdx: number, e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setActiveSlotIdx(slotIdx);
    const cur = transforms[slotIdx] || DEFAULT_TF;
    if (cur.zoom <= 1) return;
    dragStateRef.current = {
      slotIdx,
      startX: e.clientX,
      startY: e.clientY,
      originPan: { ...cur.pan },
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      independent: e.ctrlKey || e.metaKey,
    };
  };

  const handleMouseMoveOnSlot = (slotIdx: number, e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    cursorRelRef.current = {
      x: e.clientX - (rect.left + rect.width / 2),
      y: e.clientY - (rect.top + rect.height / 2),
    };
    const ds = dragStateRef.current;
    if (!ds || ds.slotIdx !== slotIdx) return;

    const dxStep = e.clientX - ds.lastClientX;
    const dyStep = e.clientY - ds.lastClientY;
    ds.lastClientX = e.clientX;
    ds.lastClientY = e.clientY;
    const ctrlOverride = e.ctrlKey || e.metaKey;

    setTransforms((prev) => {
      const cur = prev[ds.slotIdx] || DEFAULT_TF;
      const nextSource: ComparePaneTransform = {
        zoom: cur.zoom,
        pan: { x: cur.pan.x + dxStep, y: cur.pan.y + dyStep },
      };
      return applyCompareTransformDelta(
        prev,
        ds.slotIdx,
        nextSource,
        syncZoomPan,
        ctrlOverride
      );
    });
  };

  const handleMouseUp = () => {
    dragStateRef.current = null;
  };

  const getSlotImageSrc = (photo: PhotoAsset | null, _tf: ComparePaneTransform): string => {
    if (!photo) return '';
    if (trueFullResUrls[photo.id]) {
      return trueFullResUrls[photo.id];
    }
    return photo.fullResUrl || photo.thumbnailUrl || '';
  };

  const filteredPickerPhotos = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return allVisiblePhotos;
    return allVisiblePhotos.filter((p) => p.displayFilename.toLowerCase().includes(q));
  }, [allVisiblePhotos, pickerSearch]);

  const slotBadgesByPhotoId = useMemo(() => {
    const map = new Map<string, number[]>();
    resolvedSlotIds.forEach((id, idx) => {
      if (!id) return;
      const arr = map.get(id) || [];
      arr.push(idx + 1);
      map.set(id, arr);
    });
    return map;
  }, [resolvedSlotIds]);

  const renderSlotHeader = (slotIdx: number, photo: PhotoAsset | null) => {
    const isActive = activeSlotIdx === slotIdx;
    const isPickerOpen = openPickerSlot === slotIdx;
    const slotLabel =
      slotIdx === 0 && pinFirst && slotCount === 2 ? '1 · Anchor' : `${slotIdx + 1}`;

    return (
      <div className="h-9 px-2 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-1.5 shrink-0 relative">
        <div className="flex items-center gap-1.5 min-w-0 relative" data-compare-picker="true">
          <span
            className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] font-semibold uppercase shrink-0 border ${
              isActive
                ? 'bg-[var(--st-accent)]/15 border-[var(--st-accent)]/55 text-[var(--st-accent-text)]'
                : 'bg-[#0F1012] border-neutral-800 text-neutral-400'
            }`}
          >
            {slotLabel}
          </span>

          <button
            type="button"
            data-testid={`compare-slot-${slotIdx}-picker-btn`}
            onClick={(e) => {
              e.stopPropagation();
              setActiveSlotIdx(slotIdx);
              setOpenPickerSlot(isPickerOpen ? null : slotIdx);
              setPickerSearch('');
            }}
            title="Pick any catalog photo for this slot"
            className="flex items-center gap-1 min-w-0 max-w-[200px] px-1.5 py-0.5 rounded hover:bg-[#1B1D21] text-neutral-100 st-seg-btn cursor-pointer"
          >
            <span className="font-mono text-[11px] truncate">
              {photo ? photo.displayFilename : 'Select photo…'}
            </span>
            <ChevronDown className="w-3 h-3 text-neutral-400 shrink-0" />
          </button>

          {photo && (
            <span className="hidden 2xl:inline font-mono text-[10px] text-neutral-500 truncate">
              {photo.exif?.focalLength} · {photo.exif?.aperture}
            </span>
          )}

          {/* Clickable Catalog Photo Picker Dropdown */}
          {isPickerOpen && (
            <div
              data-testid={`compare-slot-${slotIdx}-picker-menu`}
              className="st-dropdown-enter absolute left-0 top-full mt-1 w-64 max-h-72 bg-[#141518] border border-neutral-700 rounded-lg shadow-2xl z-40 flex flex-col overflow-hidden"
            >
              <div className="p-1.5 border-b border-neutral-800">
                <input
                  type="text"
                  autoFocus
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Filter filename…"
                  className="w-full h-7 px-2 rounded-md bg-[#0F1012] border border-neutral-800 text-[11px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-[var(--st-accent)]/70"
                />
              </div>
              <div className="overflow-y-auto flex-1 min-h-0 p-1 space-y-0.5">
                {filteredPickerPhotos.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[11px] text-neutral-500">
                    No matching photos
                  </div>
                ) : (
                  filteredPickerPhotos.map((cand) => {
                    const selectedHere = photo?.id === cand.id;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => setSlotPhotoId(slotIdx, cand.id)}
                        className={`w-full px-1.5 py-1 rounded flex items-center gap-2 text-left st-seg-btn cursor-pointer ${
                          selectedHere
                            ? 'bg-[var(--st-accent)]/15 text-[var(--st-accent-text)]'
                            : 'hover:bg-[#1B1D21] text-neutral-200'
                        }`}
                      >
                        <img
                          src={cand.thumbnailUrl || cand.fullResUrl}
                          alt=""
                          style={{ imageOrientation: 'from-image' }}
                          className="w-7 h-7 rounded object-cover shrink-0 bg-neutral-900"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[10.5px] truncate">
                            {cand.displayFilename}
                          </div>
                          <div className="font-mono text-[9.5px] text-neutral-500 truncate">
                            {cand.exif?.focalLength} {cand.exif?.aperture}
                          </div>
                        </div>
                        {selectedHere && <Check className="w-3 h-3 shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepSlotPhoto(slotIdx, -1);
            }}
            title="Previous photo"
            className="p-1 rounded hover:bg-[#1B1D21] text-neutral-400 hover:text-white cursor-pointer st-seg-btn"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepSlotPhoto(slotIdx, 1);
            }}
            title="Next photo"
            className="p-1 rounded hover:bg-[#1B1D21] text-neutral-400 hover:text-white cursor-pointer st-seg-btn"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const renderSlotFooter = (photo: PhotoAsset | null) => {
    if (!photo) return null;
    return (
      <div className="h-8 px-2 bg-[#141518] border-t border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-0.5">
          {[1, 2, 3, 4, 5].map((star) => {
            const active = star <= (photo.rating || 0);
            return (
              <button
                key={star}
                type="button"
                onClick={() => onSetRating(photo.id, star)}
                title={`Rate ${star} star${star > 1 ? 's' : ''}`}
                className="p-0.5 rounded hover:bg-[#1B1D21] cursor-pointer"
              >
                <Star
                  className={`w-3 h-3 ${
                    active ? 'text-amber-400 fill-amber-400' : 'text-neutral-600 hover:text-neutral-300'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleReject(photo.id)}
            className={`h-5 px-1.5 rounded border text-[10px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
              photo.rejected
                ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                : 'bg-[#0F1012] border-neutral-800 text-neutral-300 hover:text-rose-300 hover:border-rose-500/40'
            }`}
          >
            <Ban className="w-2.5 h-2.5" />
            <span>{photo.rejected ? 'Rejected' : 'Reject'}</span>
          </button>
          <button
            type="button"
            onClick={() => onPickKeep(photo.id)}
            className="h-5 px-1.5 rounded bg-[var(--st-accent)]/15 hover:bg-[var(--st-accent)]/25 border border-[var(--st-accent)]/50 text-[var(--st-accent-text)] text-[10px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer"
          >
            <Check className="w-2.5 h-2.5" />
            <span>Pick</span>
          </button>
        </div>
      </div>
    );
  };

  const renderSlotPane = (slotIdx: number) => {
    const photo = slotPhotos[slotIdx];
    const tf = transforms[slotIdx] || DEFAULT_TF;
    const isActive = activeSlotIdx === slotIdx;
    const isDropTarget = dropHoverSlot === slotIdx;
    const rot = ((photo?.rotation || 0) % 360 + 360) % 360;
    const src = getSlotImageSrc(photo, tf);

    return (
      <div
        key={`slot_${slotIdx}`}
        data-testid={`compare-pane-${slotIdx === 0 ? 'left' : slotIdx === 1 ? 'right' : slotIdx}`}
        data-active={isActive ? 'true' : 'false'}
        onClick={() => setActiveSlotIdx(slotIdx)}
        onMouseEnter={() => {
          setHoveredSlotIdx(slotIdx);
          onHoverPhotoChange?.(photo?.id || null);
        }}
        onMouseLeave={() => onHoverPhotoChange?.(null)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-lumiraw-photo-id')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDropHoverSlot(slotIdx);
          }
        }}
        onDragLeave={() => {
          setDropHoverSlot((prev) => (prev === slotIdx ? null : prev));
        }}
        onDrop={(e) => {
          const droppedId = e.dataTransfer.getData('application/x-lumiraw-photo-id');
          setDropHoverSlot(null);
          if (droppedId) {
            e.preventDefault();
            setSlotPhotoId(slotIdx, droppedId);
            setActiveSlotIdx(slotIdx);
          }
        }}
        className={`flex-1 min-w-0 min-h-0 flex flex-col bg-[#0B0C0F] overflow-hidden border st-seg-btn ${
          isDropTarget
            ? 'border-emerald-400'
            : isActive
              ? 'border-[var(--st-accent)]/60'
              : 'border-neutral-800/80'
        }`}
      >
        {renderSlotHeader(slotIdx, photo)}

        <div
          onWheel={(e) => handleWheelOnSlot(slotIdx, e)}
          onMouseDown={(e) => handleMouseDownOnSlot(slotIdx, e)}
          onMouseMove={(e) => handleMouseMoveOnSlot(slotIdx, e)}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onDoubleClick={() => {
            if (tf.zoom > 1.02) {
              handleResetAllTransforms();
            } else {
              setTransforms((prev) =>
                applyCompareTransformDelta(
                  prev,
                  slotIdx,
                  { zoom: 2.5, pan: { x: 0, y: 0 } },
                  syncZoomPan,
                  false
                )
              );
            }
          }}
          className={`flex-1 min-h-0 min-w-0 relative overflow-hidden flex items-center justify-center p-1.5 ${
            tf.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
          }`}
        >
          {photo && src ? (
            <img
              src={src}
              alt={photo.displayFilename}
              decoding={tf.zoom > 1.01 || isZHeld ? 'sync' : 'async'}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0 && trueFullResUrls[photo.id]) {
                  if (lastLoggedCompareRef.current[photo.id] !== img.currentSrc) {
                    lastLoggedCompareRef.current[photo.id] = img.currentSrc;
                    logInfo(
                      'preview',
                      `Compare decoded ${photo.displayFilename}: ${img.naturalWidth}×${img.naturalHeight}`,
                      { photoId: photo.id, slot: slotIdx + 1 }
                    );
                  }
                }
              }}
              style={{
                imageOrientation: 'from-image',
                transform:
                  tf.pan.x === 0 && tf.pan.y === 0 && tf.zoom === 1 && rot === 0
                    ? undefined
                    : `translate(${Math.round(tf.pan.x)}px, ${Math.round(tf.pan.y)}px) scale(${tf.zoom}) rotate(${rot}deg)`,
                transformOrigin: 'center center',
              }}
              className="max-w-full max-h-full w-auto h-auto object-contain select-none pointer-events-none"
            />
          ) : (
            <span className="text-xs text-neutral-500">No photo selected</span>
          )}

          {(tf.zoom > 1.01 || isZHeld || (isCtrlHeld && hoveredSlotIdx === slotIdx && syncZoomPan)) && (
            <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1">
              {isCtrlHeld && syncZoomPan && hoveredSlotIdx === slotIdx && (
                <span className="px-1.5 py-0.5 rounded bg-[var(--st-accent)]/90 text-neutral-950 font-mono text-[9.5px] font-semibold">
                  Independent
                </span>
              )}
              {(tf.zoom > 1.01 || isZHeld) && (
                <span className="px-1.5 py-0.5 rounded bg-black/75 border border-neutral-700/80 font-mono text-[10px] text-neutral-200 tabular-nums">
                  {isZHeld ? '100% Hold Z' : `${Math.round(tf.zoom * 100)}%`}
                </span>
              )}
            </div>
          )}

          {photo && (trueRawStatus[photo.id] || showPreviewSourceBadge) && (
            <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-1">
              {trueRawStatus[photo.id] === 'decoding' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/80 border border-amber-500/40 font-mono text-[9.5px] text-amber-200">
                  <Loader2 className="w-2.5 h-2.5 animate-spin text-amber-400" />
                  <span>Decoding RAW...</span>
                </span>
              )}
              {trueRawStatus[photo.id] === 'ready' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/90 border border-emerald-500/50 font-mono text-[9.5px] text-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>True RAW 1:1</span>
                </span>
              )}
              {showPreviewSourceBadge && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0F1012]/90 border border-neutral-700/80 font-mono text-[9.5px] text-neutral-200 tabular-nums">
                  <span
                    className={
                      isTrueRawSource(trueFullResMeta[photo.id]?.source)
                        ? 'text-emerald-300 font-semibold'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {formatPreviewSourceLabel(trueFullResMeta[photo.id]?.source)}
                  </span>
                  {trueFullResMeta[photo.id]?.width > 0 && trueFullResMeta[photo.id]?.height > 0 && (
                    <span className="text-neutral-400">
                      {trueFullResMeta[photo.id].width}×{trueFullResMeta[photo.id].height}
                    </span>
                  )}
                  {typeof trueFullResMeta[photo.id]?.decodeMs === 'number' && (
                    <span className="text-neutral-500">{trueFullResMeta[photo.id].decodeMs}ms</span>
                  )}
                </span>
              )}
            </div>
          )}
        </div>

        {renderSlotFooter(photo)}
      </div>
    );
  };

  const renderOverlaySliderStage = () => {
    const photoA = slotPhotos[0];
    const photoB = slotPhotos[1];
    const tfA = transforms[0] || DEFAULT_TF;
    const tfB = transforms[1] || DEFAULT_TF;
    const rotA = ((photoA?.rotation || 0) % 360 + 360) % 360;
    const rotB = ((photoB?.rotation || 0) % 360 + 360) % 360;
    const srcA = getSlotImageSrc(photoA, tfA);
    const srcB = getSlotImageSrc(photoB, tfB);
    const isVert = orientation === 'vertical';

    return (
      <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0B0C0F] overflow-hidden border border-neutral-800/80">
        <div className="grid grid-cols-2 divide-x divide-neutral-800/80 shrink-0">
          {renderSlotHeader(0, photoA)}
          {renderSlotHeader(1, photoB)}
        </div>

        <div
          ref={overlayContainerRef}
          data-testid="compare-overlay-stage"
          onWheel={(e) => handleWheelOnSlot(activeSlotIdx, e)}
          onMouseDown={(e) => handleMouseDownOnSlot(activeSlotIdx, e)}
          onMouseMove={(e) => handleMouseMoveOnSlot(activeSlotIdx, e)}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onDoubleClick={handleResetAllTransforms}
          className={`flex-1 min-h-0 min-w-0 relative overflow-hidden flex items-center justify-center ${
            tfA.zoom > 1 || tfB.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
          }`}
        >
          {/* Base Layer (Photo B / Candidate) */}
          {photoB && srcB && (
            <img
              src={srcB}
              alt={photoB.displayFilename}
              decoding={tfB.zoom > 1.01 || isZHeld ? 'sync' : 'async'}
              draggable={false}
              style={{
                imageOrientation: 'from-image',
                transform:
                  tfB.pan.x === 0 && tfB.pan.y === 0 && tfB.zoom === 1 && rotB === 0
                    ? undefined
                    : `translate(${Math.round(tfB.pan.x)}px, ${Math.round(tfB.pan.y)}px) scale(${tfB.zoom}) rotate(${rotB}deg)`,
                transformOrigin: 'center center',
              }}
              className="absolute inset-0 m-auto max-w-full max-h-full w-auto h-auto object-contain select-none pointer-events-none"
            />
          )}

          {/* Clipped Top Layer (Photo A / Anchor) */}
          {photoA && srcA && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none overflow-hidden"
              style={{
                clipPath: isVert
                  ? `inset(0 0 ${100 - overlaySplit}% 0)`
                  : `inset(0 ${100 - overlaySplit}% 0 0)`,
              }}
            >
              <img
                src={srcA}
                alt={photoA.displayFilename}
                decoding={tfA.zoom > 1.01 || isZHeld ? 'sync' : 'async'}
                draggable={false}
                style={{
                  imageOrientation: 'from-image',
                  transform:
                    tfA.pan.x === 0 && tfA.pan.y === 0 && tfA.zoom === 1 && rotA === 0
                      ? undefined
                      : `translate(${Math.round(tfA.pan.x)}px, ${Math.round(tfA.pan.y)}px) scale(${tfA.zoom}) rotate(${rotA}deg)`,
                  transformOrigin: 'center center',
                }}
                className="max-w-full max-h-full w-auto h-auto object-contain select-none pointer-events-none"
              />
            </div>
          )}

          {/* Draggable Divider Line & Handle */}
          <div
            data-testid="compare-overlay-divider"
            onMouseDown={(e) => {
              e.stopPropagation();
              setIsDraggingOverlay(true);
            }}
            style={
              isVert
                ? { top: `${overlaySplit}%`, left: 0, right: 0, height: '2px' }
                : { left: `${overlaySplit}%`, top: 0, bottom: 0, width: '2px' }
            }
            className={`absolute bg-white/90 shadow-lg z-20 ${
              isVert ? 'cursor-row-resize' : 'cursor-col-resize'
            }`}
          >
            <div
              className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#141518] border border-white/80 shadow-md flex items-center justify-center`}
            >
              <SlidersHorizontal
                className={`w-3 h-3 text-white ${isVert ? 'rotate-90' : ''}`}
              />
            </div>
          </div>

          {!photoA && !photoB && (
            <span className="text-xs text-neutral-500">Select two photos to compare</span>
          )}
        </div>

        <div className="grid grid-cols-2 divide-x divide-neutral-800/80 shrink-0">
          <div>{renderSlotFooter(photoA)}</div>
          <div>{renderSlotFooter(photoB)}</div>
        </div>
      </div>
    );
  };

  const renderAbFlipStage = () => {
    const activeIdx = abFlipSlot;
    const photo = slotPhotos[activeIdx];
    const tf = transforms[activeIdx] || DEFAULT_TF;
    const rot = ((photo?.rotation || 0) % 360 + 360) % 360;
    const src = getSlotImageSrc(photo, tf);
    const labelLetter = activeIdx === 0 ? 'A' : 'B';

    const toggleFlip = () => {
      const next: 0 | 1 = activeIdx === 0 ? 1 : 0;
      setAbFlipSlot(next);
      setActiveSlotIdx(next);
    };

    return (
      <div
        data-testid="compare-ab-flip-stage"
        className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0B0C0F] overflow-hidden border border-neutral-800/80"
      >
        <div
          onWheel={(e) => handleWheelOnSlot(activeIdx, e)}
          onMouseDown={(e) => handleMouseDownOnSlot(activeIdx, e)}
          onMouseMove={(e) => handleMouseMoveOnSlot(activeIdx, e)}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onDoubleClick={() => {
            if (tf.zoom > 1.02) {
              handleResetAllTransforms();
            } else {
              setTransforms((prev) =>
                applyCompareTransformDelta(
                  prev,
                  activeIdx,
                  { zoom: 2.5, pan: { x: 0, y: 0 } },
                  syncZoomPan,
                  false
                )
              );
            }
          }}
          className={`flex-1 min-h-0 min-w-0 relative overflow-hidden flex items-center justify-center p-2 ${
            tf.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
          }`}
        >
          {photo && src ? (
            <img
              src={src}
              alt={photo.displayFilename}
              decoding={tf.zoom > 1.01 || isZHeld ? 'sync' : 'async'}
              draggable={false}
              style={{
                imageOrientation: 'from-image',
                transform:
                  tf.pan.x === 0 && tf.pan.y === 0 && tf.zoom === 1 && rot === 0
                    ? undefined
                    : `translate(${Math.round(tf.pan.x)}px, ${Math.round(tf.pan.y)}px) scale(${tf.zoom}) rotate(${rot}deg)`,
                transformOrigin: 'center center',
              }}
              className="max-w-full max-h-full w-auto h-auto object-contain select-none pointer-events-none"
            />
          ) : (
            <span className="text-xs text-neutral-500">Select two photos to compare</span>
          )}

          {/* Subtle A/B Filename Pill + Instant Flip Button */}
          <div className="absolute top-3 left-3 flex items-center gap-1.5 z-20">
            <button
              type="button"
              data-testid="compare-ab-flip-toggle-pill"
              onClick={(e) => {
                e.stopPropagation();
                toggleFlip();
              }}
              title="Click or press Space / Tab / \\ to blink-compare A and B"
              className="h-7 px-2.5 rounded-full bg-black/80 hover:bg-black/95 border border-white/20 text-neutral-100 text-[11px] font-mono flex items-center gap-2 shadow-lg cursor-pointer st-seg-btn"
            >
              <span
                className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center ${
                  activeIdx === 0
                    ? 'bg-[var(--st-accent)] text-neutral-950'
                    : 'bg-sky-400 text-neutral-950'
                }`}
              >
                {labelLetter}
              </span>
              <span className="max-w-[220px] truncate">{photo?.displayFilename || '—'}</span>
              <Repeat2 className="w-3 h-3 text-neutral-400" />
              <span className="text-[9.5px] text-neutral-400 hidden sm:inline">Space / Tab</span>
            </button>
          </div>

          {/* Direct A | B Quick Selector in top-right */}
          <div className="absolute top-3 right-3 flex items-center gap-1 z-20">
            {[0, 1].map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAbFlipSlot(idx as 0 | 1);
                  setActiveSlotIdx(idx);
                }}
                className={`h-6 px-2 rounded-md font-mono text-[10px] font-bold border cursor-pointer st-seg-btn ${
                  activeIdx === idx
                    ? 'bg-[var(--st-accent)] text-neutral-950 border-[var(--st-accent)]'
                    : 'bg-black/75 text-neutral-300 border-white/15 hover:bg-black/90'
                }`}
              >
                {idx === 0 ? 'A' : 'B'}
              </button>
            ))}
            {(tf.zoom > 1.01 || isZHeld) && (
              <span className="px-1.5 py-0.5 rounded bg-black/75 border border-neutral-700/80 font-mono text-[10px] text-neutral-200 tabular-nums">
                {isZHeld ? '100% Hold Z' : `${Math.round(tf.zoom * 100)}%`}
              </span>
            )}
          </div>
        </div>

        {renderSlotFooter(photo)}
      </div>
    );
  };

  const isOverlayDisabled = slotCount !== 2;
  const rootClassName = isFullscreen
    ? 'fixed inset-0 z-[110] bg-black flex flex-col h-screen w-screen overflow-hidden select-none'
    : 'flex-1 min-h-0 min-w-0 h-full w-full flex flex-col bg-[#08090C] overflow-hidden select-none';

  return (
    <div
      data-testid={isFullscreen ? 'compare-fullscreen-view' : 'compare-view'}
      className={rootClassName}
    >
      {/* Compact Uncluttered Compare Toolbar */}
      <div className="h-10 px-2.5 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2 shrink-0">
          {topBarLeftSlot && (
            <div className="flex items-center gap-1.5 pr-2 border-r border-neutral-800/80 shrink-0">
              {topBarLeftSlot}
            </div>
          )}

          {/* Compare Mode: Side-by-Side vs Overlay Slider vs A/B Flip (2-photo mode) */}
          <div
            role="group"
            aria-label="Compare display mode"
            className="flex items-center bg-[#0F1012] border border-neutral-800 rounded-md p-0.5 shrink-0"
          >
            <button
              type="button"
              data-testid="compare-mode-side-by-side"
              onClick={() => setDisplayMode('side-by-side')}
              className={`h-6 px-2 rounded text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
                effectiveDisplayMode === 'side-by-side'
                  ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                  : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>Side-by-Side</span>
            </button>
            <button
              type="button"
              data-testid="compare-mode-overlay"
              disabled={isOverlayDisabled}
              title={
                isOverlayDisabled
                  ? 'Overlay Slider is only available in 2-photo mode'
                  : 'Draggable Overlay Slider'
              }
              onClick={() => {
                if (!isOverlayDisabled) setDisplayMode('overlay');
              }}
              className={`h-6 px-2 rounded text-[10.5px] font-medium flex items-center gap-1 st-seg-btn ${
                isOverlayDisabled
                  ? 'text-neutral-600 cursor-not-allowed opacity-50 border border-transparent'
                  : effectiveDisplayMode === 'overlay'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/80 cursor-pointer'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent cursor-pointer'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Overlay</span>
            </button>
            <button
              type="button"
              data-testid="compare-mode-ab-flip"
              disabled={isOverlayDisabled}
              title={
                isOverlayDisabled
                  ? 'A/B Flip is only available in 2-photo mode'
                  : 'Instant blink-compare A/B Flip (Space / Tab / \\)'
              }
              onClick={() => {
                if (!isOverlayDisabled) setDisplayMode('ab-flip');
              }}
              className={`h-6 px-2 rounded text-[10.5px] font-medium flex items-center gap-1 st-seg-btn ${
                isOverlayDisabled
                  ? 'text-neutral-600 cursor-not-allowed opacity-50 border border-transparent'
                  : effectiveDisplayMode === 'ab-flip'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/80 cursor-pointer'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent cursor-pointer'
              }`}
            >
              <Repeat2 className="w-3 h-3" />
              <span>A/B Flip</span>
            </button>
          </div>

          {/* Photo Count: 2 | 3 | 4 */}
          <div
            role="group"
            aria-label="Compare photo count"
            className="flex items-center bg-[#0F1012] border border-neutral-800 rounded-md p-0.5 shrink-0"
          >
            {SLOT_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                data-testid={`compare-count-${cnt}`}
                onClick={() => handleChangeSlotCount(cnt)}
                className={`h-6 w-6 rounded text-[10.5px] font-mono font-semibold st-seg-btn cursor-pointer ${
                  slotCount === cnt
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                }`}
              >
                {cnt}
              </button>
            ))}
          </div>

          {/* Orientation Toggle: Horizontal vs Vertical */}
          {slotCount < 4 && (
            <div
              role="group"
              aria-label="Compare split orientation"
              className="flex items-center bg-[#0F1012] border border-neutral-800 rounded-md p-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="compare-orient-horizontal"
                onClick={() => setOrientation('horizontal')}
                title="Horizontal layout"
                className={`h-6 px-1.5 rounded text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
                  orientation === 'horizontal'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                }`}
              >
                <Columns2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="compare-orient-vertical"
                onClick={() => setOrientation('vertical')}
                title="Vertical layout"
                className={`h-6 px-1.5 rounded text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
                  orientation === 'vertical'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                }`}
              >
                <Rows2 className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="compare-sync-toggle"
            onClick={() => setSyncZoomPan((v) => !v)}
            title="Sync Zoom/Pan across slots (hold Ctrl to adjust one slot independently)"
            className={`h-7 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
              syncZoomPan
                ? 'bg-[var(--st-accent)]/15 border-[var(--st-accent)]/55 text-[var(--st-accent-text)]'
                : 'bg-[#0F1012] border-neutral-800 text-neutral-400 hover:text-white'
            }`}
          >
            {syncZoomPan ? <Link2 className="w-3 h-3" /> : <Unlink2 className="w-3 h-3" />}
            <span>Sync</span>
          </button>

          <button
            type="button"
            data-testid="compare-fit-all-btn"
            onClick={handleResetAllTransforms}
            title="Fit All / Reset Zoom & Pan (0)"
            className="h-7 px-2 rounded-md bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-300 hover:text-white text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit All</span>
          </button>

          <button
            type="button"
            data-testid="compare-pin-left-toggle"
            onClick={() => setPinFirst((v) => !v)}
            title="Pin Slot 1 while stepping with arrow keys"
            className={`h-7 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
              pinFirst
                ? 'bg-[#1B1D21] border-neutral-600 text-white'
                : 'bg-[#0F1012] border-neutral-800 text-neutral-400 hover:text-white'
            }`}
          >
            {pinFirst ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
            <span>Pin 1</span>
          </button>

          <button
            type="button"
            data-testid="compare-swap-btn"
            onClick={handleSwapSlots}
            title="Swap slots"
            className="h-7 px-2 rounded-md bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-300 hover:text-white text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer"
          >
            <ArrowLeftRight className="w-3 h-3" />
            <span>Swap</span>
          </button>

          <button
            type="button"
            data-testid="compare-filmstrip-toggle"
            onClick={() => setShowFilmstrip((v) => !v)}
            title="Toggle Catalog Filmstrip"
            className={`h-7 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1 st-seg-btn cursor-pointer ${
              showFilmstrip
                ? 'bg-[#1B1D21] border-neutral-600 text-white'
                : 'bg-[#0F1012] border-neutral-800 text-neutral-400 hover:text-white'
            }`}
          >
            <Film className="w-3 h-3" />
            <span>Strip</span>
          </button>

          {onToggleFullscreen && (
            <button
              type="button"
              data-testid="compare-fullscreen-btn"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen (Shift+F)' : 'Enter Fullscreen (Shift+F)'}
              aria-label={isFullscreen ? 'Exit fullscreen compare view' : 'Enter fullscreen compare view'}
              className="h-7 px-1.5 rounded-md bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-300 hover:text-amber-300 cursor-pointer st-seg-btn"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}

          <button
            type="button"
            data-testid="compare-close-btn"
            onClick={onClose}
            aria-label="Exit Compare View"
            title="Exit Compare (C)"
            className="h-7 px-1.5 rounded-md bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-400 hover:text-white cursor-pointer st-seg-btn"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Compare Stage */}
      {effectiveDisplayMode === 'ab-flip' ? (
        <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden p-1">
          {renderAbFlipStage()}
        </div>
      ) : effectiveDisplayMode === 'overlay' ? (
        <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden p-1">
          {renderOverlaySliderStage()}
        </div>
      ) : slotCount === 4 ? (
        <div className="flex-1 min-h-0 min-w-0 grid grid-cols-2 grid-rows-2 gap-1 p-1 bg-[#08090C] overflow-hidden">
          {[0, 1, 2, 3].map(renderSlotPane)}
        </div>
      ) : (
        <div
          className={`flex-1 min-h-0 min-w-0 flex gap-1 p-1 bg-[#08090C] overflow-hidden ${
            orientation === 'vertical' ? 'flex-col' : 'flex-row'
          }`}
        >
          {Array.from({ length: slotCount }, (_, i) => renderSlotPane(i))}
        </div>
      )}

      {/* Compact Toggleable Catalog Filmstrip (click assigns to Active Slot, drag onto any slot) */}
      {showFilmstrip && allVisiblePhotos.length > 0 && (
        <div
          ref={filmstripScrollRef}
          data-testid="compare-filmstrip"
          className="h-[68px] px-2 py-1.5 bg-[#141518] border-t border-neutral-800/80 flex items-center gap-1.5 overflow-x-auto shrink-0"
        >
          {allVisiblePhotos.map((p) => {
            const assignedSlots = slotBadgesByPhotoId.get(p.id) || [];
            const isInActiveSlot = resolvedSlotIds[activeSlotIdx] === p.id;
            return (
              <button
                key={p.id}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-lumiraw-photo-id', p.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => setSlotPhotoId(activeSlotIdx, p.id)}
                onMouseEnter={() => onHoverPhotoChange?.(p.id)}
                onMouseLeave={() => onHoverPhotoChange?.(null)}
                title={`${p.displayFilename} — click to load into Slot ${activeSlotIdx + 1}, or drag onto any slot`}
                className={`relative h-full aspect-[4/3] rounded overflow-hidden shrink-0 border-2 st-seg-btn cursor-pointer ${
                  isInActiveSlot
                    ? 'border-[var(--st-accent)]'
                    : assignedSlots.length > 0
                      ? 'border-white/55'
                      : 'border-transparent hover:border-neutral-500'
                }`}
              >
                <img
                  src={p.thumbnailUrl || p.fullResUrl}
                  alt={p.displayFilename}
                  draggable={false}
                  style={{ imageOrientation: 'from-image' }}
                  className="w-full h-full object-cover pointer-events-none"
                />
                {assignedSlots.length > 0 && (
                  <span className="absolute top-0.5 left-0.5 px-1 rounded bg-black/80 font-mono text-[9px] font-bold text-white leading-tight">
                    {assignedSlots.join(',')}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
