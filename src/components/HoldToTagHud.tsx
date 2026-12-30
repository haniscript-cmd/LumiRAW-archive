import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Lock,
  Pin,
  PinOff,
  Plus,
  Search,
  Snowflake,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { Category, PhotoAsset } from '../types/studio';
import {
  filterCategoriesByPrefix,
  getCategoryQuickKey,
} from '../utils/cullingLogic';
import { RapidTagPlacementMode } from '../utils/cullingHistory';
import { TagAvatar } from './TagAvatar';

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface HoldToTagHudProps {
  visible: boolean;
  frozen: boolean;
  targetPhotos: PhotoAsset[];
  categories: Category[];
  activeBank: number;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  /** In Freeze mode, maps photoId -> staged categoryIds array so changes are pending until Space/Enter */
  stagedPhotoCategories?: Record<string, string[]> | null;
  modifiedDuringHold: boolean;
  autoAdvance: boolean;
  placementMode?: RapidTagPlacementMode;
  splitGridElRef?: React.RefObject<HTMLDivElement | null>;
  splitLoupeElRef?: React.RefObject<HTMLDivElement | null>;
  onToggleCategory: (categoryId: string) => void;
  onToggleFreeze?: () => void;
  onCommitFrozenStay: () => void;
  onCommitFrozenAdvance: () => void;
  onApplyAndNext?: () => void;
  onCancelFrozen: () => void;
  onOpenQuickCreateTag: () => void;
  onAddToRawQueue?: () => void;
  onReorderCategories?: (fromIndex: number, toIndex: number) => void;
}

const HoldToTagHudImpl: React.FC<HoldToTagHudProps> = ({
  visible,
  frozen,
  targetPhotos,
  categories,
  activeBank,
  searchQuery,
  onSearchQueryChange,
  stagedPhotoCategories,
  modifiedDuringHold,
  autoAdvance,
  placementMode = 'workspace-center',
  splitGridElRef,
  splitLoupeElRef,
  onToggleCategory,
  onToggleFreeze,
  onCommitFrozenStay,
  onCommitFrozenAdvance,
  onApplyAndNext,
  onCancelFrozen,
  onOpenQuickCreateTag,
  onAddToRawQueue,
  onReorderCategories,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [splitRects, setSplitRects] = useState<{
    grid: RectBox | null;
    loupe: RectBox | null;
    vw: number;
    vh: number;
  }>({ grid: null, loupe: null, vw: 1440, vh: 900 });

  // Dual-zone drag state: reorder (left number badge handle) vs paint-select (plain row sweep)
  const [reorderDragState, setReorderDragState] = useState<{
    fromIndex: number;
    overIndex: number;
    deltaY: number;
    rowPitch: number;
  } | null>(null);
  const reorderDragRef = useRef<{
    fromIndex: number;
    overIndex: number;
    startY: number;
    rowPitch: number;
    didMove: boolean;
  } | null>(null);
  const paintStateRef = useRef<{
    startCatId: string;
    targetAdd: boolean;
    active: boolean;
    paintedIds: Set<string>;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const filteredCategories = useMemo(
    () => (visible ? filterCategoriesByPrefix(categories, searchQuery) : []),
    [visible, categories, searchQuery]
  );

  // Clean up any in-flight drag/paint state if HUD hides
  useEffect(() => {
    if (!visible) {
      reorderDragRef.current = null;
      paintStateRef.current = null;
      setReorderDragState(null);
      suppressNextClickRef.current = false;
    }
  }, [visible]);

  // Keep latest callbacks/state in refs for window pointermove/pointerup listeners
  const latestToggleRef = useRef(onToggleCategory);
  latestToggleRef.current = onToggleCategory;
  const latestReorderRef = useRef(onReorderCategories);
  latestReorderRef.current = onReorderCategories;
  const latestTargetPhotosRef = useRef(targetPhotos);
  latestTargetPhotosRef.current = targetPhotos;
  const latestStagedRef = useRef(stagedPhotoCategories);
  latestStagedRef.current = stagedPhotoCategories;
  const latestFrozenRef = useRef(frozen);
  latestFrozenRef.current = frozen;

  const latestFilteredLenRef = useRef(filteredCategories.length);
  latestFilteredLenRef.current = filteredCategories.length;

  useEffect(() => {
    if (!visible) return;
    const isCatFullyAssigned = (catId: string): boolean => {
      const photosNow = latestTargetPhotosRef.current;
      const stagedNow = latestStagedRef.current;
      const frozenNow = latestFrozenRef.current;
      return photosNow.every((p) => {
        const ids = frozenNow && stagedNow && stagedNow[p.id] ? stagedNow[p.id] : p.categoryIds;
        return ids.includes(catId);
      });
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = reorderDragRef.current;
      if (drag) {
        const deltaY = e.clientY - drag.startY;
        if (Math.abs(deltaY) > 2) {
          drag.didMove = true;
        }
        const total = Math.max(1, latestFilteredLenRef.current);
        const shift = Math.round(deltaY / Math.max(24, drag.rowPitch));
        const overIdx = Math.max(0, Math.min(total - 1, drag.fromIndex + shift));
        drag.overIndex = overIdx;
        setReorderDragState({
          fromIndex: drag.fromIndex,
          overIndex: overIdx,
          deltaY,
          rowPitch: drag.rowPitch,
        });
        return;
      }

      const paint = paintStateRef.current;
      if (!paint) return;
      const hitEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const rowBtn = hitEl?.closest('[data-hud-tag-row="true"]') as HTMLElement | null;
      if (!rowBtn) return;
      const catId = rowBtn.getAttribute('data-hud-tag-cat-id');
      if (!catId) return;

      if (!paint.active) {
        if (catId === paint.startCatId) return;
        paint.active = true;
        suppressNextClickRef.current = true;
        if (!paint.paintedIds.has(paint.startCatId)) {
          paint.paintedIds.add(paint.startCatId);
          if (isCatFullyAssigned(paint.startCatId) !== paint.targetAdd) {
            latestToggleRef.current(paint.startCatId);
          }
        }
      }

      if (!paint.paintedIds.has(catId)) {
        paint.paintedIds.add(catId);
        if (isCatFullyAssigned(catId) !== paint.targetAdd) {
          latestToggleRef.current(catId);
        }
      }
    };

    const handlePointerUp = () => {
      let didSuppress = false;
      if (reorderDragRef.current) {
        const { fromIndex, overIndex, didMove } = reorderDragRef.current;
        reorderDragRef.current = null;
        setReorderDragState(null);
        didSuppress = true;
        if (didMove && fromIndex !== overIndex && latestReorderRef.current) {
          latestReorderRef.current(fromIndex, overIndex);
        }
      }
      if (paintStateRef.current) {
        const wasActive = paintStateRef.current.active;
        paintStateRef.current = null;
        if (wasActive) {
          didSuppress = true;
        }
      }
      if (didSuppress) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [visible]);

  // Measure Split Grid & Loupe rects dynamically inside useLayoutEffect with ResizeObserver
  // + rAF fallback so the VERY FIRST open in Split + single-selection centers over Grid
  // immediately while keeping Loupe 100% clear and unobstructed.
  const measureSplitRects = useMemo(() => {
    return () => {
      const g = splitGridElRef?.current?.getBoundingClientRect();
      const l = splitLoupeElRef?.current?.getBoundingClientRect();
      return {
        grid:
          g && g.width > 40 && g.height > 40
            ? { left: g.left, top: g.top, width: g.width, height: g.height }
            : null,
        loupe:
          l && l.width > 40 && l.height > 40
            ? { left: l.left, top: l.top, width: l.width, height: l.height }
            : null,
        vw: typeof window !== 'undefined' ? window.innerWidth : 1440,
        vh: typeof window !== 'undefined' ? window.innerHeight : 900,
      };
    };
  }, [splitGridElRef, splitLoupeElRef]);

  useLayoutEffect(() => {
    if (!visible || placementMode !== 'split-grid-center') return;
    const applyMeasure = () => {
      const next = measureSplitRects();
      setSplitRects((prev) => {
        if (
          prev.vw === next.vw &&
          prev.vh === next.vh &&
          prev.grid?.left === next.grid?.left &&
          prev.grid?.top === next.grid?.top &&
          prev.grid?.width === next.grid?.width &&
          prev.grid?.height === next.grid?.height &&
          prev.loupe?.left === next.loupe?.left &&
          prev.loupe?.top === next.loupe?.top &&
          prev.loupe?.width === next.loupe?.width &&
          prev.loupe?.height === next.loupe?.height
        ) {
          return prev;
        }
        return next;
      });
    };
    applyMeasure();
    window.addEventListener('resize', applyMeasure);
    const raf = window.requestAnimationFrame(applyMeasure);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(applyMeasure);
      if (splitGridElRef?.current) ro.observe(splitGridElRef.current);
      if (splitLoupeElRef?.current) ro.observe(splitLoupeElRef.current);
    }
    return () => {
      window.removeEventListener('resize', applyMeasure);
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [visible, placementMode, measureSplitRects, splitGridElRef, splitLoupeElRef]);

  // Allow mouse wheel anywhere on the page while HUD is visible to scroll the tag list smoothly
  useEffect(() => {
    if (!visible) return;
    const handleWindowWheel = (e: WheelEvent) => {
      const el = scrollContainerRef.current;
      if (!el) return;
      if (el.scrollHeight > el.clientHeight) {
        if (!el.contains(e.target as Node)) {
          e.preventDefault();
          el.scrollTop += e.deltaY;
        }
      }
    };
    window.addEventListener('wheel', handleWindowWheel, { passive: false });
    return () => window.removeEventListener('wheel', handleWindowWheel);
  }, [visible]);

  // Reset scroll to top whenever search query changes
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [searchQuery]);

  if (!visible || targetPhotos.length === 0) return null;

  const singlePhoto = targetPhotos.length === 1 ? targetPhotos[0] : null;
  const isSearching = searchQuery.trim().length > 0;

  const getEffectiveCategoryIds = (photo: PhotoAsset): string[] => {
    if (frozen && stagedPhotoCategories && stagedPhotoCategories[photo.id]) {
      return stagedPhotoCategories[photo.id];
    }
    return photo.categoryIds;
  };

  const handlePrimaryApplyNext = () => {
    if (frozen) {
      onCommitFrozenAdvance();
    } else if (onApplyAndNext) {
      onApplyAndNext();
    } else {
      onCommitFrozenAdvance();
    }
  };

  const photoCountLabel = singlePhoto
    ? singlePhoto.displayFilename
    : `${targetPhotos.length} Photos`;

  // Synchronous fallback measurement on the very first open render so we never
  // flash centered over the Loupe pane waiting for an async effect.
  const effectiveSplitRects =
    placementMode === 'split-grid-center'
      ? splitRects.grid && splitRects.loupe
        ? splitRects
        : measureSplitRects()
      : splitRects;

  const hasSplitCutout =
    placementMode === 'split-grid-center' &&
    Boolean(effectiveSplitRects.grid) &&
    Boolean(effectiveSplitRects.loupe);

  // Compute exact card positioning style for Cases A, B, and C
  let cardWrapperStyle: React.CSSProperties | undefined;
  let cardWrapperClass = '';

  if (placementMode === 'split-grid-center' && effectiveSplitRects.grid) {
    const g = effectiveSplitRects.grid;
    const centerX = Math.max(
      200,
      Math.min(effectiveSplitRects.vw - 200, g.left + g.width / 2)
    );
    const centerY = Math.max(
      140,
      Math.min(effectiveSplitRects.vh - 140, g.top + g.height / 2)
    );
    cardWrapperClass = 'fixed z-[162] -translate-x-1/2 -translate-y-1/2 pointer-events-auto';
    cardWrapperStyle = {
      left: `${Math.round(centerX)}px`,
      top: `${Math.round(centerY)}px`,
    };
  } else if (placementMode === 'loupe-left-edge') {
    cardWrapperClass = 'fixed left-5 top-1/2 -translate-y-1/2 z-[162] pointer-events-auto';
  } else {
    cardWrapperClass =
      'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[162] pointer-events-auto';
  }

  const handleBackdropMouseDown = (e: React.MouseEvent) => {
    if (!frozen) return;
    e.preventDefault();
    e.stopPropagation();
    onCancelFrozen();
  };

  const renderSelectiveBackdrops = () => {
    const scrimBg = frozen ? 'rgba(10, 11, 14, 0.76)' : 'rgba(10, 11, 14, 0.56)';

    // Case A: Split view with 1 photo -> selectively dim everything EXCEPT the Loupe pane (zero blur!)
    if (hasSplitCutout && effectiveSplitRects.loupe) {
      const l = effectiveSplitRects.loupe;
      const dimClass = frozen
        ? 'fixed z-[160] pointer-events-auto st-backdrop-enter'
        : 'fixed z-[160] pointer-events-none st-backdrop-enter';
      return (
        <>
          {/* Left region: Sidebar + Split Grid column */}
          {l.left > 0 && (
            <div
              data-testid="hud-backdrop-left"
              onMouseDown={handleBackdropMouseDown}
              className={dimClass}
              style={{
                left: 0,
                top: 0,
                width: `${Math.ceil(l.left)}px`,
                height: '100vh',
                backgroundColor: scrimBg,
              }}
            />
          )}
          {/* Top bar above Loupe */}
          {l.top > 0 && (
            <div
              data-testid="hud-backdrop-top"
              onMouseDown={handleBackdropMouseDown}
              className={dimClass}
              style={{
                left: `${Math.ceil(l.left)}px`,
                top: 0,
                width: `${Math.max(0, Math.ceil(effectiveSplitRects.vw - l.left))}px`,
                height: `${Math.ceil(l.top)}px`,
                backgroundColor: scrimBg,
              }}
            />
          )}
          {/* Bottom strip below Loupe (status bar if present) */}
          {l.top + l.height < effectiveSplitRects.vh - 1 && (
            <div
              data-testid="hud-backdrop-bottom"
              onMouseDown={handleBackdropMouseDown}
              className={dimClass}
              style={{
                left: `${Math.ceil(l.left)}px`,
                top: `${Math.floor(l.top + l.height)}px`,
                width: `${Math.max(0, Math.ceil(effectiveSplitRects.vw - l.left))}px`,
                height: `${Math.max(0, Math.ceil(effectiveSplitRects.vh - (l.top + l.height)))}px`,
                backgroundColor: scrimBg,
              }}
            />
          )}
          {/* Right edge past Loupe (if any) */}
          {l.left + l.width < effectiveSplitRects.vw - 1 && (
            <div
              onMouseDown={handleBackdropMouseDown}
              className={dimClass}
              style={{
                left: `${Math.floor(l.left + l.width)}px`,
                top: `${Math.ceil(l.top)}px`,
                width: `${Math.max(0, Math.ceil(effectiveSplitRects.vw - (l.left + l.width)))}px`,
                height: `${Math.ceil(l.height)}px`,
                backgroundColor: scrimBg,
              }}
            />
          )}
        </>
      );
    }

    // Never flash a full-screen dim scrim over Loupe if Split mode hasn't finished measuring
    if (placementMode === 'split-grid-center') {
      return null;
    }

    // Case C: Full-width Loupe or Fullscreen -> keep center of photo crystal clear (zero blur!)
    if (placementMode === 'loupe-left-edge') {
      if (!frozen) return null;
      return (
        <div
          data-testid="hud-backdrop-light"
          onMouseDown={handleBackdropMouseDown}
          className="fixed inset-0 z-[160] pointer-events-auto st-backdrop-enter"
          style={{ backgroundColor: 'rgba(10, 11, 14, 0.22)' }}
        />
      );
    }

    // Case B: Pure Grid, Compare, or Multi-Selection -> crisp zero-blur semi-opaque scrim
    return (
      <div
        data-testid="hud-backdrop-standard"
        onMouseDown={handleBackdropMouseDown}
        className={`fixed inset-0 z-[160] st-backdrop-enter ${
          frozen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        style={{ backgroundColor: scrimBg }}
      />
    );
  };

  return (
    <div
      role="dialog"
      aria-label="Rapid Tag Quick Categorization HUD"
      data-testid="hold-to-tag-hud"
      data-frozen={frozen ? 'true' : 'false'}
      data-placement={placementMode}
      className="fixed inset-0 z-[160] pointer-events-none"
    >
      {renderSelectiveBackdrops()}

      <div className={cardWrapperClass} style={cardWrapperStyle}>
        <div
          data-testid="hold-to-tag-hud-card"
          onMouseDown={(e) => e.stopPropagation()}
          className="st-modal-enter w-[380px] max-w-[calc(100vw-32px)] max-h-[75vh] rounded-xl bg-[var(--st-bg-panel,#141518)] shadow-2xl p-3.5 select-none flex flex-col border"
          style={{
            borderColor: frozen ? 'var(--st-accent)' : 'var(--st-border-strong, var(--st-border))',
            contain: 'layout paint',
          }}
        >
          {/* Compact Header */}
          <div className="flex items-center justify-between pb-2.5 shrink-0 gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: frozen
                    ? 'color-mix(in srgb, var(--st-accent) 16%, var(--st-bg-elevated))'
                    : 'var(--st-bg-elevated)',
                  borderColor: frozen ? 'var(--st-accent)' : 'var(--st-border)',
                  color: frozen ? 'var(--st-accent)' : 'var(--st-text-secondary)',
                }}
              >
                {frozen ? (
                  <Snowflake className="w-3.5 h-3.5" />
                ) : (
                  <Tag className="w-3.5 h-3.5" />
                )}
              </span>
              <h3 className="text-[13px] font-semibold text-[var(--st-text-primary)] tracking-tight whitespace-nowrap">
                Rapid Tag
              </h3>
              {frozen && (
                <span
                  data-testid="hud-frozen-indicator"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold uppercase tracking-wider shrink-0 border"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--st-accent) 14%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--st-accent) 45%, transparent)',
                    color: 'var(--st-accent)',
                  }}
                >
                  <Lock className="w-2.5 h-2.5" />
                  Pin
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0 min-w-0">
              <span
                data-testid="hud-photo-count-pill"
                title={photoCountLabel}
                className="px-1.5 py-0.5 rounded border border-[var(--st-border)] bg-[var(--st-bg-elevated)] font-mono text-[10px] font-medium text-[var(--st-text-secondary)] truncate max-w-[130px]"
              >
                {photoCountLabel}
              </span>
              {onToggleFreeze && (
                <button
                  type="button"
                  data-testid="hud-freeze-toggle-btn"
                  onClick={onToggleFreeze}
                  aria-pressed={frozen}
                  aria-label={frozen ? 'Unpin Rapid Tag HUD' : 'Freeze / Pin Rapid Tag HUD (Tab or F)'}
                  title={
                    frozen
                      ? 'Pinned — click to unpin (Space stay / Enter next / Esc cancel)'
                      : 'Pin HUD open without holding Alt (Tab or F)'
                  }
                  className="h-6 w-6 rounded-md border flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  style={{
                    backgroundColor: frozen
                      ? 'color-mix(in srgb, var(--st-accent) 16%, var(--st-bg-elevated))'
                      : 'var(--st-bg-elevated)',
                    borderColor: frozen ? 'var(--st-accent)' : 'var(--st-border)',
                    color: frozen ? 'var(--st-accent)' : 'var(--st-text-muted)',
                  }}
                >
                  {frozen ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                </button>
              )}
              {frozen && (
                <button
                  type="button"
                  data-testid="hud-cancel-frozen-btn"
                  onClick={onCancelFrozen}
                  aria-label="Cancel Frozen Quick-Tag HUD without applying"
                  title="Cancel without applying (Esc)"
                  className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--st-text-muted)] hover:text-rose-400 hover:bg-[var(--st-bg-hover)] shrink-0 cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Search Input */}
          <div className="pb-2.5 shrink-0">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 absolute left-2.5 pointer-events-none text-[var(--st-text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="hud-prefix-search-input"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (searchQuery) {
                      onSearchQueryChange('');
                    } else if (frozen) {
                      onCancelFrozen();
                    }
                  } else if (frozen && e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    onCommitFrozenAdvance();
                  }
                }}
                placeholder="Search tags... (/)"
                aria-label="Search tags"
                className="w-full h-8 pl-8 pr-14 text-xs rounded-lg bg-[var(--st-bg-input,#0F1012)] border border-[var(--st-border)] text-[var(--st-text-primary)] placeholder-[var(--st-text-muted)] focus:outline-none focus:border-[var(--st-accent)] transition-colors"
              />
              <div className="absolute right-2 flex items-center gap-1">
                <span className="font-mono text-[9.5px] text-[var(--st-text-muted)] tabular-nums">
                  {filteredCategories.length}/{categories.length}
                </span>
                {searchQuery && (
                  <button
                    type="button"
                    data-testid="hud-clear-search-btn"
                    onClick={() => onSearchQueryChange('')}
                    aria-label="Clear tag search"
                    className="p-0.5 rounded text-[var(--st-text-muted)] hover:text-[var(--st-text-primary)] hover:bg-[var(--st-bg-hover)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Single-Column Vertical Tag List (Zero Toggle Switches — Full Tactile Row Cards) */}
          <div
            ref={scrollContainerRef}
            data-testid="hud-tags-scroll-area"
            className="flex-1 min-h-[100px] overflow-y-auto pr-0.5 py-0.5"
          >
            {filteredCategories.length === 0 ? (
              <div className="py-8 text-center space-y-2.5">
                <p className="text-xs text-[var(--st-text-muted)]">
                  {categories.length === 0
                    ? 'No tags in this project yet.'
                    : `No tags starting with "${searchQuery}"`}
                </p>
                <button
                  type="button"
                  onClick={onOpenQuickCreateTag}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--st-accent) 14%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--st-accent) 45%, transparent)',
                    color: 'var(--st-accent)',
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Tag{searchQuery.trim() ? ` "${searchQuery.trim()}"` : ''}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-1" data-testid="hud-single-column-list">
                {filteredCategories.map((cat, idx) => {
                  const quickKey = isSearching
                    ? getCategoryQuickKey(idx, 0)
                    : getCategoryQuickKey(idx, activeBank);

                  const allHave = targetPhotos.every((p) =>
                    getEffectiveCategoryIds(p).includes(cat.id)
                  );
                  const someHave =
                    !allHave &&
                    targetPhotos.some((p) => getEffectiveCategoryIds(p).includes(cat.id));

                  const canReorder = !isSearching && Boolean(onReorderCategories);
                  const isDraggingAny = reorderDragState !== null;
                  const isBeingDragged = reorderDragState?.fromIndex === idx;

                  // Smooth live GPU translateY shifting for sibling rows during reorder drag
                  let dragTransform = '';
                  if (reorderDragState) {
                    const { fromIndex, overIndex, deltaY, rowPitch } = reorderDragState;
                    if (isBeingDragged) {
                      dragTransform = `translate3d(0, ${Math.round(deltaY)}px, 0) scale(1.02)`;
                    } else if (fromIndex < overIndex && idx > fromIndex && idx <= overIndex) {
                      dragTransform = `translate3d(0, ${-rowPitch}px, 0)`;
                    } else if (fromIndex > overIndex && idx >= overIndex && idx < fromIndex) {
                      dragTransform = `translate3d(0, ${rowPitch}px, 0)`;
                    }
                  }

                  const rowStyle: React.CSSProperties = allHave
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--st-accent) 13%, var(--st-bg-elevated))',
                        borderColor: 'var(--st-accent)',
                        color: 'var(--st-text-primary)',
                        transform: dragTransform || undefined,
                        transition: isBeingDragged
                          ? 'none'
                          : isDraggingAny
                            ? 'transform 170ms cubic-bezier(0.22, 1, 0.36, 1)'
                            : undefined,
                        zIndex: isBeingDragged ? 20 : undefined,
                        boxShadow: isBeingDragged ? '0 10px 24px rgba(0,0,0,0.45)' : undefined,
                      }
                    : someHave
                      ? {
                          backgroundColor: 'color-mix(in srgb, var(--st-accent) 6%, var(--st-bg-elevated))',
                          borderColor: 'color-mix(in srgb, var(--st-accent) 55%, transparent)',
                          color: 'var(--st-text-primary)',
                          transform: dragTransform || undefined,
                          transition: isBeingDragged
                            ? 'none'
                            : isDraggingAny
                              ? 'transform 170ms cubic-bezier(0.22, 1, 0.36, 1)'
                              : undefined,
                          zIndex: isBeingDragged ? 20 : undefined,
                          boxShadow: isBeingDragged ? '0 10px 24px rgba(0,0,0,0.45)' : undefined,
                        }
                      : {
                          backgroundColor: isBeingDragged
                            ? 'var(--st-bg-elevated)'
                            : 'color-mix(in srgb, var(--st-bg-elevated) 62%, transparent)',
                          borderColor: isBeingDragged ? 'var(--st-accent)' : 'var(--st-border)',
                          color: isBeingDragged ? 'var(--st-text-primary)' : 'var(--st-text-secondary)',
                          transform: dragTransform || undefined,
                          transition: isBeingDragged
                            ? 'none'
                            : isDraggingAny
                              ? 'transform 170ms cubic-bezier(0.22, 1, 0.36, 1)'
                              : undefined,
                          zIndex: isBeingDragged ? 20 : undefined,
                          boxShadow: isBeingDragged ? '0 10px 24px rgba(0,0,0,0.45)' : undefined,
                        };

                  return (
                    <div
                      key={cat.id}
                      className={`relative ${isBeingDragged ? 'z-20' : ''}`}
                    >
                      <button
                        type="button"
                        data-hud-tag-row="true"
                        data-hud-tag-index={idx}
                        data-hud-tag-cat-id={cat.id}
                        aria-pressed={allHave}
                        data-active={allHave ? 'true' : someHave ? 'mixed' : 'false'}
                        data-testid={`hud-tag-btn-${cat.id}`}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          const targetEl = e.target as HTMLElement | null;
                          const hitHandle = Boolean(targetEl?.closest('[data-hud-reorder-handle="true"]'));
                          // Reorder ONLY when grabbing the left number badge handle — never on e.altKey
                          // because holding Alt IS how Rapid Tag is opened!
                          if (canReorder && hitHandle) {
                            e.preventDefault();
                            e.stopPropagation();
                            const rowRect = e.currentTarget.getBoundingClientRect();
                            const rowPitch = Math.max(32, Math.round(rowRect.height + 4));
                            reorderDragRef.current = {
                              fromIndex: idx,
                              overIndex: idx,
                              startY: e.clientY,
                              rowPitch,
                              didMove: false,
                            };
                            setReorderDragState({
                              fromIndex: idx,
                              overIndex: idx,
                              deltaY: 0,
                              rowPitch,
                            });
                            return;
                          }
                          suppressNextClickRef.current = false;
                          paintStateRef.current = {
                            startCatId: cat.id,
                            targetAdd: !allHave,
                            active: false,
                            paintedIds: new Set(),
                          };
                        }}
                        onClick={() => {
                          if (suppressNextClickRef.current) {
                            suppressNextClickRef.current = false;
                            return;
                          }
                          onToggleCategory(cat.id);
                        }}
                        style={rowStyle}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left cursor-pointer hover:border-[var(--st-border-strong)] select-none will-change-transform motion-reduce:transition-none"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            data-hud-reorder-handle="true"
                            title={
                              canReorder
                                ? 'Drag number badge to reorder'
                                : undefined
                            }
                            className={`w-5 h-5 rounded bg-[var(--st-bg-input,#0F1012)] border font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums transition-colors ${
                              canReorder
                                ? 'cursor-grab active:cursor-grabbing hover:border-[var(--st-accent)] hover:text-[var(--st-accent)]'
                                : ''
                            }`}
                            style={{
                              borderColor: allHave ? 'var(--st-accent)' : 'var(--st-border)',
                              color: allHave
                                ? 'var(--st-accent)'
                                : quickKey !== null
                                  ? 'var(--st-text-primary)'
                                  : 'var(--st-text-muted)',
                            }}
                          >
                            {quickKey !== null ? quickKey : idx + 1}
                          </span>
                          <TagAvatar category={cat} size="sm" shape="circle" />
                          <span className="text-xs font-medium leading-snug break-words min-w-0 flex-1">
                            {cat.name}
                          </span>
                        </div>

                        {allHave ? (
                          <span
                            aria-hidden="true"
                            className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--st-accent)',
                              color: 'var(--st-accent-contrast, #0F1012)',
                            }}
                          >
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        ) : someHave ? (
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0 mr-1"
                            style={{ backgroundColor: 'var(--st-accent)' }}
                          />
                        ) : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Compact Footer: Full-width Primary Apply & Next + Secondary Action Row */}
          <div className="pt-2.5 mt-2.5 border-t border-[var(--st-border)] flex flex-col gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={frozen ? 'hud-frozen-apply-next-btn' : 'hud-apply-next-btn'}
              onClick={handlePrimaryApplyNext}
              className="w-full h-8 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer"
              style={{
                backgroundColor: 'var(--st-accent)',
                color: 'var(--st-accent-contrast, #0F1012)',
              }}
            >
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Apply &amp; Next (Enter)</span>
            </button>

            <div className="flex items-center gap-1.5">
              {frozen && (
                <button
                  type="button"
                  data-testid="hud-frozen-apply-stay-btn"
                  onClick={onCommitFrozenStay}
                  className="flex-1 h-7 px-2 rounded-md bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] border border-[var(--st-border)] text-[var(--st-text-primary)] font-medium text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Apply &amp; Stay
                </button>
              )}

              {onAddToRawQueue && (
                <button
                  type="button"
                  data-testid="hud-add-raw-queue-btn"
                  onClick={onAddToRawQueue}
                  title="Add selected photo(s) to Batch RAW → JPEG Converter queue"
                  className="flex-1 h-7 px-2 rounded-md bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] border border-[var(--st-border)] text-[var(--st-text-secondary)] hover:text-[var(--st-text-primary)] font-medium text-[11px] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Zap className="w-3 h-3 text-sky-400 shrink-0" />
                  <span>
                    RAW Queue{targetPhotos.length > 1 ? ` (${targetPhotos.length})` : ''}
                  </span>
                </button>
              )}

              <button
                type="button"
                data-testid="hud-new-tag-btn"
                onClick={onOpenQuickCreateTag}
                title="Create new tag & assign immediately (Ctrl+N or Alt+Ctrl)"
                className="flex-1 h-7 px-2 rounded-md bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] border border-[var(--st-border)] text-[var(--st-text-secondary)] hover:text-[var(--st-text-primary)] font-medium text-[11px] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>New Tag (Ctrl+N)</span>
              </button>
            </div>

            {!frozen && autoAdvance && targetPhotos.length === 1 && modifiedDuringHold && (
              <div className="text-[10px] text-center text-[var(--st-text-muted)] font-mono">
                Release Alt to advance
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const HoldToTagHud = React.memo(
  HoldToTagHudImpl,
  (prev, next) => !prev.visible && !next.visible
);
HoldToTagHud.displayName = 'HoldToTagHud';
