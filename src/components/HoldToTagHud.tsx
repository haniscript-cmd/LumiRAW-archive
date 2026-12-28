import React, { useEffect, useMemo, useRef } from 'react';
import {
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
import { TagAvatar } from './TagAvatar';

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
  onToggleCategory: (categoryId: string) => void;
  onToggleFreeze?: () => void;
  onCommitFrozenStay: () => void;
  onCommitFrozenAdvance: () => void;
  onApplyAndNext?: () => void;
  onCancelFrozen: () => void;
  onOpenQuickCreateTag: () => void;
  onAddToRawQueue?: () => void;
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
  onToggleCategory,
  onToggleFreeze,
  onCommitFrozenStay,
  onCommitFrozenAdvance,
  onApplyAndNext,
  onCancelFrozen,
  onOpenQuickCreateTag,
  onAddToRawQueue,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const filteredCategories = useMemo(
    () => (visible ? filterCategoriesByPrefix(categories, searchQuery) : []),
    [visible, categories, searchQuery]
  );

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

  return (
    <div
      role="dialog"
      aria-label="Rapid Tag Quick Categorization HUD"
      data-testid="hold-to-tag-hud"
      data-frozen={frozen ? 'true' : 'false'}
      onMouseDown={(e) => {
        if (frozen && e.target === e.currentTarget) {
          e.preventDefault();
          e.stopPropagation();
          onCancelFrozen();
        }
      }}
      className={`fixed inset-0 z-[160] flex items-center justify-center ${
        frozen ? 'pointer-events-auto bg-black/50' : 'pointer-events-none'
      }`}
    >
      <div
        data-testid="hold-to-tag-hud-card"
        onMouseDown={(e) => e.stopPropagation()}
        className={`pointer-events-auto w-full max-w-[680px] mx-4 rounded-xl bg-[#141518] shadow-2xl p-4 select-none flex flex-col max-h-[82vh] border ${
          frozen
            ? 'border-sky-400/60 ring-1 ring-sky-400/20'
            : 'border-neutral-800'
        }`}
      >
        {/* Header: "Rapid Tag" + count pill */}
        <div className="flex items-center justify-between pb-3 shrink-0 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 border ${
                frozen
                  ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                  : 'bg-[#1B1D21] border-neutral-700/80 text-neutral-200'
              }`}
            >
              {frozen ? (
                <Snowflake className="w-3.5 h-3.5" />
              ) : (
                <Tag className="w-3.5 h-3.5" />
              )}
            </span>
            <h3 className="text-sm font-semibold text-white tracking-tight truncate">
              Rapid Tag
            </h3>
            {frozen && (
              <span
                data-testid="hud-frozen-indicator"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-[10px] font-mono font-semibold text-sky-300 uppercase tracking-wider shrink-0"
              >
                <Lock className="w-2.5 h-2.5" />
                Frozen
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleFreeze && (
              <button
                type="button"
                data-testid="hud-freeze-toggle-btn"
                onClick={onToggleFreeze}
                aria-pressed={frozen}
                aria-label={frozen ? 'Unpin Rapid Tag HUD' : 'Freeze / Pin Rapid Tag HUD (Tab or F)'}
                title={
                  frozen
                    ? 'Frozen — click to unpin & apply (Space stay / Enter next / Esc cancel)'
                    : 'Freeze / Pin HUD open without holding Alt (Tab or F)'
                }
                className={`h-6 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                  frozen
                    ? 'bg-sky-500/15 border-sky-400/45 text-sky-300 hover:bg-sky-500/25'
                    : 'bg-[#1B1D21] border-neutral-700/80 text-neutral-300 hover:text-white hover:bg-neutral-800'
                }`}
              >
                {frozen ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                <span>{frozen ? 'Pinned' : 'Pin'}</span>
              </button>
            )}
            <span
              data-testid="hud-photo-count-pill"
              className={`px-2 py-0.5 rounded-md border font-mono text-[11px] font-medium truncate max-w-[180px] ${
                frozen
                  ? 'bg-sky-500/10 border-sky-400/30 text-sky-300'
                  : 'bg-[#1B1D21] border-neutral-800 text-neutral-300'
              }`}
            >
              {photoCountLabel}
            </span>
            {frozen && (
              <button
                type="button"
                data-testid="hud-cancel-frozen-btn"
                onClick={onCancelFrozen}
                aria-label="Cancel Frozen Quick-Tag HUD without applying"
                title="Cancel without applying (Esc)"
                className="p-1 rounded-md text-neutral-400 hover:text-rose-300 hover:bg-neutral-800 shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Search Input: "Search tags... (/)" */}
        <div className="pb-3 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 absolute left-3 pointer-events-none text-neutral-500" />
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
              className={`w-full h-9 pl-9 pr-16 text-xs rounded-lg bg-[#0F1012] border text-white placeholder-neutral-500 focus:outline-none transition-colors ${
                frozen
                  ? 'border-neutral-800 focus:border-sky-400/70'
                  : 'border-neutral-800 focus:border-amber-500/70'
              }`}
            />
            <div className="absolute right-2.5 flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-neutral-500 tabular-nums">
                {filteredCategories.length}/{categories.length}
              </span>
              {searchQuery && (
                <button
                  type="button"
                  data-testid="hud-clear-search-btn"
                  onClick={() => onSearchQueryChange('')}
                  aria-label="Clear tag search"
                  className="p-0.5 rounded text-neutral-400 hover:text-white hover:bg-neutral-800 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2-Column Tag List with Keycap + Avatar + Minimal Pill Toggle Switch */}
        <div
          ref={scrollContainerRef}
          data-testid="hud-tags-scroll-area"
          className="flex-1 min-h-[120px] max-h-[340px] overflow-y-auto pr-0.5 py-0.5"
        >
          {filteredCategories.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <p className="text-xs text-neutral-400">
                {categories.length === 0
                  ? 'No tags in this project yet.'
                  : `No tags starting with "${searchQuery}"`}
              </p>
              <button
                type="button"
                onClick={onOpenQuickCreateTag}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Tag{searchQuery.trim() ? ` "${searchQuery.trim()}"` : ''}</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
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

                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="switch"
                    aria-checked={allHave ? true : someHave ? 'mixed' : false}
                    data-testid={`hud-tag-btn-${cat.id}`}
                    onClick={() => onToggleCategory(cat.id)}
                    className={`flex items-center justify-between px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      allHave
                        ? frozen
                          ? 'bg-sky-500/10 border-sky-400/50 text-white'
                          : 'bg-white/10 border-white/40 text-white'
                        : someHave
                        ? frozen
                          ? 'bg-[#1B1D21] border-sky-500/35 text-neutral-100'
                          : 'bg-[#1B1D21] border-white/25 text-neutral-100'
                        : 'bg-[#1B1D21]/60 border-neutral-800/80 text-neutral-300 hover:bg-[#1B1D21] hover:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-5 h-5 rounded bg-[#0F1012] border border-neutral-700/80 font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                          quickKey !== null
                            ? allHave
                              ? frozen
                                ? 'text-sky-300 border-sky-400/40'
                                : 'text-white border-white/40'
                              : 'text-neutral-300'
                            : 'text-neutral-500'
                        }`}
                      >
                        {quickKey !== null ? quickKey : idx + 1}
                      </span>
                      <TagAvatar category={cat} size="sm" shape="circle" />
                      <span className="text-xs font-medium truncate">{cat.name}</span>
                    </div>

                    {/* Minimal Pill Toggle Switch (OFF / MIX / ON) */}
                    <span
                      aria-hidden="true"
                      className={`relative inline-block w-8 h-4 rounded-full shrink-0 ml-2 transition-colors border ${
                        allHave
                          ? frozen
                            ? 'bg-sky-400 border-sky-400'
                            : 'bg-white border-white'
                          : someHave
                          ? frozen
                            ? 'bg-sky-500/35 border-sky-400/50'
                            : 'bg-white/30 border-white/50'
                          : 'bg-[#0F1012] border-neutral-700/90'
                      }`}
                    >
                      <span
                        className={`block absolute left-0 top-[2px] w-2.5 h-2.5 rounded-full transition-transform duration-150 ${
                          allHave
                            ? frozen
                              ? 'translate-x-[17px] bg-white shadow-xs'
                              : 'translate-x-[17px] bg-neutral-950 shadow-xs'
                            : someHave
                            ? 'translate-x-[9px] bg-white'
                            : 'translate-x-[2px] bg-neutral-400'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions matching Stage 2 Image 5 */}
        <div className="pt-3 mt-3 border-t border-neutral-800/80 flex items-center justify-between gap-2 text-xs shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={frozen ? 'hud-frozen-apply-next-btn' : 'hud-apply-next-btn'}
              onClick={handlePrimaryApplyNext}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-[11px] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Apply &amp; Next (Enter)</span>
            </button>

            {frozen && (
              <button
                type="button"
                data-testid="hud-frozen-apply-stay-btn"
                onClick={onCommitFrozenStay}
                className="px-2.5 py-1.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-neutral-200 font-medium text-[11px] transition-colors cursor-pointer whitespace-nowrap"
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
                className="px-2.5 py-1.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-200 hover:text-white font-medium text-[11px] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Zap className="w-3 h-3 text-sky-400" />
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
              className="px-2.5 py-1.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-300 hover:text-amber-300 font-medium text-[11px] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>New Tag (Ctrl+N)</span>
            </button>
          </div>

          <span className="text-[11px] text-neutral-500 font-mono tabular-nums whitespace-nowrap shrink-0">
            {frozen
              ? `${targetPhotos.length} selected · Esc cancel`
              : autoAdvance && targetPhotos.length === 1 && modifiedDuringHold
              ? 'Release Alt to advance'
              : `${targetPhotos.length} ${targetPhotos.length === 1 ? 'photo' : 'photos'} selected`}
          </span>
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
