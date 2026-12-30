import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Sliders,
  Star,
  Tag,
  Trash2,
} from 'lucide-react';
import { Category, LoupeFitMode, PhotoAsset, ProjectSource } from '../types/studio';
import { getCategoryQuickKey } from '../utils/cullingLogic';
import { computeDragToZoomScale } from '../utils/exifAndRating';
import { useHorizontalWheelScroll } from '../utils/useHorizontalWheelScroll';
import {
  computeCompareCropAlignmentTransform,
  formatEditSummaryLabel,
  isPhotoEdited,
} from '../utils/xmpSidecar';
import { buildLumiMediaUrl } from '../utils/nativeBridge';
import {
  computeCrispImageSizing,
  decodeImageOffThread,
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
import { logInfo, logWarn } from '../utils/debugLogger';
import { ResizeHandle } from './ResizeHandle';
import { TagAvatar } from './TagAvatar';

export interface LoupeContextMenuActions {
  zoom: number;
  fitMode: LoupeFitMode;
  showFilmstrip: boolean;
  canToggleFilmstrip: boolean;
  isFullscreen: boolean;
  showEdited: boolean;
  compareMode: boolean;
  canToggleEdited: boolean;
  onSetZoom: (nextZoom: number) => void;
  onSetFitMode: (mode: LoupeFitMode) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onToggleFilmstrip: () => void;
  onToggleFullscreen: () => void;
  onToggleEdited: () => void;
  onToggleCompare: () => void;
}

interface LoupeViewerProps {
  photo: PhotoAsset | null;
  allVisiblePhotos?: PhotoAsset[];
  projectSources?: ProjectSource[];
  photoIndex: number;
  totalPhotos: number;
  categories: Category[];
  activeBank: number;
  filmstripHeight?: number;
  isFullscreen?: boolean;
  showEdited?: boolean;
  compareMode?: boolean;
  onToggleFullscreen?: () => void;
  onToggleShowEdited?: () => void;
  onToggleCompareMode?: () => void;
  onResizeFilmstrip?: (deltaPx: number) => void;
  onResetFilmstripHeight?: () => void;
  onPrevPhoto: () => void;
  onNextPhoto: () => void;
  onSelectPhotoById?: (photoId: string) => void;
  selectedIds?: Set<string>;
  onSelectPhoto?: (
    photoId: string,
    modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
  ) => void;
  onToggleCategoryOnPhoto: (photoId: string, categoryId: string) => void;
  onToggleReject: (photoId: string) => void;
  onDeletePhoto: (photoId: string) => void;
  onRotatePhoto?: (photoId: string, deltaDegrees: 90 | -90) => void;
  onSetRating?: (photoId: string, rating: number) => void;
  onTriggerQuickTagHud: () => void;
  onPhotoContextMenu?: (
    e: React.MouseEvent,
    photo: PhotoAsset,
    loupeActions?: LoupeContextMenuActions,
    options?: { preserveFocus?: boolean }
  ) => void;
  onHoverPhotoChange?: (photoId: string | null) => void;
  topBarLeftSlot?: React.ReactNode;
  showPreviewSourceBadge?: boolean;
  forceTrueRaw?: boolean;
}

// Bounded cache of already pre-decoded full-res image URLs to avoid redundant browser decode work
const decodedLoupeUrlCache = new Set<string>();

function parseDimensionsFallback(dimStr?: string): { w: number; h: number } | null {
  if (!dimStr) return null;
  const match = dimStr.match(/(\d{2,5})\s*[×xX]\s*(\d{2,5})/);
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  return w > 0 && h > 0 ? { w, h } : null;
}

export const LoupeViewer: React.FC<LoupeViewerProps> = React.memo(
  ({
    photo,
    allVisiblePhotos = [],
    projectSources,
    photoIndex,
    totalPhotos,
    categories,
    activeBank,
    filmstripHeight = 68,
    isFullscreen = false,
    showEdited: controlledShowEdited,
    compareMode: controlledCompareMode,
    onToggleFullscreen,
    onToggleShowEdited,
    onToggleCompareMode,
    onResizeFilmstrip,
    onResetFilmstripHeight,
    onPrevPhoto,
    onNextPhoto,
    onSelectPhotoById,
    selectedIds,
    onSelectPhoto,
    onToggleCategoryOnPhoto,
    onToggleReject,
    onDeletePhoto,
    onRotatePhoto,
    onSetRating,
    onTriggerQuickTagHud,
    onPhotoContextMenu,
    onHoverPhotoChange,
    topBarLeftSlot,
    showPreviewSourceBadge = false,
    forceTrueRaw = false,
  }) => {
    const lastLoggedFullResRef = useRef<string>('');
    const viewportRef = useRef<HTMLDivElement>(null);
    const filmstripElRef = useRef<HTMLDivElement | null>(null);
    const filmstripScrollRef = useHorizontalWheelScroll<HTMLDivElement>();
    const quickTagScrollRef = useHorizontalWheelScroll<HTMLDivElement>();

    const [zoom, setZoom] = useState(1);
    const [fitMode, setFitMode] = useState<LoupeFitMode>('fit');
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [isDragZooming, setIsDragZooming] = useState(false);
    const [showFilmstrip, setShowFilmstrip] = useState(true);
    const [filmstripScrollLeft, setFilmstripScrollLeft] = useState(0);
    const [filmstripViewportW, setFilmstripViewportW] = useState(1200);
    const suppressFilmstripAutoScrollRef = useRef(false);
    const [fullResSettledPhotoId, setFullResSettledPhotoId] = useState<string | null>(null);
    const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
    const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

    // Internal fallbacks when uncontrolled
    const [internalShowEdited, setInternalShowEdited] = useState(false);
    const [internalCompareMode, setInternalCompareMode] = useState(false);
    const [compareSplit, setCompareSplit] = useState(50);
    const [isDraggingCompare, setIsDraggingCompare] = useState(false);

    // Fullscreen edge-hover reveal states (zero permanent overlays when idle)
    const [fsRevealLeft, setFsRevealLeft] = useState(false);
    const [fsRevealRight, setFsRevealRight] = useState(false);
    const [fsRevealBottom, setFsRevealBottom] = useState(false);
    const [isZHeld, setIsZHeld] = useState(false);
    const [trueFullResState, setTrueFullResState] = useState<{
      photoId: string;
      url: string;
      width: number;
      height: number;
      source: string;
      decodeMs?: number;
    } | null>(null);
    const [isDecodingTrueFullRes, setIsDecodingTrueFullRes] = useState(false);
    const [trueRawPillState, setTrueRawPillState] = useState<'idle' | 'decoding' | 'ready'>('idle');
    const previewGenRef = useRef(0);
    const trueRawPillTimerRef = useRef<number | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [previewRetryNonce, setPreviewRetryNonce] = useState(0);
    const [failedSrcs, setFailedSrcs] = useState<Set<string>>(() => new Set());
    const [holdExpiredPhotoId, setHoldExpiredPhotoId] = useState<string | null>(null);
    const prevCrispFrameRef = useRef<{ photoId: string; url: string; rotation: number } | null>(null);

    const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
    const dragZoomRef = useRef<{
      clientX: number;
      clientY: number;
      relX: number;
      relY: number;
      startZoom: number;
      active: boolean;
      moved: boolean;
    } | null>(null);
    const suppressNextDoubleClickRef = useRef(false);
    const panRafRef = useRef<number | null>(null);
    const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
    const cursorPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const zHoldRestoreRef = useRef<{
      fitMode: LoupeFitMode;
      zoom: number;
      pan: { x: number; y: number };
    } | null>(null);

    const showEdited = controlledShowEdited ?? internalShowEdited;
    const compareMode = controlledCompareMode ?? internalCompareMode;
    const photoEdited = isPhotoEdited(photo);

    const handleToggleShowEdited = useCallback(() => {
      if (!photoEdited) return;
      if (onToggleShowEdited) {
        onToggleShowEdited();
      } else {
        setInternalShowEdited((v) => !v);
      }
    }, [photoEdited, onToggleShowEdited]);

    const handleToggleCompare = useCallback(() => {
      if (!photoEdited) return;
      if (onToggleCompareMode) {
        onToggleCompareMode();
      } else {
        setInternalCompareMode((v) => !v);
      }
    }, [photoEdited, onToggleCompareMode]);

    const handleToggleFullscreen = useCallback(() => {
      onToggleFullscreen?.();
    }, [onToggleFullscreen]);

    // Reset edge-hover reveals whenever fullscreen turns off
    useEffect(() => {
      if (!isFullscreen) {
        setFsRevealLeft(false);
        setFsRevealRight(false);
        setFsRevealBottom(false);
      }
    }, [isFullscreen]);

    // Track live viewport dimensions so Fill mode fills edge-to-edge even for 90°/270° rotated photos
    useEffect(() => {
      const el = viewportRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const update = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setViewportSize((prev) =>
            Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
              ? prev
              : { w: rect.width, h: rect.height }
          );
        }
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, [photo?.id, isFullscreen]);

    const categoryColorMap = React.useMemo(() => {
      const map = new Map<string, string>();
      for (const c of categories) map.set(c.id, c.color);
      return map;
    }, [categories]);

    // Reset zoom/pan/fitMode/compare split when switching to a different photo
    useEffect(() => {
      zHoldRestoreRef.current = null;
      setIsZHeld(false);
      setZoom((prev) => (prev === 1 ? prev : 1));
      setFitMode((prev) => (prev === 'fit' ? prev : 'fit'));
      setPan((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      setNaturalSize(null);
      setCompareSplit(50);
      setPreviewError(null);
      setFailedSrcs(new Set());
    }, [photo?.id]);

    // Thumbnail-first instant frame switch: keep cached thumbnail visible while pre-decoding
    // full-res URL off-thread so swapping never flashes black.
    useEffect(() => {
      if (!photo) return;
      if (
        !photo.fullResUrl ||
        photo.fullResUrl === photo.thumbnailUrl ||
        decodedLoupeUrlCache.has(photo.fullResUrl)
      ) {
        setFullResSettledPhotoId(photo.id);
        return;
      }
      const abortController = new AbortController();
      const targetUrl = photo.fullResUrl;
      const targetId = photo.id;
      const timer = window.setTimeout(() => {
        void decodeImageOffThread(targetUrl, abortController.signal).then((ok) => {
          if (abortController.signal.aborted || !ok) return;
          decodedLoupeUrlCache.add(targetUrl);
          setFullResSettledPhotoId(targetId);
        });
      }, 40);
      return () => {
        abortController.abort();
        window.clearTimeout(timer);
      };
    }, [photo?.id, photo?.fullResUrl, photo?.thumbnailUrl]);

    // True 100% native-resolution RAW preview loader + fallback recovery when preview URL is missing
    useEffect(() => {
      if (!photo) {
        setTrueFullResState(null);
        setIsDecodingTrueFullRes(false);
        setPreviewError(null);
        return;
      }
      const missingDirectUrl = !photo.thumbnailUrl && !photo.fullResUrl;
      const isRaw =
        photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
      // Two-tier instant swap: keep thumbnail visible at 0ms while ALWAYS fetching
      // the true full-resolution preview in the background for the active photo in
      // Loupe, Split, and Fullscreen (never waiting until zoom > 1.05).
      const hasDiskPath = Boolean(photo.nefPath || photo.jpgPath || photo.filePath);
      if (photo.isSample && !missingDirectUrl) {
        setIsDecodingTrueFullRes(false);
        return;
      }
      if (!isRaw && !missingDirectUrl && !hasDiskPath) {
        setIsDecodingTrueFullRes(false);
        return;
      }
      const cached = getCachedTrueFullResPreview(photo);
      if (cached && !failedSrcs.has(cached.objectUrl)) {
        setHoldExpiredPhotoId(null);
        prevCrispFrameRef.current = {
          photoId: photo.id,
          url: cached.objectUrl,
          rotation: photo.rotation || 0,
        };
        setTrueFullResState({
          photoId: photo.id,
          url: cached.objectUrl,
          width: cached.width,
          height: cached.height,
          source: cached.source,
          decodeMs: cached.decodeMs,
        });
        if (cached.width > 0 && cached.height > 0) {
          setNaturalSize({ w: cached.width, h: cached.height });
        }
        setPreviewError(null);
        setIsDecodingTrueFullRes(false);
        return;
      }

      let cancelled = false;
      const myGen = ++previewGenRef.current;
      const abortController = new AbortController();
      setIsDecodingTrueFullRes(true);
      setHoldExpiredPhotoId(null);
      if (missingDirectUrl) setPreviewError(null);
      // 75ms hold-frame grace period: keep previous sharp photo visible while fast decodes finish
      const holdFrameTimer = window.setTimeout(() => {
        if (cancelled || myGen !== previewGenRef.current) return;
        setHoldExpiredPhotoId(photo.id);
      }, 75);
      const hangTimer = window.setTimeout(() => {
        if (cancelled || myGen !== previewGenRef.current) return;
        abortController.abort();
        setIsDecodingTrueFullRes(false);
        if (missingDirectUrl) {
          logWarn('preview', `Loupe preview extraction timed out for ${photo.displayFilename}`);
          setPreviewError(`Preview extraction timed out for ${photo.displayFilename}.`);
        }
      }, 10000);

      void resolveTrueFullResPreview(photo, abortController.signal)
        .then(async (entry) => {
          if (cancelled || myGen !== previewGenRef.current || abortController.signal.aborted) return;
          if (!entry) {
            window.clearTimeout(holdFrameTimer);
            window.clearTimeout(hangTimer);
            setHoldExpiredPhotoId(photo.id);
            setIsDecodingTrueFullRes(false);
            if (missingDirectUrl) {
              setPreviewError(`Could not extract a preview from ${photo.displayFilename}.`);
            }
            return;
          }
          // Pre-decode full-res image off-thread before swapping src to prevent black flash
          await decodeImageOffThread(entry.objectUrl, abortController.signal);
          if (cancelled || myGen !== previewGenRef.current || abortController.signal.aborted) return;
          window.clearTimeout(holdFrameTimer);
          window.clearTimeout(hangTimer);
          setHoldExpiredPhotoId(null);
          setIsDecodingTrueFullRes(false);
          setPreviewError(null);
          decodedLoupeUrlCache.add(entry.objectUrl);
          prevCrispFrameRef.current = {
            photoId: photo.id,
            url: entry.objectUrl,
            rotation: photo.rotation || 0,
          };
          setTrueFullResState({
            photoId: photo.id,
            url: entry.objectUrl,
            width: entry.width,
            height: entry.height,
            source: entry.source,
            decodeMs: entry.decodeMs,
          });
          if (entry.width > 0 && entry.height > 0) {
            setNaturalSize({ w: entry.width, h: entry.height });
          }
        })
        .catch(() => {
          if (cancelled || myGen !== previewGenRef.current) return;
          window.clearTimeout(holdFrameTimer);
          window.clearTimeout(hangTimer);
          setHoldExpiredPhotoId(photo.id);
          setIsDecodingTrueFullRes(false);
          if (missingDirectUrl) {
            setPreviewError(`Failed to load preview for ${photo.displayFilename}.`);
          }
        });
      return () => {
        cancelled = true;
        abortController.abort();
        window.clearTimeout(holdFrameTimer);
        window.clearTimeout(hangTimer);
      };
    }, [
      photo?.id,
      photo?.filePath,
      photo?.nefPath,
      photo?.jpgPath,
      previewRetryNonce,
    ]);

    // Auto True-RAW demosaic upgrade when zoomed past 100% (debounced 500ms, cancellable)
    // or immediately when Developer Force True RAW Demosaic is enabled.
    useEffect(() => {
      if (trueRawPillTimerRef.current !== null) {
        window.clearTimeout(trueRawPillTimerRef.current);
        trueRawPillTimerRef.current = null;
      }
      if (!photo || photo.isSample) {
        setTrueRawPillState('idle');
        return;
      }
      const isRaw =
        photo.format === 'RAW' || photo.format === 'NEF' || photo.format === 'RAW+JPG';
      const currentIsTrueRaw =
        Boolean(trueFullResState) &&
        trueFullResState!.photoId === photo.id &&
        isTrueRawSource(trueFullResState!.source);

      if (
        !shouldTriggerRawDeepZoomUpgrade({
          isRaw,
          zoom,
          fitMode,
          alreadyTrueRaw: currentIsTrueRaw,
          forceTrueRaw,
        })
      ) {
        setTrueRawPillState('idle');
        return;
      }

      const cachedRaw = getCachedTrueRawPreview(photo);
      if (cachedRaw && !failedSrcs.has(cachedRaw.objectUrl)) {
        setTrueFullResState({
          photoId: photo.id,
          url: cachedRaw.objectUrl,
          width: cachedRaw.width,
          height: cachedRaw.height,
          source: cachedRaw.source,
          decodeMs: cachedRaw.decodeMs,
        });
        if (cachedRaw.width > 0 && cachedRaw.height > 0) {
          setNaturalSize({ w: cachedRaw.width, h: cachedRaw.height });
        }
        setTrueRawPillState('ready');
        trueRawPillTimerRef.current = window.setTimeout(() => {
          setTrueRawPillState('idle');
        }, 2500);
        return;
      }

      let cancelled = false;
      const abortController = new AbortController();
      const delayMs = forceTrueRaw ? 0 : RAW_DEEP_ZOOM_DEBOUNCE_MS;

      const debounceTimer = window.setTimeout(() => {
        if (cancelled) return;
        setTrueRawPillState('decoding');
        void resolveTrueRawDemosaicPreview(photo, abortController.signal)
          .then(async (entry) => {
            if (cancelled || abortController.signal.aborted) return;
            if (!entry) {
              setTrueRawPillState('idle');
              return;
            }
            await decodeImageOffThread(entry.objectUrl, abortController.signal);
            if (cancelled || abortController.signal.aborted) return;
            decodedLoupeUrlCache.add(entry.objectUrl);
            setTrueFullResState({
              photoId: photo.id,
              url: entry.objectUrl,
              width: entry.width,
              height: entry.height,
              source: entry.source,
              decodeMs: entry.decodeMs,
            });
            if (entry.width > 0 && entry.height > 0) {
              setNaturalSize({ w: entry.width, h: entry.height });
            }
            setTrueRawPillState('ready');
            trueRawPillTimerRef.current = window.setTimeout(() => {
              setTrueRawPillState('idle');
            }, 2500);
          })
          .catch(() => {
            if (!cancelled) setTrueRawPillState('idle');
          });
      }, delayMs);

      return () => {
        cancelled = true;
        window.clearTimeout(debounceTimer);
        abortController.abort();
        if (trueRawPillTimerRef.current !== null) {
          window.clearTimeout(trueRawPillTimerRef.current);
          trueRawPillTimerRef.current = null;
        }
      };
    }, [photo?.id, photo?.format, photo?.isSample, zoom, fitMode, forceTrueRaw, trueFullResState?.photoId, trueFullResState?.source]);

    useEffect(() => {
      return () => {
        if (panRafRef.current !== null) {
          window.cancelAnimationFrame(panRafRef.current);
        }
      };
    }, []);

    // Low-priority background pre-warm (prefetch + off-thread decode) of immediate neighbors (N+1, N-1)
    useEffect(() => {
      if (!allVisiblePhotos.length || photoIndex < 0) return;
      const abortController = new AbortController();
      let idleHandle: number | null = null;

      const runPrewarm = () => {
        if (abortController.signal.aborted || document.visibilityState === 'hidden') return;
        const neighborOffsets = [1, -1];
        for (const offset of neighborOffsets) {
          const target = allVisiblePhotos[photoIndex + offset];
          if (!target) continue;
          const directSrc = target.fullResUrl || target.thumbnailUrl;
          if (directSrc && !decodedLoupeUrlCache.has(directSrc)) {
            if (decodedLoupeUrlCache.size > 80) {
              decodedLoupeUrlCache.clear();
            }
            void decodeImageOffThread(directSrc, abortController.signal).then((ok) => {
              if (ok && !abortController.signal.aborted) {
                decodedLoupeUrlCache.add(directSrc);
              }
            });
          }
          // Quietly pre-warm the full-res preview cache for immediate neighbor frames
          if (!target.isSample && (target.nefPath || target.jpgPath || target.filePath)) {
            void resolveTrueFullResPreview(target, abortController.signal).then((entry) => {
              if (!entry || abortController.signal.aborted) return;
              if (!decodedLoupeUrlCache.has(entry.objectUrl)) {
                void decodeImageOffThread(entry.objectUrl, abortController.signal).then((ok) => {
                  if (ok && !abortController.signal.aborted) {
                    decodedLoupeUrlCache.add(entry.objectUrl);
                  }
                });
              }
            });
          }
        }
      };

      const timer = window.setTimeout(() => {
        if (abortController.signal.aborted) return;
        if (typeof (window as any).requestIdleCallback === 'function') {
          idleHandle = (window as any).requestIdleCallback(runPrewarm, { timeout: 250 });
        } else {
          runPrewarm();
        }
      }, 100);

      return () => {
        abortController.abort();
        window.clearTimeout(timer);
        if (idleHandle !== null && typeof (window as any).cancelIdleCallback === 'function') {
          (window as any).cancelIdleCallback(idleHandle);
        }
      };
    }, [allVisiblePhotos, photoIndex]);

    // Track filmstrip width so horizontal virtualization fills 100% of available strip width
    useEffect(() => {
      const el = filmstripElRef.current;
      if (!el) return;
      const measure = () => {
        const w = el.clientWidth;
        if (w > 0) setFilmstripViewportW(w);
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, [showFilmstrip, isFullscreen, allVisiblePhotos.length]);

    // Gently keep active photo visible inside filmstrip ONLY on photo navigation (never on right-click)
    const lastAutoScrolledPhotoIdRef = useRef<string | null>(null);
    useEffect(() => {
      if (!photo || (!showFilmstrip && !isFullscreen)) return;
      if (lastAutoScrolledPhotoIdRef.current === photo.id) return;
      lastAutoScrolledPhotoIdRef.current = photo.id;
      if (suppressFilmstripAutoScrollRef.current) {
        suppressFilmstripAutoScrollRef.current = false;
        return;
      }
      const el = filmstripElRef.current;
      if (!el || photoIndex < 0) return;
      const thumbH = Math.max(36, (isFullscreen ? 68 : filmstripHeight) - 16);
      const thumbW = Math.round(thumbH * 1.32);
      const step = thumbW + 6;
      const itemLeft = 12 + photoIndex * step;
      const itemRight = itemLeft + thumbW;
      const viewLeft = el.scrollLeft;
      const viewRight = viewLeft + el.clientWidth;
      if (itemLeft < viewLeft + 24) {
        el.scrollLeft = Math.max(0, itemLeft - 24);
      } else if (itemRight > viewRight - 24) {
        el.scrollLeft = Math.max(0, itemRight - el.clientWidth + 24);
      }
    }, [photo?.id, photoIndex, showFilmstrip, isFullscreen, filmstripHeight]);

    // Global drag tracking for compare slider so dragging outside the line stays buttery
    const updateCompareSplitFromClientX = useCallback((clientX: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setCompareSplit(Math.max(0, Math.min(100, pct)));
    }, []);

    useEffect(() => {
      if (!isDraggingCompare) return;
      const onMove = (e: MouseEvent) => {
        updateCompareSplitFromClientX(e.clientX);
      };
      const onUp = () => setIsDraggingCompare(false);
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
    }, [isDraggingCompare, updateCompareSplitFromClientX]);

    // Keep latest zoom/pan/dims in refs so native wheel & Hold-Z listeners stay fresh
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const panRef = useRef(pan);
    panRef.current = pan;
    const fitModeRef = useRef(fitMode);
    fitModeRef.current = fitMode;
    const dprVal = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const fallbackDimsRef = parseDimensionsFallback(photo?.exif?.dimensions);
    const activeDimsRef = useRef<{ w: number; h: number } | null>(naturalSize || fallbackDimsRef);
    activeDimsRef.current = naturalSize || fallbackDimsRef;
    const viewportSizeRef = useRef(viewportSize);
    viewportSizeRef.current = viewportSize;
    const rotRef = useRef(((photo?.rotation || 0) % 360 + 360) % 360);
    rotRef.current = ((photo?.rotation || 0) % 360 + 360) % 360;

    // Helper: compute displayed fit-scale factor relative to 1:1 DPR actual pixels
    const getActualMinScale = () => {
      const dims = activeDimsRef.current;
      const vp = viewportSizeRef.current;
      if (!dims || vp.w <= 0 || vp.h <= 0) return 0.15;
      const isRot90 = rotRef.current === 90 || rotRef.current === 270;
      const natW = (isRot90 ? dims.h : dims.w) / dprVal;
      const natH = (isRot90 ? dims.w : dims.h) / dprVal;
      if (natW <= 0 || natH <= 0) return 0.15;
      const fitScale = Math.min(vp.w / natW, vp.h / natH);
      return Math.min(1, Math.max(0.08, fitScale));
    };

    const clampPanForMode = (
      nextPan: { x: number; y: number },
      mode: LoupeFitMode,
      nextZoom: number
    ): { x: number; y: number } => {
      const dims = activeDimsRef.current;
      const vp = viewportSizeRef.current;
      if (!dims || vp.w <= 0 || vp.h <= 0) return nextPan;
      const isRot90 = rotRef.current === 90 || rotRef.current === 270;
      const baseW = isRot90 ? dims.h : dims.w;
      const baseH = isRot90 ? dims.w : dims.h;
      if (baseW <= 0 || baseH <= 0) return nextPan;

      let dispW = 0;
      let dispH = 0;
      if (mode === 'actual') {
        dispW = (baseW / dprVal) * nextZoom;
        dispH = (baseH / dprVal) * nextZoom;
      } else if (mode === 'fill') {
        const coverScale = Math.max(vp.w / baseW, vp.h / baseH);
        dispW = baseW * coverScale * nextZoom;
        dispH = baseH * coverScale * nextZoom;
      } else {
        const fitScale = Math.min(vp.w / baseW, vp.h / baseH);
        dispW = baseW * fitScale * nextZoom;
        dispH = baseH * fitScale * nextZoom;
      }

      const maxPanX = Math.max(0, (dispW - vp.w) / 2);
      const maxPanY = Math.max(0, (dispH - vp.h) / 2);
      return {
        x: Math.max(-maxPanX, Math.min(maxPanX, nextPan.x)),
        y: Math.max(-maxPanY, Math.min(maxPanY, nextPan.y)),
      };
    };

    // Hold Z -> momentary 100% (1:1 Actual Size) sharpness check centered on mouse cursor
    useEffect(() => {
      if (!photo) return;
      const isEditableTarget = (target: EventTarget | null) => {
        if (!(target instanceof HTMLElement)) return false;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key.toLowerCase() !== 'z') return;
        if (isEditableTarget(e.target)) return;
        if (zHoldRestoreRef.current) return;

        zHoldRestoreRef.current = {
          fitMode: fitModeRef.current,
          zoom: zoomRef.current,
          pan: { ...panRef.current },
        };

        const vp = viewportSizeRef.current;
        const dims = activeDimsRef.current;
        const cur = cursorPosRef.current;
        let nextPan = { x: 0, y: 0 };
        if (dims && vp.w > 0 && vp.h > 0) {
          const isRot90 = rotRef.current === 90 || rotRef.current === 270;
          const natW = (isRot90 ? dims.h : dims.w) / dprVal;
          const natH = (isRot90 ? dims.w : dims.h) / dprVal;
          const fitScale = Math.min(vp.w / natW, vp.h / natH);
          const ratio = fitScale > 0 ? 1 / fitScale : 2;
          // Center the exact image point under the cursor inside the viewport
          nextPan = { x: -cur.x * ratio, y: -cur.y * ratio };
        }

        setIsZHeld(true);
        setFitMode('actual');
        setZoom(1);
        setPan(clampPanForMode(nextPan, 'actual', 1));
      };

      const restoreZHold = () => {
        const snap = zHoldRestoreRef.current;
        if (!snap) return;
        zHoldRestoreRef.current = null;
        setIsZHeld(false);
        setFitMode(snap.fitMode);
        setZoom(snap.zoom);
        setPan(snap.pan);
      };

      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key.toLowerCase() === 'z') restoreZHold();
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', restoreZHold);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', restoreZHold);
      };
    }, [photo?.id, dprVal]);

    useEffect(() => {
      const el = viewportRef.current;
      if (!el) return;
      const onNativeWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - (rect.left + rect.width / 2);
        const cursorY = e.clientY - (rect.top + rect.height / 2);

        const curMode = fitModeRef.current;
        const curZoom = zoomRef.current;
        const curPan = panRef.current;
        const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;

        if (curMode === 'actual') {
          const minActual = getActualMinScale();
          const nextZoom = Math.min(8, Math.max(minActual, Number((curZoom * factor).toFixed(3))));
          // Snap cleanly back to Fit mode once zooming out reaches viewport fit scale
          if (e.deltaY > 0 && nextZoom <= minActual + 0.015) {
            setFitMode('fit');
            setZoom(1);
            setPan({ x: 0, y: 0 });
            return;
          }
          const scaleRatio = nextZoom / curZoom;
          const rawPan = {
            x: cursorX - (cursorX - curPan.x) * scaleRatio,
            y: cursorY - (cursorY - curPan.y) * scaleRatio,
          };
          setZoom(nextZoom);
          setPan(clampPanForMode(rawPan, 'actual', nextZoom));
          return;
        }

        const nextZoom = Math.min(8, Math.max(1, Number((curZoom * factor).toFixed(2))));

        if (nextZoom === 1 && curMode === 'fit') {
          setZoom(1);
          setPan({ x: 0, y: 0 });
          return;
        }

        const scaleRatio = nextZoom / curZoom;
        const rawPan = {
          x: cursorX - (cursorX - curPan.x) * scaleRatio,
          y: cursorY - (cursorY - curPan.y) * scaleRatio,
        };

        setZoom(nextZoom);
        setPan(clampPanForMode(rawPan, curMode, nextZoom));
      };
      el.addEventListener('wheel', onNativeWheel, { passive: false });
      return () => el.removeEventListener('wheel', onNativeWheel);
    }, [photo?.id, isFullscreen]);

    if (!photo) {
      return (
        <div
          data-testid="loupe-empty-state"
          className="flex-1 min-h-0 min-w-0 flex flex-col bg-[#08090C] text-neutral-500 text-xs select-none"
        >
          {topBarLeftSlot && (
            <div className="h-10 px-3 border-b border-neutral-800/80 bg-[#141518] flex items-center gap-2 shrink-0">
              {topBarLeftSlot}
            </div>
          )}
          <div className="flex-1 min-h-0 flex items-center justify-center px-4 text-center">
            Select or import a photo to inspect in high-resolution Loupe View
          </div>
        </div>
      );
    }

    const rot = ((photo.rotation || 0) % 360 + 360) % 360;
    const isRot90 = rot === 90 || rot === 270;
    const activeCompare = compareMode && photoEdited;
    const activeEdited = showEdited && photoEdited;
    const editBadgeLabel = formatEditSummaryLabel(photo);
    const hasRenderedEdit = Boolean(photo.editedPreviewUrl);
    const cropAlignment = computeCompareCropAlignmentTransform(photo.xmpCrop);
    const shouldApplyXmpFilter = Boolean(
      !hasRenderedEdit && photo.xmpCssFilter && photo.xmpCssFilter !== 'none'
    );
    const shouldApplyXmpCrop = Boolean(!hasRenderedEdit && photo.xmpCrop?.hasCustomCrop);

    const canPan = zoom > 1 || fitMode === 'actual' || fitMode === 'fill';

    const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (activeCompare && (e.target as HTMLElement)?.closest('[data-testid="loupe-compare-handle"]')) {
        return;
      }
      if (!canPan && activeCompare) {
        updateCompareSplitFromClientX(e.clientX);
        setIsDraggingCompare(true);
        return;
      }
      if (!canPan && fitMode === 'fit' && viewportRef.current) {
        const rect = viewportRef.current.getBoundingClientRect();
        dragZoomRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          relX: e.clientX - (rect.left + rect.width / 2),
          relY: e.clientY - (rect.top + rect.height / 2),
          startZoom: zoomRef.current,
          active: true,
          moved: false,
        };
        return;
      }
      setIsDragging(true);
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    };

    const handleViewportMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (viewportRef.current) {
        const rect = viewportRef.current.getBoundingClientRect();
        cursorPosRef.current = {
          x: e.clientX - (rect.left + rect.width / 2),
          y: e.clientY - (rect.top + rect.height / 2),
        };
        // Edge-hover reveal when in frameless fullscreen mode
        if (isFullscreen) {
          const lx = e.clientX - rect.left;
          const ly = e.clientY - rect.top;
          const nearLeft = lx < 96;
          const nearRight = rect.width - lx < 96;
          const nearBottom = rect.height - ly < 120;
          if (nearLeft !== fsRevealLeft) setFsRevealLeft(nearLeft);
          if (nearRight !== fsRevealRight) setFsRevealRight(nearRight);
          if (nearBottom !== fsRevealBottom) setFsRevealBottom(nearBottom);
        }
      }

      if (dragZoomRef.current?.active) {
        const dz = dragZoomRef.current;
        const dx = e.clientX - dz.clientX;
        const dy = e.clientY - dz.clientY;
        if (!dz.moved && Math.hypot(dx, dy) < 5) return;
        dz.moved = true;
        if (!isDragZooming) setIsDragZooming(true);
        const nextZoom = computeDragToZoomScale(dz.startZoom, dx, dy, { minZoom: 1, maxZoom: 8 });
        if (nextZoom <= 1.005) {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        } else {
          const nextPan = clampPanForMode(
            {
              x: -dz.relX * (nextZoom - 1),
              y: -dz.relY * (nextZoom - 1),
            },
            'fit',
            nextZoom
          );
          setZoom(nextZoom);
          setPan(nextPan);
        }
        return;
      }

      if (!isDragging) return;
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      pendingPanRef.current = clampPanForMode(
        {
          x: dragStartRef.current.panX + dx,
          y: dragStartRef.current.panY + dy,
        },
        fitModeRef.current,
        zoomRef.current
      );
      if (panRafRef.current === null) {
        panRafRef.current = window.requestAnimationFrame(() => {
          panRafRef.current = null;
          if (pendingPanRef.current) {
            setPan(pendingPanRef.current);
          }
        });
      }
    };

    const handleMouseUp = () => {
      if (dragZoomRef.current?.active) {
        if (dragZoomRef.current.moved) {
          suppressNextDoubleClickRef.current = true;
          window.setTimeout(() => {
            suppressNextDoubleClickRef.current = false;
          }, 180);
        }
        dragZoomRef.current = null;
        setIsDragZooming(false);
      }
      setIsDragging(false);
    };

    const handleViewportMouseLeave = () => {
      if (dragZoomRef.current?.active) {
        dragZoomRef.current = null;
        setIsDragZooming(false);
      }
      setIsDragging(false);
      if (isFullscreen) {
        setFsRevealLeft(false);
        setFsRevealRight(false);
        setFsRevealBottom(false);
      }
    };

    const handleResetZoom = () => {
      setFitMode('fit');
      setZoom(1);
      setPan({ x: 0, y: 0 });
    };

    const handleSetFitMode = (mode: LoupeFitMode) => {
      setFitMode(mode);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    };

    const handleDoubleClick = () => {
      if (activeCompare) return;
      if (suppressNextDoubleClickRef.current) {
        suppressNextDoubleClickRef.current = false;
        return;
      }
      if (zoom > 1 || fitMode !== 'fit') {
        handleResetZoom();
      } else {
        setFitMode('fit');
        setZoom(2);
        setPan({ x: 0, y: 0 });
      }
    };

    const loupeContextActions: LoupeContextMenuActions = {
      zoom,
      fitMode,
      showFilmstrip,
      canToggleFilmstrip: allVisiblePhotos.length > 1,
      isFullscreen,
      showEdited: activeEdited,
      compareMode: activeCompare,
      canToggleEdited: photoEdited,
      onSetZoom: (preset: number) => {
        setFitMode('fit');
        setZoom(preset);
        if (preset <= 1) setPan({ x: 0, y: 0 });
      },
      onSetFitMode: handleSetFitMode,
      onZoomIn: () => {
        if (fitMode === 'actual') {
          setZoom((z) => Math.min(8, Number((z * 1.5).toFixed(2))));
          return;
        }
        setZoom((z) => Math.min(8, Number((z * 1.5).toFixed(2))));
      },
      onZoomOut: () => {
        if (fitMode === 'actual') {
          const minActual = getActualMinScale();
          const next = Number((zoom / 1.5).toFixed(3));
          if (next <= minActual + 0.015) {
            setFitMode('fit');
            setZoom(1);
            setPan({ x: 0, y: 0 });
          } else {
            setZoom(Math.max(minActual, next));
            setPan((p) => clampPanForMode(p, 'actual', Math.max(minActual, next)));
          }
          return;
        }
        setZoom((z) => {
          const next = Math.max(1, Number((z / 1.5).toFixed(2)));
          if (next <= 1) setPan({ x: 0, y: 0 });
          else setPan((p) => clampPanForMode(p, fitMode, next));
          return next;
        });
      },
      onResetZoom: handleResetZoom,
      onToggleFilmstrip: () => setShowFilmstrip((s) => !s),
      onToggleFullscreen: handleToggleFullscreen,
      onToggleEdited: handleToggleShowEdited,
      onToggleCompare: handleToggleCompare,
    };

    const canUseFullRes =
      Boolean(photo.fullResUrl) &&
      (zoom > 1 ||
        fitMode === 'actual' ||
        isZHeld ||
        fullResSettledPhotoId === photo.id ||
        decodedLoupeUrlCache.has(photo.fullResUrl!));
    const upgradedTrueUrl =
      trueFullResState && trueFullResState.photoId === photo.id && !failedSrcs.has(trueFullResState.url)
        ? trueFullResState.url
        : null;
    const heldCrispFrame =
      !upgradedTrueUrl &&
      !photo.isSample &&
      holdExpiredPhotoId !== photo.id &&
      prevCrispFrameRef.current &&
      prevCrispFrameRef.current.photoId !== photo.id &&
      !failedSrcs.has(prevCrispFrameRef.current.url)
        ? prevCrispFrameRef.current
        : null;
    const isHoldingPrevFrame = Boolean(heldCrispFrame);
    const lumiMediaFallbackUrl = !photo.isSample
      ? buildLumiMediaUrl(photo.jpgPath || photo.filePath)
      : '';
    const candidateSources = [
      upgradedTrueUrl,
      heldCrispFrame?.url || null,
      canUseFullRes ? photo.fullResUrl : photo.thumbnailUrl,
      photo.fullResUrl,
      photo.thumbnailUrl,
      lumiMediaFallbackUrl,
    ].filter((u): u is string => typeof u === 'string' && u.length > 0 && !failedSrcs.has(u));
    const originalSrc = candidateSources[0] || '';
    const editedSrc =
      !isHoldingPrevFrame && photo.editedPreviewUrl && !failedSrcs.has(photo.editedPreviewUrl)
        ? photo.editedPreviewUrl
        : originalSrc;

    const handlePreviewImgError = (badUrl: string) => {
      if (!badUrl) return;
      logWarn('preview', `Loupe image failed to decode for ${photo.displayFilename}`, badUrl.slice(0, 120));
      setFailedSrcs((prev) => {
        const next = new Set(prev);
        next.add(badUrl);
        return next;
      });
    };

    // Physical 1:1 pixel sizing accounting for devicePixelRatio
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const fallbackDims = parseDimensionsFallback(photo.exif?.dimensions);
    const actualDims = naturalSize || fallbackDims;

    const getImageStyle = (extra?: {
      filter?: string;
      cropTransform?: string;
      rotationOverride?: number;
    }): React.CSSProperties => {
      // Reserve subtle stage padding inside non-fullscreen Loupe when fitting at 1x
      const pad = isFullscreen || fitMode === 'fill' ? 0 : 24;
      const availW = Math.max(0, viewportSize.w - pad);
      const availH = Math.max(0, viewportSize.h - pad);

      const effectiveRot =
        typeof extra?.rotationOverride === 'number' ? extra.rotationOverride : rot;
      const effectiveIsRot90 = effectiveRot === 90 || effectiveRot === 270;

      const sizing = computeCrispImageSizing({
        zoom,
        fitMode,
        natW: actualDims?.w || 0,
        natH: actualDims?.h || 0,
        viewW: availW,
        viewH: availH,
        isRot90: effectiveIsRot90,
        dpr,
      });

      const tx = Math.round(pan.x);
      const ty = Math.round(pan.y);
      const useTransformScale = !sizing.usesExplicitSize && sizing.cssScale !== 1;
      const isIdentityTransform =
        tx === 0 && ty === 0 && !useTransformScale && effectiveRot === 0 && !extra?.cropTransform;

      const transformParts: string[] = [];
      if (tx !== 0 || ty !== 0) {
        transformParts.push(isDragging ? `translate3d(${tx}px, ${ty}px, 0)` : `translate(${tx}px, ${ty}px)`);
      }
      if (useTransformScale) {
        transformParts.push(`scale(${sizing.cssScale})`);
      }
      if (effectiveRot !== 0) {
        transformParts.push(`rotate(${effectiveRot}deg)`);
      }
      if (extra?.cropTransform) {
        transformParts.push(extra.cropTransform);
      }

      const style: React.CSSProperties = {
        imageOrientation: 'from-image',
        transform: isIdentityTransform ? undefined : transformParts.join(' '),
        transformOrigin: 'center center',
        transition:
          isDragging || isDragZooming || sizing.usesExplicitSize || (zoom === 1 && fitMode === 'fit')
            ? 'none'
            : 'transform 65ms ease-out',
        ...(extra?.filter ? { filter: extra.filter } : {}),
      };

      if (sizing.usesExplicitSize && sizing.width && sizing.height) {
        style.width = `${sizing.width}px`;
        style.height = `${sizing.height}px`;
        style.maxWidth = 'none';
        style.maxHeight = 'none';
      }

      return style;
    };

    const isCrispZoomActive = isFullscreen || zoom > 1.005 || fitMode === 'actual' || isZHeld;
    const isExplicitZoomSized =
      (fitMode === 'actual' && Boolean(actualDims)) ||
      fitMode === 'fill' ||
      (fitMode === 'fit' && zoom > 1.005 && Boolean(actualDims) && viewportSize.w > 0 && viewportSize.h > 0);

    const imageClassName = isExplicitZoomSized
      ? 'max-w-none max-h-none shrink-0 pointer-events-none select-none'
      : 'w-full h-full object-contain pointer-events-none select-none rounded-xs';

    const fitBadgeLabel = isDecodingTrueFullRes
      ? 'Decoding 100% RAW…'
      : isZHeld
        ? trueFullResState?.photoId === photo.id && trueFullResState.source === 'libraw-wasm'
          ? '100% RAW Hold Z'
          : '100% Hold Z'
        : fitMode === 'fill'
          ? 'Fill'
          : fitMode === 'actual'
            ? zoom === 1
              ? `1:1 (${Math.round(dpr * 100)}% DPR)`
              : `${Math.round(zoom * 100)}%`
            : zoom > 1
              ? `${Math.round(zoom * 100)}%`
              : null;

    const filmstripContent = (isFsOverlay: boolean) => {
      const stripH = isFsOverlay ? 72 : filmstripHeight;
      const thumbH = Math.max(36, (isFsOverlay ? 68 : filmstripHeight) - 16);
      const thumbW = Math.round(thumbH * 1.32);
      const gap = 6;
      const padX = 12;
      const step = thumbW + gap;
      const total = allVisiblePhotos.length;
      const trackW = total > 0 ? padX * 2 + total * step - gap : 0;
      const overscan = 6;
      const visibleStart = Math.max(0, Math.floor((filmstripScrollLeft - padX) / step) - overscan);
      const visibleEnd = Math.min(
        total,
        Math.ceil((filmstripScrollLeft + Math.max(320, filmstripViewportW)) / step) + overscan
      );
      const renderedSlice = allVisiblePhotos.slice(visibleStart, visibleEnd);

      return (
        <div
          ref={(node) => {
            filmstripElRef.current = node;
            filmstripScrollRef(node);
          }}
          data-testid={isFsOverlay ? 'loupe-fullscreen-filmstrip' : 'loupe-filmstrip'}
          onScroll={(e) => setFilmstripScrollLeft(e.currentTarget.scrollLeft)}
          style={{ height: `${stripH}px` }}
          className={
            isFsOverlay
              ? 'relative rounded-xl bg-[#0F1012]/94 border border-white/10 overflow-x-auto overflow-y-hidden w-full max-w-[94vw]'
              : 'relative w-full min-w-full bg-[#0A0C10] overflow-x-auto overflow-y-hidden shrink-0'
          }
        >
          <div
            className="relative h-full min-w-full flex items-center"
            style={{ width: `${Math.max(filmstripViewportW, trackW)}px` }}
          >
            {renderedSlice.map((item, offsetIdx) => {
              const absIdx = visibleStart + offsetIdx;
              const isActive = item.id === photo.id;
              const isSelected = Boolean(selectedIds?.has(item.id));
              const itemRot = ((item.rotation || 0) % 360 + 360) % 360;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`filmstrip-item-${item.id}`}
                  data-selected={isSelected || isActive ? 'true' : 'false'}
                  onClick={(e) => {
                    if (onSelectPhoto && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                      onSelectPhoto(item.id, {
                        ctrlKey: e.ctrlKey,
                        metaKey: e.metaKey,
                        shiftKey: e.shiftKey,
                      });
                    } else if (onSelectPhoto) {
                      onSelectPhoto(item.id, { ctrlKey: false, metaKey: false, shiftKey: false });
                    } else {
                      onSelectPhotoById?.(item.id);
                    }
                  }}
                  onMouseEnter={() => onHoverPhotoChange?.(item.id)}
                  onMouseLeave={() => onHoverPhotoChange?.(null)}
                  onContextMenu={(e) => {
                    if (onPhotoContextMenu) {
                      e.preventDefault();
                      e.stopPropagation();
                      suppressFilmstripAutoScrollRef.current = true;
                      onPhotoContextMenu(e, item, loupeContextActions, { preserveFocus: true });
                    }
                  }}
                  onMouseUp={(e) => e.currentTarget.blur()}
                  title={item.displayFilename}
                  style={{
                    position: 'absolute',
                    left: `${padX + absIdx * step}px`,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    height: `${thumbH}px`,
                    width: `${thumbW}px`,
                    contain: 'layout style paint',
                  }}
                  className={`rounded overflow-hidden border transition-colors shrink-0 bg-[#07080B] flex items-center justify-center cursor-pointer ${
                    isActive
                      ? 'border-amber-400 ring-1 ring-amber-400/70 z-10'
                      : isSelected
                        ? 'border-[var(--st-accent)] ring-1 ring-[var(--st-accent)]/50 opacity-100 z-[5]'
                        : 'border-neutral-800 opacity-65 hover:opacity-100'
                  }`}
                >
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      alt={item.displayFilename}
                      decoding="async"
                      style={
                        itemRot === 90 || itemRot === 270
                          ? {
                              imageOrientation: 'from-image',
                              maxWidth: `${Math.max(16, thumbH - 4)}px`,
                              maxHeight: `${Math.max(16, thumbW - 4)}px`,
                              transform: `rotate(${itemRot}deg)`,
                            }
                          : {
                              imageOrientation: 'from-image',
                              ...(itemRot !== 0 ? { transform: `rotate(${itemRot}deg)` } : {}),
                            }
                      }
                      className="max-w-full max-h-full w-auto h-auto object-contain shrink-0"
                      draggable={false}
                    />
                  ) : (
                    <div className="w-full h-full bg-neutral-900 flex items-center justify-center text-[9px] font-mono text-neutral-500">
                      RAW
                    </div>
                  )}
                  {(item.rating || 0) > 0 && (
                    <span
                      title={`${item.rating} stars`}
                      className="absolute top-0.5 right-0.5 px-1 rounded bg-black/80 text-amber-400 font-mono text-[8px] font-bold leading-tight pointer-events-none"
                    >
                      ★{item.rating}
                    </span>
                  )}
                  {isPhotoEdited(item) && (
                    <span
                      title="Edited (XMP / rendered edit)"
                      className="absolute top-0.5 left-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400 pointer-events-none"
                    />
                  )}
                  {item.categoryIds.length > 0 && (
                    <div className="absolute bottom-0.5 left-0.5 right-0.5 flex gap-0.5 justify-center">
                      {item.categoryIds.slice(0, 3).map((cid) => (
                        <span
                          key={cid}
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: categoryColorMap.get(cid) || '#F59E0B' }}
                        />
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      );
    };

    const rootClassName = isFullscreen
      ? 'fixed inset-0 z-[110] bg-black flex flex-col h-screen w-screen overflow-hidden select-none'
      : 'flex-1 min-h-0 min-w-0 flex flex-col h-full w-full bg-[#08090C] overflow-hidden select-none relative';

    return (
      <div
        data-testid={isFullscreen ? 'loupe-fullscreen-viewer' : 'loupe-viewer'}
        className={rootClassName}
      >
        {/* Top Loupe Header Row — Hidden completely in frameless fullscreen mode */}
        {!isFullscreen && (
          <div className="h-10 px-3 border-b border-neutral-800/80 bg-[#141518] flex items-center justify-between gap-2 shrink-0 overflow-hidden">
            {/* Left: Optional view switcher + Index + Filename + Format */}
            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              {topBarLeftSlot && (
                <div className="flex items-center gap-1.5 pr-2 mr-0.5 border-r border-neutral-800/80 shrink-0">
                  {topBarLeftSlot}
                </div>
              )}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onPrevPhoto}
                  onMouseUp={(e) => e.currentTarget.blur()}
                  disabled={photoIndex <= 0}
                  aria-label="Previous photo"
                  className="p-0.5 rounded hover:bg-neutral-800 disabled:opacity-35 text-neutral-400 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-[11px] text-neutral-400 tabular-nums whitespace-nowrap shrink-0">
                  {photoIndex + 1} of {totalPhotos}
                </span>
                <button
                  type="button"
                  onClick={onNextPhoto}
                  onMouseUp={(e) => e.currentTarget.blur()}
                  disabled={photoIndex >= totalPhotos - 1}
                  aria-label="Next photo"
                  className="p-0.5 rounded hover:bg-neutral-800 disabled:opacity-35 text-neutral-400 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <span className="text-neutral-600 text-xs" aria-hidden="true">
                ·
              </span>

              <span className="font-mono text-xs font-semibold text-white truncate">
                {photo.displayFilename}
              </span>

              <span className="font-mono text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#1B1D21] border border-neutral-800 text-neutral-300 shrink-0">
                {(photo.format === 'RAW' || photo.format === 'NEF') && photo.rawExtension
                  ? photo.rawExtension
                  : photo.format}
              </span>
            </div>

            {/* Right: Ratings + HUD + Reject + Delete + Fullscreen */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onSetRating && (
                <div
                  role="group"
                  aria-label="Star rating"
                  data-testid="loupe-rating-bar"
                  className="flex items-center gap-0.5 px-1 py-0.5 shrink-0"
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= (photo.rating || 0);
                    return (
                      <button
                        key={star}
                        type="button"
                        data-testid={`loupe-rate-${star}`}
                        onClick={() => onSetRating(photo.id, star)}
                        onMouseUp={(e) => e.currentTarget.blur()}
                        title={`Rate ${star} star${star > 1 ? 's' : ''} (Shift+${star}, repeat to clear)`}
                        className="p-0.5 rounded hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            active
                              ? 'text-amber-400 fill-amber-400'
                              : 'text-neutral-500 hover:text-amber-300'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={onTriggerQuickTagHud}
                onMouseUp={(e) => e.currentTarget.blur()}
                title="Open Rapid Tag HUD (Alt)"
                className="px-2 py-1 rounded-md bg-[#141518] hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-amber-300 text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Tag className="w-3 h-3" />
                <span>HUD</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleReject(photo.id)}
                onMouseUp={(e) => e.currentTarget.blur()}
                title="Toggle Reject (X)"
                className={`p-1.5 rounded-md border transition-colors shrink-0 cursor-pointer ${
                  photo.rejected
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:text-rose-300 hover:border-neutral-700'
                }`}
                aria-label={photo.rejected ? 'Unreject photo' : 'Reject photo'}
              >
                <Ban className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onDeletePhoto(photo.id)}
                onMouseUp={(e) => e.currentTarget.blur()}
                aria-label={`Delete ${photo.displayFilename} from catalog`}
                title="Delete photo from catalog (Delete / Backspace)"
                className="p-1.5 rounded-md bg-[#141518] hover:bg-rose-500/20 border border-neutral-800 hover:border-rose-500/40 text-neutral-400 hover:text-rose-300 transition-colors shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {onToggleFullscreen && (
                <button
                  type="button"
                  data-testid="loupe-fullscreen-btn"
                  onClick={handleToggleFullscreen}
                  onMouseUp={(e) => e.currentTarget.blur()}
                  title="Frameless Fullscreen Viewer (Shift+F)"
                  aria-label="Enter fullscreen photo viewer"
                  className="p-1.5 rounded-md bg-[#141518] hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-amber-300 transition-colors shrink-0 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Secondary EXIF & Rotation Sub-Bar — Hidden in frameless fullscreen mode */}
        {!isFullscreen && (
          <div
            data-testid="loupe-exif-bar"
            onContextMenu={(e) => {
              if (onPhotoContextMenu) {
                e.preventDefault();
                e.stopPropagation();
                onPhotoContextMenu(e, photo, loupeContextActions);
              }
            }}
            title="Right-click for Zoom, Fit/Fill/1:1, Compare, Editors & Filmstrip"
            className="h-9 px-3 border-b border-neutral-800/80 bg-[#141518] flex items-center justify-between gap-3 shrink-0 overflow-hidden"
          >
            <div
              data-testid="loupe-exif-text"
              className="text-[11px] tabular-nums text-neutral-400 truncate min-w-0 flex-1"
              title={`${photo.exif.camera} · ${photo.exif.focalLength} · ${photo.exif.aperture} · ${photo.exif.shutterSpeed} · ISO ${photo.exif.iso}${rot !== 0 ? ` · ${rot}°` : ''}${editBadgeLabel ? ` · ${editBadgeLabel}` : ''}`}
            >
              {photo.exif.camera} · {photo.exif.focalLength} · {photo.exif.aperture} ·{' '}
              {photo.exif.shutterSpeed} · ISO {photo.exif.iso}
              {rot !== 0 ? ` · ${rot}°` : ''}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {photoEdited && (
                <div className="flex items-center gap-1 pr-1.5 mr-0.5 border-r border-neutral-800/80 shrink-0">
                  <button
                    type="button"
                    data-testid="loupe-show-edited-btn"
                    onClick={handleToggleShowEdited}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    title={`Toggle Edited view (${editBadgeLabel}) · Shortcut: \\`}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeEdited && !activeCompare
                        ? 'bg-white/12 border-white/40 text-white'
                        : 'bg-[#0F1012] border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800'
                    }`}
                  >
                    <Sliders className="w-3 h-3" />
                    <span>{activeEdited && !activeCompare ? 'Edited' : 'Show Edited'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="loupe-compare-btn"
                    onClick={handleToggleCompare}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    title={`Before / After Compare Slider (${editBadgeLabel}) · Shortcut: Y`}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeCompare
                        ? 'bg-white/12 border-white/40 text-white'
                        : 'bg-[#0F1012] border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800'
                    }`}
                  >
                    <Columns2 className="w-3 h-3" />
                    <span>Compare</span>
                  </button>
                </div>
              )}
              {fitBadgeLabel && (
                <span className="px-1.5 py-0.5 mr-0.5 rounded bg-[#0F1012] border border-neutral-800/80 text-[10px] font-mono tabular-nums text-neutral-200 shrink-0">
                  {fitBadgeLabel}
                </span>
              )}
              {onRotatePhoto && (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRotatePhoto(photo.id, -90)}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    title="Rotate 90° Counter-Clockwise (Q)"
                    className="px-1.5 py-0.5 text-[10px] font-mono rounded hover:bg-neutral-800 text-neutral-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Q</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRotatePhoto(photo.id, 90)}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    title="Rotate 90° Clockwise (E)"
                    className="px-1.5 py-0.5 text-[10px] font-mono rounded hover:bg-neutral-800 text-neutral-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
                  >
                    <RotateCw className="w-3 h-3" />
                    <span>E</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Interactive Zoom, Pan, Rotation & Compare Canvas Viewport */}
        <div
          ref={viewportRef}
          data-testid="loupe-canvas-viewport"
          onMouseDown={handleMouseDown}
          onMouseEnter={() => onHoverPhotoChange?.(photo.id)}
          onMouseMove={handleViewportMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            handleViewportMouseLeave();
            onHoverPhotoChange?.(null);
          }}
          onDoubleClick={handleDoubleClick}
          draggable={false}
          onContextMenu={(e) => {
            if (onPhotoContextMenu) {
              e.preventDefault();
              e.stopPropagation();
              onPhotoContextMenu(e, photo, loupeContextActions);
            }
          }}
          className={`flex-1 min-h-0 min-w-0 relative overflow-hidden ${
            isFullscreen ? 'bg-black' : 'bg-[#0F1012]'
          } ${
            canPan
              ? isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : activeCompare
                ? 'cursor-ew-resize'
                : isDragZooming
                  ? 'cursor-ew-resize'
                  : 'cursor-zoom-in'
          }`}
        >
          {/* Main Photo Layer (Single or Synchronized Compare) */}
          {originalSrc ? (
            activeCompare ? (
              <div
                data-testid="loupe-compare-container"
                className={`absolute ${
                  isFullscreen || fitMode === 'fill' ? 'inset-0' : 'inset-3'
                } overflow-hidden`}
              >
                {/* AFTER / Edited Layer */}
                <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
                  <img
                    src={editedSrc}
                    alt={`${photo.displayFilename} (Edited)`}
                    referrerPolicy="no-referrer"
                    decoding={isCrispZoomActive ? 'sync' : 'async'}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                        const logKey = `${photo.id}|${img.currentSrc}`;
                        if (lastLoggedFullResRef.current !== logKey) {
                          lastLoggedFullResRef.current = logKey;
                          logInfo(
                            'preview',
                            `Loupe decoded ${photo.displayFilename}: ${img.naturalWidth}×${img.naturalHeight}`,
                            { photoId: photo.id, source: trueFullResState?.source || 'direct' }
                          );
                        }
                      }
                    }}
                    style={getImageStyle({
                      filter: !isHoldingPrevFrame && shouldApplyXmpFilter ? photo.xmpCssFilter : undefined,
                      cropTransform: !isHoldingPrevFrame && shouldApplyXmpCrop ? cropAlignment.transform : undefined,
                      rotationOverride: heldCrispFrame?.rotation,
                    })}
                    className={imageClassName}
                  />
                </div>

                {/* BEFORE / Original Layer (clipped cleanly to compareSplit %) */}
                <div
                  className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
                  style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                >
                  <img
                    src={originalSrc}
                    alt={`${photo.displayFilename} (Original)`}
                    referrerPolicy="no-referrer"
                    decoding={isCrispZoomActive ? 'sync' : 'async'}
                    draggable={false}
                    onError={() => handlePreviewImgError(originalSrc)}
                    style={getImageStyle({
                      cropTransform: !isHoldingPrevFrame && shouldApplyXmpCrop ? cropAlignment.transform : undefined,
                      rotationOverride: heldCrispFrame?.rotation,
                    })}
                    className={imageClassName}
                  />
                </div>

                {/* Draggable Compare Wipe Handle */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Before and After compare slider"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(compareSplit)}
                  data-testid="loupe-compare-handle"
                  style={{ left: `${compareSplit}%` }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingCompare(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      e.stopPropagation();
                      setCompareSplit((v) => Math.max(0, v - (e.shiftKey ? 10 : 2)));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      e.stopPropagation();
                      setCompareSplit((v) => Math.min(100, v + (e.shiftKey ? 10 : 2)));
                    }
                  }}
                  className="absolute inset-y-0 -translate-x-1/2 w-5 flex items-center justify-center cursor-ew-resize z-20 focus:outline-none group"
                >
                  <div className="h-full w-px bg-white/85 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
                  <div className="w-7 h-7 rounded-full bg-black/80 border border-white/80 text-white flex items-center justify-center shrink-0 absolute shadow-lg group-hover:scale-105 group-focus:ring-2 group-focus:ring-amber-400 transition-transform">
                    <ChevronLeft className="w-3 h-3 -mr-0.5" />
                    <ChevronRight className="w-3 h-3 -ml-0.5" />
                  </div>
                </div>

                {/* Subtle Before/After corner tags only while comparing */}
                {!isFullscreen && (
                  <>
                    <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded bg-black/70 border border-white/10 text-[10px] font-medium text-neutral-200 pointer-events-none">
                      Original
                    </div>
                    <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-black/70 border border-white/10 text-[10px] font-medium text-amber-300 pointer-events-none">
                      {hasRenderedEdit ? 'Edited' : `Edited (${editBadgeLabel || 'XMP'})`}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div
                className={`absolute ${
                  isFullscreen || fitMode === 'fill' ? 'inset-0' : 'inset-3'
                } flex items-center justify-center overflow-hidden`}
              >
                <img
                  src={activeEdited ? editedSrc : originalSrc}
                  alt={photo.displayFilename}
                  referrerPolicy="no-referrer"
                  decoding={isCrispZoomActive ? 'sync' : 'async'}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                      const logKey = `${photo.id}|${img.currentSrc}`;
                      if (lastLoggedFullResRef.current !== logKey) {
                        lastLoggedFullResRef.current = logKey;
                        logInfo(
                          'preview',
                          `Loupe decoded ${photo.displayFilename}: ${img.naturalWidth}×${img.naturalHeight}`,
                          { photoId: photo.id, source: trueFullResState?.source || 'direct' }
                        );
                      }
                    }
                  }}
                  onError={() => handlePreviewImgError(activeEdited ? editedSrc : originalSrc)}
                  style={getImageStyle({
                    filter:
                      !isHoldingPrevFrame && activeEdited && shouldApplyXmpFilter
                        ? photo.xmpCssFilter
                        : undefined,
                    cropTransform:
                      !isHoldingPrevFrame && activeEdited && shouldApplyXmpCrop
                        ? cropAlignment.transform
                        : undefined,
                    rotationOverride: heldCrispFrame?.rotation,
                  })}
                  className={imageClassName}
                />
              </div>
            )
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
              {previewError || (!isDecodingTrueFullRes && failedSrcs.size > 0) ? (
                <>
                  <p className="font-mono text-xs text-neutral-300 max-w-md">
                    {previewError || `Preview could not be decoded for ${photo.displayFilename}.`}
                  </p>
                  <button
                    type="button"
                    data-testid="loupe-retry-preview-btn"
                    onClick={() => {
                      setFailedSrcs(new Set());
                      setPreviewError(null);
                      setPreviewRetryNonce((n) => n + 1);
                    }}
                    className="px-3 py-1.5 rounded-md border border-[var(--st-border)] bg-[var(--st-bg-panel)] text-xs font-medium text-[var(--st-text)] hover:border-[var(--st-accent)] cursor-pointer transition-colors"
                  >
                    Retry Preview
                  </button>
                </>
              ) : (
                <div className="font-mono text-xs text-neutral-400">
                  Extracting preview from {photo.displayFilename}...
                </div>
              )}
            </div>
          )}

          {/* Left/Right Navigation Buttons: always subtle in normal Loupe; edge-hover only in Fullscreen */}
          <button
            type="button"
            data-testid="loupe-prev-btn"
            onClick={(e) => {
              e.stopPropagation();
              onPrevPhoto();
            }}
            disabled={photoIndex <= 0}
            aria-label="Previous Frame"
            className={`absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-white transition-opacity duration-200 z-30 cursor-pointer ${
              isFullscreen
                ? fsRevealLeft
                  ? 'opacity-100 disabled:opacity-25 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
                : 'opacity-80 hover:opacity-100 disabled:opacity-20'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            data-testid="loupe-next-btn"
            onClick={(e) => {
              e.stopPropagation();
              onNextPhoto();
            }}
            disabled={photoIndex >= totalPhotos - 1}
            aria-label="Next Frame"
            className={`absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-white transition-opacity duration-200 z-30 cursor-pointer ${
              isFullscreen
                ? fsRevealRight
                  ? 'opacity-100 disabled:opacity-25 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
                : 'opacity-80 hover:opacity-100 disabled:opacity-20'
            }`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {/* Subtle Zoom / Reject Status Overlay — never shown permanently in frameless fullscreen */}
          {!isFullscreen && (zoom > 1 || photo.rejected) && (
            <div className="absolute top-3 inset-x-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div>
                {photo.rejected && (
                  <span className="px-2 py-0.5 rounded bg-rose-600/90 text-white font-mono text-[11px] font-bold shrink-0">
                    REJECTED (X)
                  </span>
                )}
              </div>
              {zoom > 1 && (
                <div className="px-2.5 py-0.5 rounded bg-black/75 border border-neutral-800 font-mono text-[11px] text-amber-300 shrink-0">
                  {Math.round(zoom * 100)}% · Drag to pan
                </div>
              )}
            </div>
          )}

          {/* Non-intrusive True-RAW Deep-Zoom Upgrade Pill + Developer Preview Source Badge */}
          {(trueRawPillState !== 'idle' || showPreviewSourceBadge) && (
            <div className="absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-1.5 pointer-events-none select-none">
              {trueRawPillState === 'decoding' && (
                <span
                  data-testid="loupe-raw-decoding-pill"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0F1012]/94 border border-amber-500/40 text-[10.5px] font-mono text-amber-200 shadow-lg"
                >
                  <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                  <span>Decoding RAW...</span>
                </span>
              )}
              {trueRawPillState === 'ready' && (
                <span
                  data-testid="loupe-true-raw-pill"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/95 border border-emerald-500/50 text-[10.5px] font-mono text-emerald-200 shadow-lg"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>True RAW 1:1</span>
                </span>
              )}
              {showPreviewSourceBadge && (
                <span
                  data-testid="loupe-dev-source-badge"
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#0F1012]/94 border border-neutral-700/80 text-[10px] font-mono text-neutral-200 tabular-nums shadow"
                >
                  <span
                    className={
                      trueFullResState &&
                      trueFullResState.photoId === photo.id &&
                      isTrueRawSource(trueFullResState.source)
                        ? 'text-emerald-300 font-semibold'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {trueFullResState && trueFullResState.photoId === photo.id
                      ? formatPreviewSourceLabel(trueFullResState.source)
                      : 'Thumbnail'}
                  </span>
                  {actualDims && actualDims.w > 0 && actualDims.h > 0 && (
                    <span className="text-neutral-400">
                      {actualDims.w}×{actualDims.h}
                    </span>
                  )}
                  {trueFullResState &&
                    trueFullResState.photoId === photo.id &&
                    typeof trueFullResState.decodeMs === 'number' && (
                      <span className="text-neutral-500">{trueFullResState.decodeMs}ms</span>
                    )}
                </span>
              )}
            </div>
          )}

          {/* Fullscreen Bottom Edge-Hover Filmstrip + Minimal Exit Pill */}
          {isFullscreen && (
            <div
              data-testid="loupe-fullscreen-bottom-hud"
              className={`absolute inset-x-0 bottom-0 pb-4 pt-8 flex flex-col items-center gap-2 transition-all duration-200 z-30 ${
                fsRevealBottom
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-6 pointer-events-none'
              }`}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {allVisiblePhotos.length > 1 && filmstripContent(true)}
              <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F1012]/94 border border-white/10 text-[11px] text-neutral-300">
                <span className="font-mono text-neutral-200">{photo.displayFilename}</span>
                <span className="text-neutral-600">·</span>
                <span className="tabular-nums text-neutral-400">
                  {photoIndex + 1} / {totalPhotos}
                </span>
                {onToggleFullscreen && (
                  <>
                    <span className="text-neutral-600">·</span>
                    <button
                      type="button"
                      data-testid="loupe-exit-fullscreen-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleFullscreen();
                      }}
                      className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      <Minimize2 className="w-3 h-3" />
                      <span>Exit (Shift+F)</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Normal Docked Filmstrip Bar — Hidden in frameless fullscreen mode */}
        {!isFullscreen && showFilmstrip && allVisiblePhotos.length > 1 && (
          <>
            {onResizeFilmstrip && (
              <ResizeHandle
                direction="vertical"
                testId="resize-filmstrip-divider"
                ariaLabel="Resize Loupe filmstrip height"
                onDragDelta={(dy) => onResizeFilmstrip(-dy)}
                onReset={onResetFilmstripHeight}
              />
            )}
            {filmstripContent(false)}
          </>
        )}

        {/* Bottom Rapid Category Assignment Strip — Hidden in frameless fullscreen mode */}
        {!isFullscreen && (
          <div
            ref={quickTagScrollRef}
            data-testid="loupe-quick-tag-strip"
            className="min-h-10 px-3 py-1.5 border-t border-neutral-800 bg-[#0F1012] flex items-center gap-1.5 overflow-x-auto shrink-0"
          >
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium text-neutral-500 mr-1 whitespace-nowrap">
                Quick Tag:
              </span>
              {categories.map((cat, idx) => {
                const isAssigned = photo.categoryIds.includes(cat.id);
                const qk = getCategoryQuickKey(idx, activeBank);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onToggleCategoryOnPhoto(photo.id, cat.id)}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isAssigned
                        ? 'bg-amber-500/15 text-white border-amber-400/70 font-semibold'
                        : 'bg-[#141518] text-neutral-400 border-neutral-800 hover:text-neutral-200 hover:border-neutral-700'
                    }`}
                  >
                    <TagAvatar category={cat} size="xs" shape="circle" />
                    <span>{cat.name}</span>
                    {qk !== null && (
                      <span className="font-mono text-[10px] text-neutral-500">[{qk}]</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }
);

LoupeViewer.displayName = 'LoupeViewer';
