import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  Ban,
  Camera,
  Check,
  CheckSquare,
  Clock,
  Columns2,
  Columns3,
  Cpu,
  Folder,
  FolderCog,
  FolderPlus,
  Grid,
  LayoutGrid,
  List,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Square,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  Category,
  GridDisplayMode,
  GridSortBy,
  GridSortDir,
  PhotoAsset,
  ProjectSource,
} from '../types/studio';
import {
  clearActiveDraggedPhotoIds,
  clearInternalDragActive,
  computeMarqueeRect,
  encodeDraggedPhotoIds,
  findIntersectingPhotoIds,
  isMarqueeThresholdMet,
  markInternalDragActive,
  MarqueeRect,
  mergeMarqueeSelection,
  PHOTO_DRAG_MIME,
  setActiveDraggedPhotoIds,
} from '../utils/gridSelectionAndDrag';
import {
  buildJustifiedLayout,
  clampGridColumns,
  findIntersectingRectItems,
  getJustifiedTargetRowHeight,
  getListRowHeight,
  MAX_GRID_COLUMNS,
  MIN_GRID_COLUMNS,
} from '../utils/workspaceEnhancements';
import { useHorizontalWheelScroll } from '../utils/useHorizontalWheelScroll';
import { populateExternalDragData } from '../utils/externalExport';
import {
  isElectronEnvironment,
  logDiskPathFailure,
  resolvePhotoDiskPath,
  tryStartElectronNativeDrag,
} from '../utils/nativeBridge';
import { logInfo } from '../utils/debugLogger';
import { EXIF_SUB_SORT_KEYS, getGridSortLabel } from '../utils/exifAndRating';
import { TagAvatar } from './TagAvatar';

export interface ActiveFilterChip {
  id: string;
  label: string;
  tone?: 'amber' | 'rose' | 'sky';
  onRemove: () => void;
}

interface VirtualPhotoGridProps {
  photos: PhotoAsset[];
  categories: Category[];
  projectSources?: ProjectSource[];
  selectedIds: Set<string>;
  focusedId: string | null;
  gridCols: number;
  displayMode: GridDisplayMode;
  sortBy: GridSortBy;
  sortDir: GridSortDir;
  compactMode?: boolean;
  onColumnsChange?: (cols: number) => void;
  onChangeGridCols?: (cols: number) => void;
  onChangeDisplayMode?: (mode: GridDisplayMode) => void;
  onChangeSort?: (sortBy: GridSortBy, sortDir: GridSortDir) => void;
  onSelectPhoto: (
    photoId: string,
    modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
  ) => void;
  onSetSelection?: (nextIds: Set<string>, focusId?: string | null) => void;
  onDoubleClickPhoto: (photoId: string) => void;
  onToggleReject: (photoId: string) => void;
  onDeletePhoto: (photoId: string) => void;
  onRotatePhoto?: (photoId: string, deltaDegrees: 90 | -90) => void;
  onSetRating?: (photoId: string, rating: number) => void;
  activeFilterChips?: ActiveFilterChip[];
  onClearAllFilters?: () => void;
  onPhotoContextMenu?: (e: React.MouseEvent, photo: PhotoAsset) => void;
  onGridEmptyContextMenu?: (e: React.MouseEvent) => void;
  onSendSelectionToRaw?: () => void;
  onOpenSelectionInContactSheet?: () => void;
  onOpenSelectionInOrganizer?: () => void;
  onRejectSelection?: () => void;
  onRotateSelection?: () => void;
  onDeleteSelection?: () => void;
  showHoverMetadataInJustified?: boolean;
  onPhotoDimensionsLoaded?: (photoId: string, width: number, height: number) => void;
  onVisiblePhotoIdsChange?: (ids: string[]) => void;
  onHoverPhotoChange?: (photoId: string | null) => void;
  onAddSourceFolder?: () => void;
  fallbackPhotos?: PhotoAsset[];
  fallbackLabel?: string;
  primaryEmptyNotice?: string;
  restoreScrollTopRef?: React.MutableRefObject<number | null>;
  restoreScrollRequest?: { seq: number; top: number } | null;
  onScrollTopChange?: (top: number) => void;
  onNavigateToFolder?: (sourceId: string | null, folderName: string) => void;
}

interface CommonCardProps {
  photo: PhotoAsset;
  index: number;
  isSelected: boolean;
  isFocused: boolean;
  categoryMap: Map<string, Category>;
  onSelectPhoto: VirtualPhotoGridProps['onSelectPhoto'];
  onDoubleClickPhoto: VirtualPhotoGridProps['onDoubleClickPhoto'];
  onToggleReject: VirtualPhotoGridProps['onToggleReject'];
  onDeletePhoto: VirtualPhotoGridProps['onDeletePhoto'];
  onRotatePhoto?: VirtualPhotoGridProps['onRotatePhoto'];
  onSetRating?: VirtualPhotoGridProps['onSetRating'];
  onPhotoContextMenu?: VirtualPhotoGridProps['onPhotoContextMenu'];
  onPhotoDragStart: (e: React.DragEvent, photoId: string) => void;
  onPhotoDragEnd: () => void;
  onHoverPhotoChange?: (photoId: string | null) => void;
  onPhotoDimensionsLoaded?: (photoId: string, width: number, height: number) => void;
}

function getFormatBadgeLabel(photo: PhotoAsset): string {
  return (photo.format === 'RAW' || photo.format === 'NEF') && photo.rawExtension
    ? photo.rawExtension
    : photo.format;
}

function formatPhotoDate(ts: number | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatBytesCompact(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

// ---------- MODE 1: STANDARD CARD GRID ----------
const PhotoGridCard: React.FC<
  CommonCardProps & {
    top: number;
    left: number;
    cellWidth: number;
    imageHeight: number;
    metaHeight: number;
    compactDensity: boolean;
  }
> = React.memo(
  ({
    photo,
    index,
    top,
    left,
    cellWidth,
    imageHeight,
    metaHeight,
    compactDensity,
    isSelected,
    isFocused,
    categoryMap,
    onSelectPhoto,
    onDoubleClickPhoto,
    onToggleReject,
    onDeletePhoto,
    onRotatePhoto,
    onSetRating,
    onPhotoContextMenu,
    onPhotoDragStart,
    onPhotoDragEnd,
    onHoverPhotoChange,
    onPhotoDimensionsLoaded,
  }) => {
    const rot = ((photo.rotation || 0) % 360 + 360) % 360;
    const rating = Math.max(0, Math.min(5, Math.round(photo.rating || 0)));
    const isRot90 = rot === 90 || rot === 270;
    const formatBadgeLabel = getFormatBadgeLabel(photo);
    const assignedCategories = photo.categoryIds
      .map((id) => categoryMap.get(id))
      .filter((c): c is Category => Boolean(c));

    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        data-photo-card="true"
        data-photo-id={photo.id}
        onDragStart={(e) => onPhotoDragStart(e, photo.id)}
        onDragEnd={onPhotoDragEnd}
        onMouseEnter={() => onHoverPhotoChange?.(photo.id)}
        onMouseLeave={() => onHoverPhotoChange?.(null)}
        aria-label={`Photo ${photo.displayFilename}, format ${formatBadgeLabel}${
          assignedCategories.length > 0
            ? `, tagged ${assignedCategories.map((c) => c.name).join(', ')}`
            : ', untagged'
        }`}
        onClick={(e) =>
          onSelectPhoto(photo.id, {
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          })
        }
        onContextMenu={(e) => {
          if (onPhotoContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onPhotoContextMenu(e, photo);
          }
        }}
        onDoubleClick={() => onDoubleClickPhoto(photo.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onDoubleClickPhoto(photo.id);
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          transform: `translate3d(${left}px, ${top}px, 0)`,
          width: `${cellWidth}px`,
          height: `${imageHeight + metaHeight}px`,
          contain: 'layout style paint',
        }}
        className={`group rounded-lg overflow-hidden flex flex-col cursor-pointer border transition-colors ${
          isFocused
            ? 'bg-[#141518] border-white/80 ring-1 ring-white/35'
            : isSelected
            ? 'bg-[#141518] border-white/55'
            : 'bg-[#141518] border-neutral-800/80 hover:border-neutral-600'
        } ${photo.rejected ? 'opacity-50' : ''}`}
      >
        <div
          style={{ height: `${imageHeight}px` }}
          className="w-full bg-[#0F1012] relative overflow-hidden flex items-center justify-center p-0.5"
        >
          {photo.thumbnailUrl ? (
            <img
              src={photo.thumbnailUrl}
              alt={photo.displayFilename}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onLoad={(e) => {
                if (!onPhotoDimensionsLoaded) return;
                const nw = e.currentTarget.naturalWidth;
                const nh = e.currentTarget.naturalHeight;
                if (nw > 0 && nh > 0) onPhotoDimensionsLoaded(photo.id, nw, nh);
              }}
              style={
                isRot90
                  ? {
                      imageOrientation: 'from-image',
                      maxWidth: `${Math.max(24, imageHeight - 8)}px`,
                      maxHeight: `${Math.max(24, cellWidth - 8)}px`,
                      transform: `rotate(${rot}deg)`,
                    }
                  : rot !== 0
                  ? {
                      imageOrientation: 'from-image',
                      transform: `rotate(${rot}deg)`,
                    }
                  : { imageOrientation: 'from-image' }
              }
              className={
                isRot90
                  ? 'w-auto h-auto object-contain pointer-events-none shrink-0'
                  : 'max-w-full max-h-full w-auto h-auto object-contain pointer-events-none'
              }
              draggable={false}
            />
          ) : (
            <div className="text-[10px] font-mono text-neutral-500">RAW...</div>
          )}

          {!compactDensity && (
            <div className="absolute inset-x-0 top-0 h-9 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-2 py-1.5 flex items-center justify-between gap-1 pointer-events-none">
              <div className="flex items-center gap-1 min-w-0">
                {rating > 0 ? (
                  <span
                    data-testid={`grid-card-rating-badge-${photo.id}`}
                    title={`${rating} star${rating > 1 ? 's' : ''}`}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#0F1012]/92 border border-white/15 text-white font-mono text-[10px] font-semibold leading-none tabular-nums shrink-0"
                  >
                    <Star className="w-2.5 h-2.5 text-white fill-white" />
                    <span>{rating}</span>
                  </span>
                ) : (
                  <span className="font-mono text-[10px] font-medium text-neutral-200/80 tabular-nums truncate opacity-0 group-hover:opacity-100 transition-opacity">
                    #{index + 1}
                    {rot !== 0 ? ` · ${rot}°` : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 pointer-events-auto">
                {onRotatePhoto && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRotatePhoto(photo.id, -90);
                      }}
                      title="Rotate Left 90° (Q)"
                      className="p-1 rounded-full bg-black/55 hover:bg-black/80 text-neutral-200 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRotatePhoto(photo.id, 90);
                      }}
                      title="Rotate Right 90° (E)"
                      className="p-1 rounded-full bg-black/55 hover:bg-black/80 text-neutral-200 hover:text-white cursor-pointer"
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleReject(photo.id);
                  }}
                  title={`Reject ${photo.displayFilename}`}
                  className="p-1 rounded-full bg-black/55 hover:bg-black/80 text-neutral-200 hover:text-rose-400 cursor-pointer"
                >
                  <Ban className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeletePhoto(photo.id);
                  }}
                  title={`Delete ${photo.displayFilename} from catalog`}
                  className="p-1 rounded-full bg-black/55 hover:bg-black/80 text-neutral-200 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDoubleClickPhoto(photo.id);
                  }}
                  title={`Open ${photo.displayFilename} in Single Loupe View`}
                  className="p-1 rounded-full bg-black/55 hover:bg-black/80 text-neutral-200 hover:text-white cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* Hover-only clickable 1–5 star bar in subtle translucent bottom row above filename */}
          {!compactDensity && onSetRating && (
            <div
              data-testid={`grid-card-rating-${photo.id}`}
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-5 flex justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
            >
              <div className="pointer-events-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#0F1012]/92 border border-white/15">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSetRating(photo.id, star);
                    }}
                    title={`Rate ${star} star${star > 1 ? 's' : ''} (Shift+${star})`}
                    className="p-0.5 cursor-pointer"
                  >
                    <Star
                      className={`w-2.5 h-2.5 ${
                        star <= rating
                          ? 'text-white fill-white'
                          : 'text-white/45 hover:text-white'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!compactDensity && (
            <div className="absolute inset-x-0 bottom-0 pt-4 pb-1 px-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex items-center justify-between gap-1.5 pointer-events-none">
              <span className="font-mono text-[10px] font-medium text-neutral-100 truncate drop-shadow">
                {photo.displayFilename}
              </span>
              <span className="font-mono text-[9px] font-semibold tracking-wide text-neutral-200 shrink-0 opacity-90">
                {formatBadgeLabel}
                {rot !== 0 ? ` · ${rot}°` : ''}
              </span>
            </div>
          )}

          {photo.rejected && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 pointer-events-none">
              <span className="px-2 py-0.5 rounded bg-rose-600/90 text-white text-[10px] font-mono font-bold tracking-wider">
                REJECTED
              </span>
            </div>
          )}

          {compactDensity && rating > 0 && (
            <span className="absolute top-1 left-1 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-black/70 border border-white/15 text-white font-mono text-[9px] font-semibold leading-none pointer-events-none">
              <Star className="w-2 h-2 text-white fill-white" />
              {rating}
            </span>
          )}
        </div>

        {metaHeight > 0 && (
          <div className={`px-2 py-1.5 flex-1 flex flex-col justify-between min-w-0 ${compactDensity ? 'gap-0.5' : ''}`}>
            {compactDensity ? (
              <>
                <span className="font-mono font-medium text-neutral-100 truncate text-[10px]">
                  {photo.displayFilename}
                </span>
                <div className="flex items-center gap-1 min-h-2">
                  {assignedCategories.slice(0, 6).map((cat) => (
                    <span
                      key={cat.id}
                      title={cat.name}
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                  ))}
                </div>
              </>
            ) : (
              <>
                <div
                  className="flex items-center justify-between gap-1 min-w-0"
                  title={`#${index + 1} · ${photo.exif.focalLength} · ${photo.exif.aperture} · ISO ${photo.exif.iso}`}
                >
                  <span className="font-mono text-[10px] text-neutral-400 truncate tabular-nums">
                    {photo.exif.focalLength} · {photo.exif.aperture} · ISO {photo.exif.iso}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 overflow-hidden text-[10.5px] font-medium text-neutral-300 whitespace-nowrap">
                  {assignedCategories.length > 0 ? (
                    assignedCategories.slice(0, 2).map((cat, idx) => (
                      <span
                        key={cat.id}
                        className="inline-flex items-center gap-1 min-w-0 shrink"
                      >
                        {idx > 0 && (
                          <span className="text-neutral-600 shrink-0" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <TagAvatar category={cat} size="xs" shape="circle" />
                        <span className="truncate">{cat.name}</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-neutral-500 font-normal">Untagged</span>
                  )}
                  {assignedCategories.length > 2 && (
                    <span className="text-neutral-400 font-mono text-[10px] shrink-0">
                      +{assignedCategories.length - 2}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);
PhotoGridCard.displayName = 'PhotoGridCard';

// ---------- MODE 2: LIGHTROOM-STYLE JUSTIFIED MASONRY ----------
const PhotoJustifiedTile: React.FC<
  CommonCardProps & {
    top: number;
    left: number;
    width: number;
    height: number;
    showHoverMetadata?: boolean;
  }
> = React.memo(
  ({
    photo,
    index,
    top,
    left,
    width,
    height,
    isSelected,
    isFocused,
    categoryMap,
    onSelectPhoto,
    onDoubleClickPhoto,
    onToggleReject,
    onDeletePhoto,
    onRotatePhoto,
    onSetRating,
    onPhotoContextMenu,
    onPhotoDragStart,
    onPhotoDragEnd,
    onHoverPhotoChange,
    onPhotoDimensionsLoaded,
    showHoverMetadata = true,
  }) => {
    const rot = ((photo.rotation || 0) % 360 + 360) % 360;
    const rating = Math.max(0, Math.min(5, Math.round(photo.rating || 0)));
    const formatBadgeLabel = getFormatBadgeLabel(photo);
    const assignedCategories = photo.categoryIds
      .map((id) => categoryMap.get(id))
      .filter((c): c is Category => Boolean(c));
    const isTiny = width < 120 || height < 90;

    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        data-photo-card="true"
        data-photo-mode="justified"
        data-photo-id={photo.id}
        onDragStart={(e) => onPhotoDragStart(e, photo.id)}
        onDragEnd={onPhotoDragEnd}
        onMouseEnter={() => onHoverPhotoChange?.(photo.id)}
        onMouseLeave={() => onHoverPhotoChange?.(null)}
        onClick={(e) =>
          onSelectPhoto(photo.id, {
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          })
        }
        onContextMenu={(e) => {
          if (onPhotoContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onPhotoContextMenu(e, photo);
          }
        }}
        onDoubleClick={() => onDoubleClickPhoto(photo.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onDoubleClickPhoto(photo.id);
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          transform: `translate3d(${left}px, ${top}px, 0)`,
          width: `${width}px`,
          height: `${height}px`,
          contain: 'layout style paint',
        }}
        className={`group overflow-hidden cursor-pointer bg-[#07080B] ${
          isFocused
            ? 'ring-2 ring-white/80 z-10'
            : isSelected
            ? 'ring-2 ring-white/50 z-[5]'
            : 'hover:ring-1 hover:ring-neutral-400/70'
        } ${photo.rejected ? 'opacity-45' : ''}`}
      >
        {photo.thumbnailUrl ? (
          <img
            src={photo.thumbnailUrl}
            alt={photo.displayFilename}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            onLoad={(e) => {
              if (!onPhotoDimensionsLoaded) return;
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              if (nw > 0 && nh > 0) onPhotoDimensionsLoaded(photo.id, nw, nh);
            }}
            style={
              rot === 90 || rot === 270
                ? {
                    imageOrientation: 'from-image',
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: `${height}px`,
                    height: `${width}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: `translate(-50%, -50%) rotate(${rot}deg)`,
                  }
                : rot === 180
                ? {
                    imageOrientation: 'from-image',
                    transform: 'rotate(180deg)',
                  }
                : { imageOrientation: 'from-image' }
            }
            className={
              rot === 90 || rot === 270
                ? 'object-cover pointer-events-none'
                : 'w-full h-full object-cover pointer-events-none'
            }
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-neutral-500">
            RAW
          </div>
        )}

        {/* Minimal resting footer: ONLY filename + tiny colored tag dots */}
        <div className="absolute inset-x-0 bottom-0 pt-5 pb-1 px-1.5 bg-gradient-to-t from-black/92 via-black/60 to-transparent flex items-center justify-between gap-1.5 pointer-events-none">
          <span className="font-mono text-[10px] text-neutral-100 truncate drop-shadow">
            {photo.displayFilename}
          </span>
          {assignedCategories.length > 0 && (
            <div className="flex items-center gap-0.5 shrink-0">
              {assignedCategories.slice(0, 5).map((cat) => (
                <span
                  key={cat.id}
                  className="w-2 h-2 rounded-full ring-1 ring-black/60"
                  style={{ backgroundColor: cat.color }}
                />
              ))}
              {assignedCategories.length > 5 && (
                <span className="text-[9px] font-mono text-neutral-200">+</span>
              )}
            </div>
          )}
        </div>

        {/* Extra metadata & quick actions ONLY on hover */}
        {showHoverMetadata && !isTiny && (
          <div className="absolute inset-x-0 top-0 px-1.5 py-1 bg-gradient-to-b from-black/85 via-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-between gap-1">
            <span className="font-mono text-[9px] text-neutral-200 truncate">
              #{index + 1} · {formatBadgeLabel} · {photo.exif.focalLength}
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              {onRotatePhoto && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRotatePhoto(photo.id, -90);
                    }}
                    title="Rotate Left 90° (Q)"
                    className="p-0.5 rounded hover:bg-neutral-800/90 text-neutral-200 hover:text-amber-300"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRotatePhoto(photo.id, 90);
                    }}
                    title="Rotate Right 90° (E)"
                    className="p-0.5 rounded hover:bg-neutral-800/90 text-neutral-200 hover:text-amber-300"
                  >
                    <RotateCw className="w-3 h-3" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleReject(photo.id);
                }}
                title="Reject (X)"
                className="p-0.5 rounded hover:bg-neutral-800/90 text-neutral-200 hover:text-rose-400"
              >
                <Ban className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeletePhoto(photo.id);
                }}
                title="Delete"
                className="p-0.5 rounded hover:bg-neutral-800/90 text-neutral-200 hover:text-rose-400"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Hover-only clickable 1–5 star strip above filename in Justified mode */}
        {!isTiny && onSetRating && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-5 flex justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
          >
            <div className="pointer-events-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#0F1012]/92 border border-white/15">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetRating(photo.id, star);
                  }}
                  title={`Rate ${star} star${star > 1 ? 's' : ''}`}
                  className="p-0.5 cursor-pointer"
                >
                  <Star
                    className={`w-2.5 h-2.5 ${
                      star <= rating
                        ? 'text-white fill-white'
                        : 'text-white/45 hover:text-white'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {rating > 0 && (
          <span
            title={`${rating} star${rating > 1 ? 's' : ''}`}
            className="absolute top-1 left-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/65 border border-white/15 text-white font-mono text-[9px] font-semibold leading-none pointer-events-none"
          >
            <Star className="w-2 h-2 text-white fill-white" />
            <span>{rating}</span>
          </span>
        )}

        {photo.rejected && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
            <span className="px-1.5 py-0.5 rounded bg-rose-600/90 text-white text-[9px] font-mono font-bold">
              REJECTED
            </span>
          </div>
        )}
      </div>
    );
  }
);
PhotoJustifiedTile.displayName = 'PhotoJustifiedTile';

// ---------- MODE 3: WINDOWS EXPLORER-STYLE LIST ----------
const PhotoListRow: React.FC<
  CommonCardProps & {
    top: number;
    left: number;
    width: number;
    rowHeight: number;
  }
> = React.memo(
  ({
    photo,
    index,
    top,
    left,
    width,
    rowHeight,
    isSelected,
    isFocused,
    categoryMap,
    onSelectPhoto,
    onDoubleClickPhoto,
    onToggleReject,
    onDeletePhoto,
    onRotatePhoto,
    onSetRating,
    onPhotoContextMenu,
    onPhotoDragStart,
    onPhotoDragEnd,
    onHoverPhotoChange,
    onPhotoDimensionsLoaded,
  }) => {
    const rot = ((photo.rotation || 0) % 360 + 360) % 360;
    const rating = Math.max(0, Math.min(5, Math.round(photo.rating || 0)));
    const formatBadgeLabel = getFormatBadgeLabel(photo);
    const assignedCategories = photo.categoryIds
      .map((id) => categoryMap.get(id))
      .filter((c): c is Category => Boolean(c));
    const thumbSize = Math.max(26, rowHeight - 10);
    const isNarrow = width < 560;

    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        data-photo-card="true"
        data-photo-mode="list"
        data-photo-id={photo.id}
        onDragStart={(e) => onPhotoDragStart(e, photo.id)}
        onDragEnd={onPhotoDragEnd}
        onMouseEnter={() => onHoverPhotoChange?.(photo.id)}
        onMouseLeave={() => onHoverPhotoChange?.(null)}
        onClick={(e) =>
          onSelectPhoto(photo.id, {
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          })
        }
        onContextMenu={(e) => {
          if (onPhotoContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onPhotoContextMenu(e, photo);
          }
        }}
        onDoubleClick={() => onDoubleClickPhoto(photo.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onDoubleClickPhoto(photo.id);
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          transform: `translate3d(${left}px, ${top}px, 0)`,
          width: `${width}px`,
          height: `${rowHeight - 2}px`,
          contain: 'layout style paint',
        }}
        className={`group px-2 rounded-md border flex items-center gap-3 cursor-pointer ${
          isFocused
            ? 'bg-white/10 border-white/60'
            : isSelected
            ? 'bg-white/5 border-white/35'
            : 'bg-[#0F1217] border-neutral-800/70 hover:bg-[#151922] hover:border-neutral-700'
        } ${photo.rejected ? 'opacity-50' : ''}`}
      >
        <span className="font-mono text-[10px] text-neutral-500 w-7 text-right tabular-nums shrink-0">
          {index + 1}
        </span>

        <div
          style={{ width: `${thumbSize}px`, height: `${thumbSize}px` }}
          className="rounded overflow-hidden bg-[#07080B] border border-neutral-800 shrink-0 flex items-center justify-center"
        >
          {photo.thumbnailUrl ? (
            <img
              src={photo.thumbnailUrl}
              alt={photo.displayFilename}
              loading="lazy"
              decoding="async"
              onLoad={(e) => {
                if (!onPhotoDimensionsLoaded) return;
                const nw = e.currentTarget.naturalWidth;
                const nh = e.currentTarget.naturalHeight;
                if (nw > 0 && nh > 0) onPhotoDimensionsLoaded(photo.id, nw, nh);
              }}
              style={{
                imageOrientation: 'from-image',
                ...(rot !== 0 ? { transform: `rotate(${rot}deg)` } : {}),
              }}
              className="w-full h-full object-cover pointer-events-none"
              draggable={false}
            />
          ) : (
            <span className="text-[8px] font-mono text-neutral-500">RAW</span>
          )}
        </div>

        <div className="min-w-0 flex-1 flex flex-col justify-center">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs font-semibold text-neutral-100 truncate">
              {photo.displayFilename}
            </span>
            <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400 shrink-0">
              {formatBadgeLabel}
            </span>
            {photo.rejected && (
              <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-rose-600/80 text-white shrink-0">
                REJECTED
              </span>
            )}
          </div>
          {rowHeight >= 52 && (
            <div className="flex items-center gap-1.5 overflow-hidden mt-0.5">
              {assignedCategories.length > 0 ? (
                assignedCategories.slice(0, 4).map((cat) => (
                  <span key={cat.id} className="inline-flex items-center gap-1 text-[10px] text-neutral-300 truncate max-w-[110px]">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="truncate">{cat.name}</span>
                  </span>
                ))
              ) : (
                <span className="text-[10px] text-neutral-500">Untagged</span>
              )}
            </div>
          )}
        </div>

        {!isNarrow && (
          <>
            {onSetRating && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex items-center gap-0.5 shrink-0"
              >
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSetRating(photo.id, star);
                    }}
                    title={`Rate ${star} star${star > 1 ? 's' : ''}`}
                    className="p-0.25 cursor-pointer"
                  >
                    <Star
                      className={`w-3 h-3 ${
                        star <= rating
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-neutral-700 hover:text-amber-300'
                      }`}
                    />
                  </button>
                ))}
              </div>
            )}
            <span className="font-mono text-[10px] text-neutral-400 w-24 truncate shrink-0">
              {photo.exif.dimensions || '—'}
            </span>
            <span className="font-mono text-[10px] text-neutral-400 w-20 text-right tabular-nums shrink-0">
              {formatBytesCompact(photo.fileSize)}
            </span>
            <span className="font-mono text-[10px] text-neutral-400 w-24 text-right tabular-nums shrink-0">
              {formatPhotoDate(photo.lastModified)}
            </span>
          </>
        )}

        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          {onRotatePhoto && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRotatePhoto(photo.id, 90);
              }}
              title="Rotate +90° (E)"
              className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-amber-300"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleReject(photo.id);
            }}
            title="Reject (X)"
            className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-rose-400"
          >
            <Ban className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeletePhoto(photo.id);
            }}
            title="Delete"
            className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-rose-400"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }
);
PhotoListRow.displayName = 'PhotoListRow';

// ---------- MAIN VIRTUAL PHOTO GRID ----------
export const VirtualPhotoGrid: React.FC<VirtualPhotoGridProps> = React.memo(
  ({
    photos,
    categories,
    projectSources,
    selectedIds,
    focusedId,
    gridCols,
    displayMode,
    sortBy,
    sortDir,
    compactMode = false,
    onColumnsChange,
    onChangeGridCols,
    onChangeDisplayMode,
    onChangeSort,
    onSelectPhoto,
    onSetSelection,
    onDoubleClickPhoto,
    onToggleReject,
    onDeletePhoto,
    onRotatePhoto,
    onSetRating,
    activeFilterChips = [],
    onClearAllFilters,
    onPhotoContextMenu,
    onGridEmptyContextMenu,
    onSendSelectionToRaw,
    onOpenSelectionInContactSheet,
    onOpenSelectionInOrganizer,
    onRejectSelection,
    onRotateSelection,
    onDeleteSelection,
    showHoverMetadataInJustified = true,
    onPhotoDimensionsLoaded,
    onVisiblePhotoIdsChange,
    onHoverPhotoChange,
    onAddSourceFolder,
    fallbackPhotos,
    fallbackLabel,
    primaryEmptyNotice,
    restoreScrollTopRef,
    restoreScrollRequest,
    onScrollTopChange,
    onNavigateToFolder,
  }) => {
    const lastHandledRestoreSeqRef = useRef<number>(-1);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
    const setContainerNode = useCallback((node: HTMLDivElement | null) => {
      containerRef.current = node;
      setContainerEl((prev) => (prev === node ? prev : node));
    }, []);
    const toolbarWheelRef = useHorizontalWheelScroll<HTMLDivElement>();
    const filterChipsWheelRef = useHorizontalWheelScroll<HTMLDivElement>();
    const cameraSortMenuRef = useRef<HTMLDivElement>(null);
    const [cameraSortMenu, setCameraSortMenu] = useState<{ x: number; y: number } | null>(null);
    const [cameraMenuPos, setCameraMenuPos] = useState<{ left: number; top: number }>({
      left: 0,
      top: 0,
    });

    useLayoutEffect(() => {
      if (!cameraSortMenu) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = cameraSortMenuRef.current?.getBoundingClientRect();
      const mw = rect?.width || 248;
      const mh = rect?.height || 260;
      let left = cameraSortMenu.x;
      let top = cameraSortMenu.y;
      if (left + mw > vw - 8) left = Math.max(8, vw - mw - 8);
      if (top + mh > vh - 8) top = Math.max(8, vh - mh - 8);
      setCameraMenuPos({ left, top });
    }, [cameraSortMenu]);

    useEffect(() => {
      if (!cameraSortMenu) return;
      const onDown = (e: MouseEvent) => {
        if (cameraSortMenuRef.current && !cameraSortMenuRef.current.contains(e.target as Node)) {
          setCameraSortMenu(null);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setCameraSortMenu(null);
        }
      };
      const onClose = () => setCameraSortMenu(null);
      window.addEventListener('mousedown', onDown, { capture: true });
      window.addEventListener('keydown', onKey, { capture: true });
      window.addEventListener('resize', onClose);
      window.addEventListener('scroll', onClose, { capture: true, passive: true });
      return () => {
        window.removeEventListener('mousedown', onDown, { capture: true });
        window.removeEventListener('keydown', onKey, { capture: true });
        window.removeEventListener('resize', onClose);
        window.removeEventListener('scroll', onClose, { capture: true });
      };
    }, [cameraSortMenu]);

    const scrollTopRef = useRef(0);
    const scrollRafRef = useRef<number | null>(null);
    const anchorPhotoRef = useRef<{ id: string; offsetPx: number } | null>(null);
    const prevLayoutKeyRef = useRef<string>('');
    const prevFocusedIdRef = useRef<string | null>(focusedId);
    const [viewportWidth, setViewportWidth] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(0);
    const [scrollTopState, setScrollTopState] = useState(0);

    const cols = clampGridColumns(gridCols);
    const colsRef = useRef(cols);
    colsRef.current = cols;

    const categoryMap = useMemo(() => {
      const map = new Map<string, Category>();
      for (const c of categories) map.set(c.id, c);
      return map;
    }, [categories]);

    const photoIndexMap = useMemo(() => {
      const map = new Map<string, number>();
      for (let i = 0; i < photos.length; i++) map.set(photos[i].id, i);
      return map;
    }, [photos]);

    useLayoutEffect(() => {
      const el = containerEl;
      if (!el) return;

      let roRaf: number | null = null;
      const updateDimensions = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (w > 0) setViewportWidth((prev) => (prev === w ? prev : w));
        if (h > 0) setViewportHeight((prev) => (prev === h ? prev : h));
      };
      updateDimensions();

      // Sync scrollTop immediately on mount / remount so clearing search never leaves an out-of-range slice
      const pendingRestore = restoreScrollTopRef?.current;
      if (pendingRestore !== null && pendingRestore !== undefined) {
        restoreScrollTopRef!.current = null;
        el.scrollTop = pendingRestore;
        scrollTopRef.current = pendingRestore;
        setScrollTopState(pendingRestore);
      } else {
        scrollTopRef.current = el.scrollTop;
        setScrollTopState((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
      }

      const ro = new ResizeObserver(() => {
        if (roRaf !== null) return;
        roRaf = window.requestAnimationFrame(() => {
          roRaf = null;
          updateDimensions();
        });
      });
      ro.observe(el);
      return () => {
        if (roRaf !== null) window.cancelAnimationFrame(roRaf);
        ro.disconnect();
      };
    }, [containerEl, restoreScrollTopRef]);

    // Ctrl + Mouse Wheel steps cleanly across 1..10 columns (no dead ticks!)
    useEffect(() => {
      const el = containerEl;
      if (!el || !onChangeGridCols) return;
      const handleWheel = (e: WheelEvent) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          // Wheel up -> bigger (fewer columns); wheel down -> smaller (more columns)
          const step = e.deltaY < 0 ? -1 : 1;
          const nextCols = clampGridColumns(colsRef.current + step);
          if (nextCols !== colsRef.current) {
            onChangeGridCols(nextCols);
          }
        }
      };
      el.addEventListener('wheel', handleWheel, { passive: false });
      return () => el.removeEventListener('wheel', handleWheel);
    }, [containerEl, onChangeGridCols]);

    useEffect(() => {
      onColumnsChange?.(cols);
    }, [cols, onColumnsChange]);

    // ---- LAYOUT GEOMETRY FOR ALL 3 MODES ----
    const measuredWidth = viewportWidth > 0 ? viewportWidth : containerEl?.clientWidth || 0;
    const measuredHeight = viewportHeight > 0 ? viewportHeight : containerEl?.clientHeight || 0;
    const effectiveHeight = measuredHeight > 0 ? measuredHeight : 768;

    // Mode 1: Standard Grid exact 1..10 columns
    const gridPadding = cols >= 8 ? 8 : 14;
    const gridGap = cols >= 7 ? 6 : 10;
    const availableWidth = Math.max(120, measuredWidth - gridPadding * 2);
    const usableForCards = Math.max(80, availableWidth - gridGap * (cols - 1));
    const avgCellWidth = usableForCards / cols;
    const compactDensity = cols >= 6 || avgCellWidth < 135;
    const imageHeight = Math.max(48, Math.round(avgCellWidth * 0.76));
    const metaHeight = cols >= 9 ? 0 : compactDensity ? 34 : 54;
    const gridRowHeight = imageHeight + metaHeight + gridGap;
    const totalGridRows = Math.ceil(photos.length / cols);
    const gridTotalHeight = Math.max(effectiveHeight, totalGridRows * gridRowHeight + gridPadding * 2);

    const getColBounds = (col: number) => {
      const x0 = Math.round((col * usableForCards) / cols);
      const x1 = Math.round(((col + 1) * usableForCards) / cols);
      return {
        left: gridPadding + x0 + col * gridGap,
        width: Math.max(36, x1 - x0),
      };
    };

    // Mode 2: Lightroom-style Justified Masonry
    const justifiedTargetH = getJustifiedTargetRowHeight(cols) * (compactMode ? 0.8 : 1);
    const justifiedLayout = useMemo(() => {
      if (displayMode !== 'justified' || measuredWidth <= 0) {
        return { items: [], totalHeight: 0 };
      }
      return buildJustifiedLayout({
        photos,
        containerWidth: measuredWidth,
        targetRowHeight: justifiedTargetH,
        gap: 6,
        padding: 10,
      });
    }, [displayMode, photos, measuredWidth, justifiedTargetH]);

    // Mode 3: Explorer-style List
    const listPadding = 10;
    const listRowHeight = getListRowHeight(cols);
    const listTotalHeight = Math.max(effectiveHeight, photos.length * listRowHeight + listPadding * 2);
    const listRowWidth = Math.max(160, measuredWidth - listPadding * 2);

    const totalContentHeight =
      displayMode === 'justified'
        ? Math.max(effectiveHeight, justifiedLayout.totalHeight)
        : displayMode === 'list'
        ? listTotalHeight
        : gridTotalHeight;

    // Refs for marquee hit testing across all 3 modes
    const photosRef = useRef(photos);
    photosRef.current = photos;
    const selectedIdsRef = useRef(selectedIds);
    selectedIdsRef.current = selectedIds;
    const onSelectPhotoRef = useRef(onSelectPhoto);
    onSelectPhotoRef.current = onSelectPhoto;
    const onSetSelectionRef = useRef(onSetSelection);
    onSetSelectionRef.current = onSetSelection;
    const displayModeRef = useRef(displayMode);
    displayModeRef.current = displayMode;
    const justifiedItemsRef = useRef(justifiedLayout.items);
    justifiedItemsRef.current = justifiedLayout.items;
    const gridGeoRef = useRef({
      cols,
      padding: gridPadding,
      gap: gridGap,
      usableForCards,
      rowHeight: gridRowHeight,
      cardHeight: imageHeight + metaHeight,
    });
    gridGeoRef.current = {
      cols,
      padding: gridPadding,
      gap: gridGap,
      usableForCards,
      rowHeight: gridRowHeight,
      cardHeight: imageHeight + metaHeight,
    };
    const listGeoRef = useRef({ padding: listPadding, rowHeight: listRowHeight, width: listRowWidth });
    listGeoRef.current = { padding: listPadding, rowHeight: listRowHeight, width: listRowWidth };

    // Rubber-band marquee selection
    const [marqueeBox, setMarqueeBox] = useState<MarqueeRect | null>(null);
    const marqueeDragRef = useRef<{
      startX: number;
      startY: number;
      lastClientX: number;
      lastClientY: number;
      additive: boolean;
      baseIds: Set<string>;
      active: boolean;
      autoScrollRaf: number | null;
    } | null>(null);

    // Pointer-based internal drag state (cleanly separated from external OS drag-out in Electron)
    const [pointerDragPill, setPointerDragPill] = useState<{
      x: number;
      y: number;
      count: number;
    } | null>(null);
    const pointerDragRef = useRef<{
      startX: number;
      startY: number;
      photoId: string;
      ids: string[];
      active: boolean;
      handedOffToOs: boolean;
    } | null>(null);

    const reportedDimsRef = useRef<Map<string, string>>(new Map());
    const handlePhotoDimsLoad = useCallback(
      (photoId: string, nw: number, nh: number) => {
        if (!onPhotoDimensionsLoaded || nw <= 0 || nh <= 0) return;
        const key = `${nw}x${nh}`;
        if (reportedDimsRef.current.get(photoId) === key) return;
        reportedDimsRef.current.set(photoId, key);
        onPhotoDimensionsLoaded(photoId, nw, nh);
      },
      [onPhotoDimensionsLoaded]
    );

    const handleCardPointerDownCapture = useCallback((_e: React.PointerEvent<HTMLDivElement>) => {
      // Native HTML5 onDragStart handles synchronous OS drag handoff in Electron
    }, []);

    const nativeDragInFlightRef = useRef(false);

    useEffect(() => {
      const dispatchHover = (detail: { targetType: string; targetId: string; count: number } | null) => {
        window.dispatchEvent(new CustomEvent('lumiraw:internal-drag-hover', { detail }));
      };

      const cancelAnyDrag = (ev?: Event) => {
        // When Electron starts a native Windows OLE drag, Chromium fires pointercancel
        // as OS pointer capture takes over — keep activeDraggedPhotoIds intact so
        // in-app drops onto Folders / People & Tags and import overlay guards still work.
        if (ev?.type === 'pointercancel' && nativeDragInFlightRef.current) {
          return;
        }
        nativeDragInFlightRef.current = false;
        pointerDragRef.current = null;
        setPointerDragPill(null);
        dispatchHover(null);
        clearActiveDraggedPhotoIds(350);
        clearInternalDragActive(350);
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') cancelAnyDrag(e);
      };

      window.addEventListener('pointerup', cancelAnyDrag);
      window.addEventListener('pointercancel', cancelAnyDrag);
      window.addEventListener('dragend', cancelAnyDrag, true);
      window.addEventListener('blur', cancelAnyDrag);
      window.addEventListener('keydown', onKeyDown, true);
      return () => {
        window.removeEventListener('pointerup', cancelAnyDrag);
        window.removeEventListener('pointercancel', cancelAnyDrag);
        window.removeEventListener('dragend', cancelAnyDrag, true);
        window.removeEventListener('blur', cancelAnyDrag);
        window.removeEventListener('keydown', onKeyDown, true);
      };
    }, []);

    const handlePhotoDragStart = useCallback((e: React.DragEvent, photoId: string) => {
      const currentSelected = selectedIdsRef.current;
      let idsToDrag: string[];
      if (currentSelected.has(photoId)) {
        idsToDrag = Array.from(currentSelected);
      } else {
        idsToDrag = [photoId];
        onSelectPhotoRef.current(photoId, {});
      }

      markInternalDragActive(idsToDrag);
      setActiveDraggedPhotoIds(idsToDrag);
      const draggedPhotos = photosRef.current.filter((p) => idsToDrag.includes(p.id));

      // In Electron, hand off exclusively to native OS OLE drag BEFORE calling any
      // dataTransfer.setData / setDragImage methods (otherwise Windows/Telegram can
      // receive HTML5 filename text and show the in-app "N photos" badge).
      if (isElectronEnvironment()) {
        e.preventDefault();
        e.stopPropagation();
        const diskPaths = Array.from(
          new Set(
            draggedPhotos
              .map((p) => {
                const resolved =
                  resolvePhotoDiskPath(p, 'jpg', projectSources) ||
                  resolvePhotoDiskPath(p, 'any', projectSources);
                if (!resolved) {
                  logDiskPathFailure(
                    'Grid native drag',
                    p,
                    projectSources,
                    resolved,
                    'empty or unresolvable disk path'
                  );
                }
                return resolved;
              })
              .filter((p): p is string => Boolean(p))
          )
        );
        if (diskPaths.length > 0) {
          const started = tryStartElectronNativeDrag(diskPaths);
          nativeDragInFlightRef.current = started;
          if (started) {
            logInfo('drag', `Synchronous native OS drag started (${diskPaths.length} file(s))`);
          } else {
            logInfo('drag', `Native OS drag bridge returned false for ${diskPaths.length} file(s)`);
          }
        } else {
          nativeDragInFlightRef.current = false;
          logInfo('drag', `Native OS drag skipped: 0 disk paths resolved for ${draggedPhotos.length} photo(s)`);
        }
        return;
      }

      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData(PHOTO_DRAG_MIME, encodeDraggedPhotoIds(idsToDrag));
      populateExternalDragData(e.dataTransfer, draggedPhotos);

      const cs = getComputedStyle(document.documentElement);
      const panelBg = cs.getPropertyValue('--st-bg-panel').trim() || '#141518';
      const accentColor = cs.getPropertyValue('--st-accent').trim() || '#E5E7EB';
      const textColor = cs.getPropertyValue('--st-text').trim() || '#F3F4F6';

      const ghost = document.createElement('div');
      ghost.style.position = 'fixed';
      ghost.style.top = '-9999px';
      ghost.style.left = '-9999px';
      ghost.style.padding = '6px 12px';
      ghost.style.borderRadius = '8px';
      ghost.style.background = panelBg;
      ghost.style.border = `1.5px solid ${accentColor}`;
      ghost.style.color = textColor;
      ghost.style.fontFamily = 'var(--font-mono, ui-monospace, SFMono-Regular, monospace)';
      ghost.style.fontSize = '12px';
      ghost.style.fontWeight = '700';
      ghost.style.pointerEvents = 'none';
      ghost.style.zIndex = '99999';
      ghost.textContent = idsToDrag.length === 1 ? '1 photo' : `${idsToDrag.length} photos`;
      document.body.appendChild(ghost);
      try {
        e.dataTransfer.setDragImage(ghost, 14, 14);
      } catch {
        // Ignore if browser rejects setDragImage
      }
      requestAnimationFrame(() => {
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
      });
    }, []);

    const handlePhotoDragEnd = useCallback(() => {
      nativeDragInFlightRef.current = false;
      clearActiveDraggedPhotoIds(350);
    }, []);

    const handleGridMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-photo-card="true"]') || target.closest('button, input, select')) {
        return;
      }
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (e.clientX >= rect.left + el.clientWidth) return;

      marqueeDragRef.current = {
        startX: e.clientX - rect.left + el.scrollLeft,
        startY: e.clientY - rect.top + el.scrollTop,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        additive: Boolean(e.ctrlKey || e.metaKey || e.shiftKey),
        baseIds: new Set(selectedIdsRef.current),
        active: false,
        autoScrollRaf: null,
      };
    }, []);

    useEffect(() => {
      const updateFromClient = (clientX: number, clientY: number) => {
        const drag = marqueeDragRef.current;
        const el = containerRef.current;
        if (!drag || !el) return;
        const rect = el.getBoundingClientRect();
        const curX = Math.max(0, Math.min(el.scrollWidth, clientX - rect.left + el.scrollLeft));
        const curY = Math.max(0, Math.min(el.scrollHeight, clientY - rect.top + el.scrollTop));
        const box = computeMarqueeRect(drag.startX, drag.startY, curX, curY);

        if (!drag.active && !isMarqueeThresholdMet(box, 6)) return;
        drag.active = true;
        setMarqueeBox(box);

        let hits: string[] = [];
        if (displayModeRef.current === 'grid') {
          hits = findIntersectingPhotoIds({
            photos: photosRef.current,
            box,
            ...gridGeoRef.current,
          });
        } else if (displayModeRef.current === 'justified') {
          hits = findIntersectingRectItems(justifiedItemsRef.current, box);
        } else {
          const lg = listGeoRef.current;
          const allList = photosRef.current.map((photo, idx) => ({
            photo,
            left: lg.padding,
            top: lg.padding + idx * lg.rowHeight,
            width: lg.width,
            height: lg.rowHeight - 2,
          }));
          hits = findIntersectingRectItems(allList, box);
        }
        const nextSelection = mergeMarqueeSelection(drag.baseIds, hits, drag.additive);
        const focusCandidate = hits.length > 0 ? hits[hits.length - 1] : null;
        onSetSelectionRef.current?.(nextSelection, focusCandidate);
      };

      const stepAutoScroll = () => {
        const drag = marqueeDragRef.current;
        const el = containerRef.current;
        if (!drag || !el || !drag.active) {
          if (drag) drag.autoScrollRaf = null;
          return;
        }
        const rect = el.getBoundingClientRect();
        const edgeZone = 42;
        let dy = 0;
        if (drag.lastClientY < rect.top + edgeZone) {
          dy = -Math.max(4, Math.round((rect.top + edgeZone - drag.lastClientY) * 0.45));
        } else if (drag.lastClientY > rect.bottom - edgeZone) {
          dy = Math.max(4, Math.round((drag.lastClientY - (rect.bottom - edgeZone)) * 0.45));
        }
        if (dy !== 0) {
          el.scrollTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + dy));
          updateFromClient(drag.lastClientX, drag.lastClientY);
        }
        drag.autoScrollRaf = window.requestAnimationFrame(stepAutoScroll);
      };

      const onMove = (e: MouseEvent) => {
        const drag = marqueeDragRef.current;
        if (!drag) return;
        drag.lastClientX = e.clientX;
        drag.lastClientY = e.clientY;
        updateFromClient(e.clientX, e.clientY);
        if (drag.active && drag.autoScrollRaf === null) {
          drag.autoScrollRaf = window.requestAnimationFrame(stepAutoScroll);
        }
      };

      const onUp = () => {
        const drag = marqueeDragRef.current;
        if (!drag) return;
        if (drag.autoScrollRaf !== null) window.cancelAnimationFrame(drag.autoScrollRaf);
        marqueeDragRef.current = null;
        setMarqueeBox(null);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const drag = marqueeDragRef.current;
        if (drag?.autoScrollRaf != null) window.cancelAnimationFrame(drag.autoScrollRaf);
      };
    }, []);

    const captureAnchorFromScroll = useCallback((curScrollTop: number) => {
      const list = photosRef.current;
      if (list.length === 0 || curScrollTop <= 2) {
        anchorPhotoRef.current = list[0] ? { id: list[0].id, offsetPx: 0 } : null;
        return;
      }
      const mode = displayModeRef.current;
      if (mode === 'grid') {
        const gg = gridGeoRef.current;
        const row = Math.max(0, Math.floor((curScrollTop - gg.padding) / Math.max(1, gg.rowHeight)));
        const idx = Math.min(list.length - 1, row * gg.cols);
        const itemTop = gg.padding + row * gg.rowHeight;
        anchorPhotoRef.current = { id: list[idx].id, offsetPx: curScrollTop - itemTop };
      } else if (mode === 'justified') {
        const jItems = justifiedItemsRef.current;
        if (jItems.length === 0) return;
        // Binary search for first item whose bottom is >= curScrollTop
        let lo = 0;
        let hi = jItems.length - 1;
        let hit = jItems[0];
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const it = jItems[mid];
          if (it.top + it.height >= curScrollTop) {
            hit = it;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
        anchorPhotoRef.current = { id: hit.photo.id, offsetPx: curScrollTop - hit.top };
      } else {
        const lg = listGeoRef.current;
        const idx = Math.max(
          0,
          Math.min(list.length - 1, Math.floor((curScrollTop - lg.padding) / Math.max(1, lg.rowHeight)))
        );
        const itemTop = lg.padding + idx * lg.rowHeight;
        anchorPhotoRef.current = { id: list[idx].id, offsetPx: curScrollTop - itemTop };
      }
    }, []);

    // Scroll handler (throttled via rAF)
    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
      const nextTop = e.currentTarget.scrollTop;
      scrollTopRef.current = nextTop;
      onScrollTopChange?.(nextTop);
      captureAnchorFromScroll(nextTop);
      if (scrollRafRef.current === null) {
        scrollRafRef.current = window.requestAnimationFrame(() => {
          scrollRafRef.current = null;
          setScrollTopState(scrollTopRef.current);
        });
      }
    };

    useEffect(() => {
      return () => {
        if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      };
    }, []);

    // Preserve the top visible photo when resizing, dragging the size slider, switching modes, or sorting
    const layoutSignature = `${displayMode}|${cols}|${Math.round(measuredWidth)}|${sortBy || ''}|${sortDir || ''}`;
    useLayoutEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const prevKey = prevLayoutKeyRef.current;
      prevLayoutKeyRef.current = layoutSignature;
      if (!prevKey || prevKey === layoutSignature) return;

      const anchor = anchorPhotoRef.current;
      if (!anchor || scrollTopRef.current <= 2) return;

      let targetTop: number | null = null;
      if (displayMode === 'grid') {
        const idx = photoIndexMapRef.current.get(anchor.id);
        if (idx !== undefined) {
          const row = Math.floor(idx / cols);
          targetTop = gridPadding + row * gridRowHeight + Math.max(0, Math.min(gridRowHeight - 8, anchor.offsetPx));
        }
      } else if (displayMode === 'justified') {
        const jItems = justifiedLayout.items;
        for (let i = 0; i < jItems.length; i++) {
          if (jItems[i].photo.id === anchor.id) {
            targetTop = jItems[i].top + Math.max(0, Math.min(jItems[i].height - 8, anchor.offsetPx));
            break;
          }
        }
      } else {
        const idx = photoIndexMapRef.current.get(anchor.id);
        if (idx !== undefined) {
          targetTop = listPadding + idx * listRowHeight;
        }
      }

      if (targetTop !== null) {
        const maxScroll = Math.max(0, totalContentHeight - el.clientHeight);
        const clamped = Math.max(0, Math.min(maxScroll, Math.round(targetTop)));
        if (Math.abs(el.scrollTop - clamped) > 1) {
          el.scrollTop = clamped;
        }
        scrollTopRef.current = clamped;
        setScrollTopState((prev) => (prev === clamped ? prev : clamped));
      }
    }, [
      layoutSignature,
      displayMode,
      cols,
      gridPadding,
      gridRowHeight,
      listPadding,
      listRowHeight,
      justifiedLayout.items,
      totalContentHeight,
    ]);

    // Clamp scrollTop safely to maxScrollTop and apply pending restore synchronously BEFORE paint
    useLayoutEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0) setViewportWidth((prev) => (prev === w ? prev : w));
      if (h > 0) setViewportHeight((prev) => (prev === h ? prev : h));

      const maxScroll = Math.max(0, totalContentHeight - el.clientHeight);
      if (
        restoreScrollRequest &&
        restoreScrollRequest.seq !== lastHandledRestoreSeqRef.current &&
        photos.length > 0
      ) {
        lastHandledRestoreSeqRef.current = restoreScrollRequest.seq;
        if (restoreScrollTopRef) restoreScrollTopRef.current = null;
        const clamped = Math.max(0, Math.min(maxScroll, restoreScrollRequest.top));
        el.scrollTop = clamped;
        scrollTopRef.current = clamped;
        setScrollTopState(clamped);
        captureAnchorFromScroll(clamped);
        return;
      }

      const pendingRestore = restoreScrollTopRef?.current;
      if (pendingRestore !== null && pendingRestore !== undefined && photos.length > 0) {
        restoreScrollTopRef!.current = null;
        const clamped = Math.max(0, Math.min(maxScroll, pendingRestore));
        el.scrollTop = clamped;
        scrollTopRef.current = clamped;
        setScrollTopState(clamped);
        captureAnchorFromScroll(clamped);
        return;
      }
      if (el.scrollTop > maxScroll + 2) {
        el.scrollTop = maxScroll;
        scrollTopRef.current = maxScroll;
        setScrollTopState(maxScroll);
        captureAnchorFromScroll(maxScroll);
      } else if (Math.abs(scrollTopState - el.scrollTop) > 2) {
        scrollTopRef.current = el.scrollTop;
        setScrollTopState(el.scrollTop);
      }
    }, [
      totalContentHeight,
      photos.length,
      restoreScrollTopRef,
      restoreScrollRequest,
      scrollTopState,
      captureAnchorFromScroll,
    ]);

    // Auto-scroll focused photo into view ONLY when focusedId itself actually changes
    const photoIndexMapRef = useRef(photoIndexMap);
    photoIndexMapRef.current = photoIndexMap;
    useEffect(() => {
      if (focusedId === prevFocusedIdRef.current) return;
      prevFocusedIdRef.current = focusedId;
      if (!focusedId || !containerRef.current) return;
      const el = containerRef.current;
      let itemTop = 0;
      let itemBottom = 0;

      if (displayMode === 'grid') {
        const idx = photoIndexMapRef.current.get(focusedId);
        if (idx === undefined) return;
        const row = Math.floor(idx / cols);
        itemTop = gridPadding + row * gridRowHeight;
        itemBottom = itemTop + gridRowHeight;
      } else if (displayMode === 'justified') {
        const found = justifiedItemsRef.current.find((it) => it.photo.id === focusedId);
        if (!found) return;
        itemTop = found.top;
        itemBottom = found.top + found.height + 6;
      } else {
        const idx = photoIndexMapRef.current.get(focusedId);
        if (idx === undefined) return;
        itemTop = listPadding + idx * listRowHeight;
        itemBottom = itemTop + listRowHeight;
      }

      if (itemTop < el.scrollTop) {
        const nextTop = Math.max(0, itemTop - 10);
        el.scrollTop = nextTop;
        scrollTopRef.current = nextTop;
        setScrollTopState(nextTop);
        captureAnchorFromScroll(nextTop);
      } else if (itemBottom > el.scrollTop + el.clientHeight) {
        const nextTop = itemBottom - el.clientHeight + 10;
        el.scrollTop = nextTop;
        scrollTopRef.current = nextTop;
        setScrollTopState(nextTop);
        captureAnchorFromScroll(nextTop);
      }
    }, [focusedId, displayMode, cols, gridRowHeight, gridPadding, listRowHeight, captureAnchorFromScroll]);

    // Compute visible virtual window for active mode
    const overscanPx = 320;
    const minY = Math.max(0, scrollTopState - overscanPx);
    const maxY = scrollTopState + effectiveHeight + overscanPx;

    const visibleGridItems = useMemo(() => {
      if (displayMode !== 'grid' || photos.length === 0) return [];
      const startRow = Math.max(0, Math.floor((minY - gridPadding) / gridRowHeight));
      const endRow = Math.min(totalGridRows - 1, Math.ceil((maxY - gridPadding) / gridRowHeight));
      const out: Array<{ photo: PhotoAsset; index: number; row: number; col: number }> = [];
      for (let r = startRow; r <= endRow; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (idx >= photos.length) break;
          out.push({ photo: photos[idx], index: idx, row: r, col: c });
        }
      }
      return out;
    }, [displayMode, photos, minY, maxY, gridPadding, gridRowHeight, totalGridRows, cols]);

    const visibleJustifiedItems = useMemo(() => {
      if (displayMode !== 'justified') return [];
      return justifiedLayout.items.filter((it) => it.top + it.height >= minY && it.top <= maxY);
    }, [displayMode, justifiedLayout.items, minY, maxY]);

    const visibleListItems = useMemo(() => {
      if (displayMode !== 'list' || photos.length === 0) return [];
      const startIdx = Math.max(0, Math.floor((minY - listPadding) / listRowHeight));
      const endIdx = Math.min(photos.length - 1, Math.ceil((maxY - listPadding) / listRowHeight));
      const out: Array<{ photo: PhotoAsset; index: number }> = [];
      for (let i = startIdx; i <= endIdx; i++) out.push({ photo: photos[i], index: i });
      return out;
    }, [displayMode, photos, minY, maxY, listPadding, listRowHeight]);

    // Notify parent of visible photo IDs so background RAW extraction prioritizes viewport items
    useEffect(() => {
      if (!onVisiblePhotoIdsChange) return;
      const timer = window.setTimeout(() => {
        const ids =
          displayMode === 'grid'
            ? visibleGridItems.map((it) => it.photo.id)
            : displayMode === 'justified'
            ? visibleJustifiedItems.map((it) => it.photo.id)
            : visibleListItems.map((it) => it.photo.id);
        onVisiblePhotoIdsChange(ids);
      }, 90);
      return () => window.clearTimeout(timer);
    }, [
      onVisiblePhotoIdsChange,
      displayMode,
      visibleGridItems,
      visibleJustifiedItems,
      visibleListItems,
    ]);

    const handleClickSort = (nextBy: GridSortBy) => {
      if (!onChangeSort) return;
      if (sortBy === nextBy) {
        onChangeSort(nextBy, sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        onChangeSort(nextBy, nextBy === 'date' || nextBy === 'rating' ? 'desc' : 'asc');
      }
    };

    const isCameraOrExifSortActive =
      sortBy === 'camera' ||
      sortBy === 'focalLength' ||
      sortBy === 'iso' ||
      sortBy === 'shutterSpeed' ||
      sortBy === 'aperture';
    const activeExifShortLabel =
      sortBy === 'focalLength'
        ? 'mm'
        : sortBy === 'iso'
        ? 'ISO'
        : sortBy === 'shutterSpeed'
        ? '1/s'
        : sortBy === 'aperture'
        ? 'f/'
        : null;

    const hasFallback = Boolean(fallbackPhotos && fallbackPhotos.length > 0);
    const sourceNameMap = useMemo(() => {
      const m = new Map<string, string>();
      if (projectSources) {
        for (const s of projectSources) m.set(s.id, s.name);
      }
      return m;
    }, [projectSources]);

    const compactPrimaryHeight =
      displayMode === 'justified'
        ? Math.max(0, justifiedLayout.totalHeight)
        : displayMode === 'list'
        ? Math.max(0, photos.length * listRowHeight + listPadding * 2)
        : Math.max(0, totalGridRows * gridRowHeight + gridPadding * 2);
    const renderPrimaryHeight = hasFallback ? compactPrimaryHeight : totalContentHeight;

    const fallbackGroups = useMemo(() => {
      if (!fallbackPhotos || fallbackPhotos.length === 0) return [];
      const groupMap = new Map<
        string,
        { key: string; sourceId: string | null; folderName: string; photos: PhotoAsset[] }
      >();
      for (const photo of fallbackPhotos) {
        const sid = photo.sourceId || null;
        const folderName =
          (sid ? sourceNameMap.get(sid) : undefined) || photo.sourceLabel || 'Other folder';
        const key = sid || `label:${folderName.toLowerCase()}`;
        let group = groupMap.get(key);
        if (!group) {
          group = { key, sourceId: sid, folderName, photos: [] };
          groupMap.set(key, group);
        }
        group.photos.push(photo);
      }
      return Array.from(groupMap.values()).sort((a, b) =>
        a.folderName.localeCompare(b.folderName, undefined, { numeric: true, sensitivity: 'base' })
      );
    }, [fallbackPhotos, sourceNameMap]);

    const renderFallbackSection = () => {
      if (!hasFallback || !fallbackPhotos || fallbackGroups.length === 0) return null;
      return (
        <div
          data-testid="grid-cross-folder-fallback"
          className="px-3.5 pb-8 pt-2 space-y-4 select-none"
        >
          <div className="flex items-center gap-3 pt-2">
            <div className="h-px flex-1 bg-neutral-800/90" />
            <span className="text-[11px] font-medium text-neutral-400 shrink-0">
              {fallbackLabel || `Matches in other folders (${fallbackPhotos.length})`}
            </span>
            <div className="h-px flex-1 bg-neutral-800/90" />
          </div>

          {fallbackGroups.map((group) => (
            <div
              key={group.key}
              data-testid={`fallback-folder-group-${group.sourceId || group.folderName}`}
              className="space-y-2"
            >
              <button
                type="button"
                data-testid={`fallback-folder-header-${group.sourceId || group.folderName}`}
                onClick={() => onNavigateToFolder?.(group.sourceId, group.folderName)}
                title={`Open folder "${group.folderName}"`}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#141518] border border-neutral-800/90 hover:border-[var(--st-accent)]/60 hover:bg-[#1B1D21] text-xs font-medium text-neutral-200 hover:text-white transition-colors cursor-pointer"
              >
                <Folder className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
                <span className="truncate max-w-[260px]">{group.folderName}</span>
                <span className="font-mono text-[10.5px] text-neutral-400 tabular-nums">
                  ({group.photos.length})
                </span>
              </button>

              <div
                className="grid gap-2.5"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(2, Math.min(8, cols))}, minmax(0, 1fr))`,
                }}
              >
                {group.photos.map((photo) => {
                  const isSel = selectedIds.has(photo.id);
                  const isFoc = focusedId === photo.id;
                  return (
                    <div
                      key={`fallback-${photo.id}`}
                      data-testid={`fallback-photo-card-${photo.id}`}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPhoto(photo.id, {
                          ctrlKey: e.ctrlKey,
                          metaKey: e.metaKey,
                          shiftKey: e.shiftKey,
                        });
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onDoubleClickPhoto(photo.id);
                      }}
                      onContextMenu={(e) => {
                        if (!onPhotoContextMenu) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onPhotoContextMenu(e, photo);
                      }}
                      className={`group rounded-lg overflow-hidden border bg-[#141518] cursor-pointer transition-colors ${
                        isSel
                          ? 'border-[var(--st-accent)] ring-1 ring-[var(--st-accent)]/50'
                          : isFoc
                          ? 'border-neutral-500'
                          : 'border-neutral-800/90 hover:border-neutral-600'
                      }`}
                    >
                      <div className="aspect-[4/3] w-full bg-[#0B0C0E] relative overflow-hidden">
                        {photo.thumbnailUrl ? (
                          <img
                            src={photo.thumbnailUrl}
                            alt={photo.displayFilename}
                            loading="lazy"
                            decoding="async"
                            style={{
                              imageOrientation: 'from-image',
                              ...(photo.rotation
                                ? { transform: `rotate(${photo.rotation}deg)` }
                                : {}),
                            }}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-neutral-500">
                            {photo.format === 'JPG' ? 'IMG' : 'RAW'}
                          </div>
                        )}
                      </div>
                      <div className="px-2 py-1.5 flex items-center justify-between gap-1.5">
                        <span className="truncate font-mono text-[10.5px] text-neutral-200">
                          {photo.displayFilename}
                        </span>
                        <span className="font-mono text-[9px] text-neutral-500 shrink-0">
                          {photo.format === 'RAW+JPG' ? 'R+J' : photo.format === 'JPG' ? 'JPG' : 'RAW'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      );
    };

    if (photos.length === 0 && !hasFallback) {
      return (
        <div
          onContextMenu={(e) => {
            if (onGridEmptyContextMenu) {
              e.preventDefault();
              e.stopPropagation();
              onGridEmptyContextMenu(e);
            }
          }}
          className="flex-1 flex flex-col items-center justify-center p-12 text-center select-none"
        >
          <p className="text-sm font-medium text-neutral-200">
            {activeFilterChips.length > 0
              ? 'No photos match the current filter criteria'
              : 'This project has no photos yet'}
          </p>
          <p className="text-xs text-neutral-500 mt-1.5 max-w-md">
            {activeFilterChips.length > 0
              ? 'Clear active filters or switch folders to view more photos.'
              : 'Link a source folder to scan RAW & JPG files, or drag and drop photos directly into this workspace.'}
          </p>
          {activeFilterChips.length > 0 && onClearAllFilters ? (
            <button
              type="button"
              data-testid="empty-state-clear-filters-btn"
              onClick={onClearAllFilters}
              className="mt-4 h-8 px-3.5 rounded-lg bg-[var(--st-accent)] hover:brightness-110 text-neutral-950 text-xs font-semibold cursor-pointer transition-all"
            >
              Clear All Filters ({activeFilterChips.length})
            </button>
          ) : (
            onAddSourceFolder && (
              <button
                type="button"
                data-testid="empty-state-add-folder-btn"
                onClick={onAddSourceFolder}
                className="mt-4 h-9 px-4 rounded-lg bg-[var(--st-accent)] hover:brightness-110 text-neutral-950 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-all"
              >
                <FolderPlus className="w-3.5 h-3.5 stroke-[2.25]" />
                <span>Add Source Folder</span>
              </button>
            )
          )}
        </div>
      );
    }

    // Slider maps left (1) = 10 cols (smallest) -> right (10) = 1 col (largest)
    const sliderValue = MAX_GRID_COLUMNS + MIN_GRID_COLUMNS - cols;

    return (
      <div className="flex-1 min-h-0 min-w-0 h-full flex flex-col overflow-hidden">
        {/* Clean Minimal Grid Toolbar matching Stage 2 Image 1 Bottom */}
        <div
          ref={toolbarWheelRef}
          data-testid="grid-preview-size-bar"
          className="h-9 px-3 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-2 shrink-0 select-none overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {/* Left: Select All + Display Mode Icons */}
          <div className="flex items-center gap-2 shrink-0">
            {onSetSelection && photos.length > 0 && (
              <button
                type="button"
                data-testid="grid-select-all-btn"
                onClick={() =>
                  onSetSelection(
                    new Set(photos.map((p) => p.id)),
                    focusedId || photos[0]?.id || null
                  )
                }
                title="Select all visible photos (Ctrl+A)"
                className="px-1.5 py-1 rounded-md hover:bg-neutral-800 text-[11px] font-medium text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <CheckSquare className="w-3.5 h-3.5 text-neutral-400" />
                <span>All</span>
              </button>
            )}

            {onChangeDisplayMode && (
              <div
                role="group"
                aria-label="Grid display mode"
                className="flex items-center gap-0.5 bg-[#0F1012] border border-neutral-800 rounded-md p-0.5"
              >
                <button
                  type="button"
                  data-testid="grid-mode-grid"
                  onClick={() => onChangeDisplayMode('grid')}
                  title="Standard Grid View (Shortcut: M to cycle)"
                  aria-label="Standard Grid View"
                  className={`p-1 rounded transition-colors cursor-pointer ${
                    displayMode === 'grid'
                      ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                      : 'text-neutral-400 hover:text-white border border-transparent'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="grid-mode-justified"
                  onClick={() => onChangeDisplayMode('justified')}
                  title="Lightroom Justified Aspect-Ratio View (Shortcut: M to cycle)"
                  aria-label="Lightroom Justified View"
                  className={`p-1 rounded transition-colors cursor-pointer ${
                    displayMode === 'justified'
                      ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                      : 'text-neutral-400 hover:text-white border border-transparent'
                  }`}
                >
                  <Columns3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="grid-mode-list"
                  onClick={() => onChangeDisplayMode('list')}
                  title="Explorer List View (Shortcut: M to cycle)"
                  aria-label="Explorer List View"
                  className={`p-1 rounded transition-colors cursor-pointer ${
                    displayMode === 'list'
                      ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                      : 'text-neutral-400 hover:text-white border border-transparent'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Right: Sort Icons + Column Presets + Density Slider */}
          <div className="flex items-center gap-2 shrink-0">
            {onChangeSort && (
              <div
                role="group"
                aria-label="Sort photos"
                className="flex items-center gap-0.5 bg-[#0F1012] border border-neutral-800 rounded-md p-0.5"
              >
                {(
                  [
                    { id: 'filename' as GridSortBy, label: 'Filename', icon: ArrowDownAZ },
                    { id: 'date' as GridSortBy, label: 'Date', icon: Clock },
                    { id: 'tag' as GridSortBy, label: 'Tag', icon: Tag },
                    { id: 'rating' as GridSortBy, label: 'Rating', icon: Star },
                  ]
                ).map((item) => {
                  const Icon = item.icon;
                  const active = sortBy === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`grid-sort-${item.id}`}
                      onClick={() => handleClickSort(item.id)}
                      title={`Sort by ${item.label} (${active ? (sortDir === 'asc' ? 'Ascending' : 'Descending') : 'click to sort'}) · Shortcut: O`}
                      aria-label={`Sort by ${item.label}`}
                      className={`px-1 py-1 rounded flex items-center gap-0.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1B1D21] text-white'
                          : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${item.id === 'rating' && active ? 'fill-white' : ''}`} />
                      {active &&
                        (sortDir === 'asc' ? (
                          <ArrowUp className="w-2.5 h-2.5" />
                        ) : (
                          <ArrowDown className="w-2.5 h-2.5" />
                        ))}
                    </button>
                  );
                })}

                <button
                  type="button"
                  data-testid="grid-sort-camera"
                  onClick={() => handleClickSort('camera')}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCameraSortMenu({ x: e.clientX, y: e.clientY });
                  }}
                  title={`Click: Sort by Camera Model · Right-click: Focal Length, ISO, Shutter Speed & Aperture (Active: ${getGridSortLabel(sortBy)})`}
                  aria-label="Sort by Camera Model (right-click for exposure settings)"
                  className={`px-1 py-1 rounded flex items-center gap-0.5 transition-colors cursor-pointer ${
                    isCameraOrExifSortActive
                      ? 'bg-[#1B1D21] text-white'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  {activeExifShortLabel && (
                    <span className="font-mono text-[9px] font-bold leading-none">
                      {activeExifShortLabel}
                    </span>
                  )}
                  {isCameraOrExifSortActive &&
                    (sortDir === 'asc' ? (
                      <ArrowUp className="w-2.5 h-2.5" />
                    ) : (
                      <ArrowDown className="w-2.5 h-2.5" />
                    ))}
                </button>
              </div>
            )}

            {onChangeGridCols && (
              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  role="group"
                  aria-label="Column presets"
                  className="hidden xl:flex items-center gap-0.5 bg-[#0F1012] border border-neutral-800 rounded-md p-0.5"
                >
                  <button
                    type="button"
                    data-testid="grid-cols-preset-1"
                    onClick={() => onChangeGridCols(1)}
                    title="1 column (Largest)"
                    aria-label="1 column layout"
                    className={`p-1 rounded transition-colors cursor-pointer ${
                      cols === 1
                        ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                        : 'text-neutral-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <Square className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    data-testid="grid-cols-preset-2"
                    onClick={() => onChangeGridCols(2)}
                    title="2 columns"
                    aria-label="2 columns layout"
                    className={`p-1 rounded transition-colors cursor-pointer ${
                      cols === 2
                        ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                        : 'text-neutral-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <Columns2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    data-testid="grid-cols-preset-3"
                    onClick={() => onChangeGridCols(3)}
                    title="3 columns"
                    aria-label="3 columns layout"
                    className={`p-1 rounded transition-colors cursor-pointer ${
                      cols === 3
                        ? 'bg-[#1B1D21] text-white border border-neutral-600/90'
                        : 'text-neutral-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <Columns3 className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="grid-size-decrease-btn"
                    aria-label="Smaller previews (more columns)"
                    title="Smaller previews / more columns (-)"
                    onClick={() => onChangeGridCols(clampGridColumns(cols + 1))}
                    disabled={cols >= MAX_GRID_COLUMNS}
                    className="p-0.5 rounded hover:bg-neutral-800 disabled:opacity-35 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    data-testid="grid-size-slider"
                    min={MIN_GRID_COLUMNS}
                    max={MAX_GRID_COLUMNS}
                    step={1}
                    value={sliderValue}
                    onChange={(e) => {
                      const nextCols = MAX_GRID_COLUMNS + MIN_GRID_COLUMNS - Number(e.target.value);
                      onChangeGridCols(clampGridColumns(nextCols));
                    }}
                    aria-label="Grid preview size (10 columns to 1 column)"
                    title={`${cols} column${cols === 1 ? '' : 's'} (Ctrl+Wheel or +/-)`}
                    className="w-16 sm:w-24 accent-neutral-300 cursor-pointer h-1"
                  />
                  <button
                    type="button"
                    data-testid="grid-size-increase-btn"
                    aria-label="Larger previews (fewer columns)"
                    title="Larger previews / fewer columns (+)"
                    onClick={() => onChangeGridCols(clampGridColumns(cols - 1))}
                    disabled={cols <= MIN_GRID_COLUMNS}
                    className="p-0.5 rounded hover:bg-neutral-800 disabled:opacity-35 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Active Filter Chips Bar (shown only when a filter is active) */}
        {activeFilterChips.length > 0 && (
          <div
            ref={filterChipsWheelRef}
            data-testid="active-filter-chips-bar"
            className="h-7 px-2.5 bg-[#0A0D12] border-b border-neutral-800/80 flex items-center gap-1.5 shrink-0 select-none overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 shrink-0">
              Filters:
            </span>
            {activeFilterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                data-testid={`filter-chip-${chip.id}`}
                onClick={chip.onRemove}
                title={`Remove filter: ${chip.label}`}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border shrink-0 cursor-pointer transition-colors ${
                  chip.tone === 'rose'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
                    : chip.tone === 'sky'
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                }`}
              >
                <span className="max-w-[140px] truncate">{chip.label}</span>
                <X className="w-2.5 h-2.5 shrink-0 opacity-80" />
              </button>
            ))}
            {onClearAllFilters && (
              <button
                type="button"
                data-testid="filter-chips-clear-all"
                onClick={onClearAllFilters}
                className="ml-auto px-1.5 py-0.5 rounded text-[10px] font-medium text-neutral-400 hover:text-white hover:bg-neutral-800 shrink-0 cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
        )}

        {/* Virtualized Scroll Surface */}
        <div
          ref={setContainerNode}
          onScroll={handleScroll}
          onMouseDown={handleGridMouseDown}
          onMouseLeave={() => onHoverPhotoChange?.(null)}
          onPointerDownCapture={handleCardPointerDownCapture}
          onContextMenu={(e) => {
            if (onGridEmptyContextMenu) {
              e.preventDefault();
              e.stopPropagation();
              onGridEmptyContextMenu(e);
            }
          }}
          data-testid="virtual-photo-grid"
          data-display-mode={displayMode}
          data-grid-cols={cols}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative select-none focus:outline-none"
        >
          {photos.length === 0 && hasFallback && (
            <div
              data-testid="grid-primary-empty-notice"
              className="mx-3.5 mt-3 mb-1 px-3 py-2 rounded-lg border border-neutral-800 bg-[#141518] text-xs text-neutral-400 flex items-center justify-between gap-2"
            >
              <span>{primaryEmptyNotice || 'No matches in current folder/filter'}</span>
              {activeFilterChips.length > 0 && onClearAllFilters && (
                <button
                  type="button"
                  onClick={onClearAllFilters}
                  className="text-[11px] font-medium text-[var(--st-accent)] hover:underline cursor-pointer shrink-0"
                >
                  Clear filters
                </button>
              )}
            </div>
          )}

          {measuredWidth > 0 && photos.length > 0 && (
            <div
              style={{ height: `${renderPrimaryHeight}px`, contain: 'strict' }}
              className="w-full relative"
            >
              {displayMode === 'grid' &&
                visibleGridItems.map(({ photo, index, row, col }) => {
                  const bounds = getColBounds(col);
                  return (
                    <PhotoGridCard
                      key={photo.id}
                      photo={photo}
                      index={index}
                      top={gridPadding + row * gridRowHeight}
                      left={bounds.left}
                      cellWidth={bounds.width}
                      imageHeight={imageHeight}
                      metaHeight={metaHeight}
                      compactDensity={compactDensity}
                      isSelected={selectedIds.has(photo.id)}
                      isFocused={focusedId === photo.id}
                      categoryMap={categoryMap}
                      onSelectPhoto={onSelectPhoto}
                      onDoubleClickPhoto={onDoubleClickPhoto}
                      onToggleReject={onToggleReject}
                      onDeletePhoto={onDeletePhoto}
                      onRotatePhoto={onRotatePhoto}
                      onSetRating={onSetRating}
                      onPhotoContextMenu={onPhotoContextMenu}
                      onPhotoDragStart={handlePhotoDragStart}
                      onPhotoDragEnd={handlePhotoDragEnd}
                      onHoverPhotoChange={onHoverPhotoChange}
                      onPhotoDimensionsLoaded={handlePhotoDimsLoad}
                    />
                  );
                })}

              {displayMode === 'justified' &&
                visibleJustifiedItems.map((it) => (
                  <PhotoJustifiedTile
                    key={it.photo.id}
                    photo={it.photo}
                    index={it.index}
                    top={it.top}
                    left={it.left}
                    width={it.width}
                    height={it.height}
                    isSelected={selectedIds.has(it.photo.id)}
                    isFocused={focusedId === it.photo.id}
                    categoryMap={categoryMap}
                    onSelectPhoto={onSelectPhoto}
                    onDoubleClickPhoto={onDoubleClickPhoto}
                    onToggleReject={onToggleReject}
                    onDeletePhoto={onDeletePhoto}
                    onRotatePhoto={onRotatePhoto}
                    onSetRating={onSetRating}
                    onPhotoContextMenu={onPhotoContextMenu}
                    onPhotoDragStart={handlePhotoDragStart}
                    onPhotoDragEnd={handlePhotoDragEnd}
                    onHoverPhotoChange={onHoverPhotoChange}
                    onPhotoDimensionsLoaded={handlePhotoDimsLoad}
                    showHoverMetadata={showHoverMetadataInJustified}
                  />
                ))}

              {displayMode === 'list' &&
                visibleListItems.map(({ photo, index }) => (
                  <PhotoListRow
                    key={photo.id}
                    photo={photo}
                    index={index}
                    top={listPadding + index * listRowHeight}
                    left={listPadding}
                    width={listRowWidth}
                    rowHeight={listRowHeight}
                    isSelected={selectedIds.has(photo.id)}
                    isFocused={focusedId === photo.id}
                    categoryMap={categoryMap}
                    onSelectPhoto={onSelectPhoto}
                    onDoubleClickPhoto={onDoubleClickPhoto}
                    onToggleReject={onToggleReject}
                    onDeletePhoto={onDeletePhoto}
                    onRotatePhoto={onRotatePhoto}
                    onSetRating={onSetRating}
                    onPhotoContextMenu={onPhotoContextMenu}
                    onPhotoDragStart={handlePhotoDragStart}
                    onPhotoDragEnd={handlePhotoDragEnd}
                    onHoverPhotoChange={onHoverPhotoChange}
                    onPhotoDimensionsLoaded={handlePhotoDimsLoad}
                  />
                ))}

              {marqueeBox && (
                <div
                  data-testid="grid-marquee-box"
                  style={{
                    position: 'absolute',
                    left: `${marqueeBox.left}px`,
                    top: `${marqueeBox.top}px`,
                    width: `${marqueeBox.width}px`,
                    height: `${marqueeBox.height}px`,
                  }}
                  className="bg-white/10 border border-white/60 rounded-xs pointer-events-none z-30"
                />
              )}
            </div>
          )}
          {hasFallback && renderFallbackSection()}
        </div>

        {/* Right-click Camera & Exposure Triangle Sort Popover */}
        {cameraSortMenu &&
          onChangeSort &&
          createPortal(
            <div
              ref={cameraSortMenuRef}
              role="menu"
              data-testid="camera-sort-popover"
              style={{ left: `${cameraMenuPos.left}px`, top: `${cameraMenuPos.top}px` }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className="fixed z-[130] w-[264px] rounded-lg bg-[#141518] border border-neutral-800 shadow-2xl p-1.5 select-none space-y-0.5"
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400 flex items-center justify-between border-b border-neutral-800/80 mb-1">
                <span>Camera &amp; Exposure Sort</span>
                <span className="font-mono text-[9px] text-neutral-500">Asc / Desc</span>
              </div>
              {EXIF_SUB_SORT_KEYS.map((item) => {
                const isActive = sortBy === item.key;
                const isAscActive = isActive && sortDir === 'asc';
                const isDescActive = isActive && sortDir === 'desc';
                return (
                  <div
                    key={item.key}
                    data-testid={`camera-sort-option-${item.key}`}
                    className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md transition-colors ${
                      isActive ? 'bg-sky-500/10 border border-sky-500/30' : 'hover:bg-neutral-800/70 border border-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSort(item.key, isActive ? (sortDir === 'asc' ? 'desc' : 'asc') : 'asc');
                        setCameraSortMenu(null);
                      }}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-sky-500 border-sky-400 text-neutral-950'
                            : 'border-neutral-600 bg-neutral-900'
                        }`}
                      >
                        {isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span className="text-xs font-medium text-neutral-200 truncate">
                        {item.label}
                      </span>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        data-testid={`camera-sort-${item.key}-asc`}
                        title={`${item.label}: ${item.ascHint}`}
                        onClick={() => {
                          onChangeSort(item.key, 'asc');
                          setCameraSortMenu(null);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border flex items-center gap-0.5 cursor-pointer transition-colors ${
                          isAscActive
                            ? 'bg-sky-500 text-neutral-950 border-sky-400 font-bold'
                            : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-600'
                        }`}
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        data-testid={`camera-sort-${item.key}-desc`}
                        title={`${item.label}: ${item.descHint}`}
                        onClick={() => {
                          onChangeSort(item.key, 'desc');
                          setCameraSortMenu(null);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border flex items-center gap-0.5 cursor-pointer transition-colors ${
                          isDescActive
                            ? 'bg-sky-500 text-neutral-950 border-sky-400 font-bold'
                            : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-600'
                        }`}
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>,
            document.body
          )}

        {pointerDragPill &&
          createPortal(
            <div
              data-testid="internal-drag-pill"
              className="fixed pointer-events-none z-[99999] px-3 py-1.5 rounded-lg border border-[var(--st-accent)] bg-[var(--st-bg-panel)] text-[var(--st-text)] font-mono text-xs font-semibold shadow-2xl"
              style={{
                left: pointerDragPill.x + 14,
                top: pointerDragPill.y + 14,
              }}
            >
              {pointerDragPill.count === 1 ? '1 photo' : `${pointerDragPill.count} photos`}
            </div>,
            document.body
          )}
      </div>
    );
  }
);

VirtualPhotoGrid.displayName = 'VirtualPhotoGrid';
