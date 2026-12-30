import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpZA,
  Ban,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CopyPlus,
  Download,
  Edit2,
  FolderCog,
  Grid,
  GripVertical,
  Hash,
  Layers,
  ListOrdered,
  Plus,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { isPhotoEdited } from '../utils/xmpSidecar';
import {
  Category,
  ExifFacetFilter,
  ExifFacetKey,
  FileTypeFilter,
  FilterMode,
  PhotoAsset,
  ProjectSource,
  RatingFilter,
  TagSortBy,
  TagSortDir,
} from '../types/studio';
import {
  CATEGORY_COLOR_PALETTE,
  getCategoryQuickKey,
  rankCategoriesForQuickViews,
  sortCategoriesForDisplay,
} from '../utils/cullingLogic';
import {
  buildExifFacetBuckets,
  buildRatingCounts,
  EXIF_SUB_SORT_KEYS,
} from '../utils/exifAndRating';
import { computeFileTypeCounts } from '../utils/releasePolish';
import {
  clearActiveDraggedPhotoIds,
  decodeDraggedPhotoIds,
  getActiveDraggedPhotoIds,
  hasPhotoDragPayload,
} from '../utils/gridSelectionAndDrag';
import { ResizeHandle } from './ResizeHandle';
import { TagAvatar } from './TagAvatar';
import { FolderTreePanel } from './FolderTreePanel';
import { SlidingIndicator } from './SlidingIndicator';

export interface ProjectTagSource {
  id: string;
  name: string;
  categories: Category[];
}

interface CategorySidebarProps {
  collapsed: boolean;
  width: number;
  quickViewsHeight: number;
  onResizeQuickViews: (deltaPx: number) => void;
  onResetQuickViewsHeight: () => void;
  onToggleCollapse: () => void;
  categories: Category[];
  photos: PhotoAsset[];
  otherProjectsWithTags: ProjectTagSource[];
  onCopyTagsFromProject: (sourceProjectId: string) => void;
  filterMode: FilterMode;
  onSelectFilterMode: (mode: FilterMode) => void;
  selectedCategoryIds: string[];
  excludedCategoryIds?: string[];
  onToggleSelectCategoryFilter: (categoryId: string) => void;
  onSelectQuickViewTag: (categoryId: string) => void;
  onToggleExcludeCategoryFilter?: (categoryId: string) => void;
  onClearCategoryFilter: () => void;
  ratingFilter?: RatingFilter;
  onChangeRatingFilter?: (next: RatingFilter) => void;
  exifFacetFilter?: ExifFacetFilter;
  onChangeExifFacetFilter?: (next: ExifFacetFilter) => void;
  fileTypeFilter?: FileTypeFilter;
  onChangeFileTypeFilter?: (next: FileTypeFilter) => void;
  onClearAllFilters?: () => void;
  activeBank: number;
  onCycleBank: () => void;
  onAddCategory: (name: string, color: string) => void;
  onRenameCategory: (id: string, newName: string, newColor: string) => void;
  onDeleteCategory: (id: string) => void;
  onReorderCategories?: (fromIndex: number, toIndex: number) => void;
  onAssignCategoryToCurrentSelection: (categoryId: string) => void;
  onAssignPhotosToCategory?: (photoIds: string[], categoryId: string) => void;
  onDropPhotosToContactSheet?: (photoIds: string[]) => void;
  onDropPhotosToOrganizer?: (photoIds: string[]) => void;
  onOpenContactSheetModal: () => void;
  onOpenOrganizerModal: () => void;
  onOpenExeBuilderModal?: () => void;
  showExeBuilder?: boolean;
  onPurgeRejectedPhotos: () => void;
  onExportSessionJson: () => void;
  onImportSessionJson: (file: File) => void;
  onCategoryContextMenu?: (e: React.MouseEvent, category: Category) => void;
  onQuickViewTagContextMenu?: (e: React.MouseEvent, category: Category) => void;
  onSidebarEmptyContextMenu?: (e: React.MouseEvent) => void;
  sources?: ProjectSource[];
  selectedFolderId?: string | null;
  selectedFolderIds?: string[];
  onSelectFolder?: (sourceId: string | null) => void;
  onSelectFolders?: (sourceIds: string[]) => void;
  onCopyFolders?: (sources: ProjectSource[]) => void;
  includeSubfolders?: boolean;
  onToggleIncludeSubfolders?: () => void;
  offlineSourceIds?: Set<string>;
  unseenSourceIds?: Set<string>;
  pendingNewSubfolders?: string[];
  onAcceptAllNewSubfolders?: () => void;
  onChooseNewSubfolders?: () => void;
  onIgnoreNewSubfolders?: () => void;
  onCreateTagsFromFolders?: () => void;
  onDropPhotosToFolder?: (photoIds: string[], targetSourceId: string, mode: 'move' | 'copy') => void;
  onAddFolderSource?: () => void;
  onAddFilesSource?: () => void;
  onCreateVirtualFolder?: (name: string, parentSourceId?: string) => void;
  onRenameVirtualFolder?: (sourceId: string, newName: string) => void;
  renamingFolderId?: string | null;
  onClearRenamingFolder?: () => void;
  creatingNestedUnderId?: string | null;
  onClearCreatingNested?: () => void;
  onResyncAllSources?: () => void;
  onRelocateSource?: (sourceId: string) => void;
  onFolderContextMenu?: (e: React.MouseEvent, source: ProjectSource, selectedSources?: ProjectSource[]) => void;
  onFolderAreaContextMenu?: (e: React.MouseEvent) => void;
  onMoveFolder?: (draggedId: string, targetParentId: string | null) => void;
  onRenameFolder?: (sourceId: string, newName: string) => void;
  onRequestRenameFolder?: (sourceId: string) => void;
  selectedPhotoIds?: Set<string> | string[];
  onSelectPhotoFromTree?: (
    photoId: string,
    modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  ) => void;
  onPhotoContextMenu?: (e: React.MouseEvent, photo: PhotoAsset) => void;
  removableSourceIds?: Set<string>;
  activeTopTab?: 'catalog' | 'folders';
  onChangeTopTab?: (tab: 'catalog' | 'folders') => void;
}

export const CategorySidebar: React.FC<CategorySidebarProps> = React.memo(({
  collapsed,
  width,
  quickViewsHeight,
  onResizeQuickViews,
  onResetQuickViewsHeight,
  onToggleCollapse,
  categories,
  photos,
  otherProjectsWithTags,
  onCopyTagsFromProject,
  filterMode,
  onSelectFilterMode,
  selectedCategoryIds,
  excludedCategoryIds = [],
  onToggleSelectCategoryFilter,
  onSelectQuickViewTag,
  onToggleExcludeCategoryFilter,
  onClearCategoryFilter,
  ratingFilter = null,
  onChangeRatingFilter,
  exifFacetFilter = null,
  onChangeExifFacetFilter,
  fileTypeFilter = { kind: 'all' },
  onChangeFileTypeFilter,
  onClearAllFilters,
  activeBank,
  onCycleBank,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onReorderCategories,
  onAssignCategoryToCurrentSelection,
  onAssignPhotosToCategory,
  onDropPhotosToContactSheet,
  onDropPhotosToOrganizer,
  onOpenContactSheetModal,
  onOpenOrganizerModal,
  onOpenExeBuilderModal,
  showExeBuilder = true,
  onPurgeRejectedPhotos,
  onExportSessionJson,
  onImportSessionJson,
  onCategoryContextMenu,
  onQuickViewTagContextMenu,
  onSidebarEmptyContextMenu,
  sources = [],
  selectedFolderId = null,
  selectedFolderIds,
  onSelectFolder,
  onSelectFolders,
  onCopyFolders,
  includeSubfolders = true,
  onToggleIncludeSubfolders,
  offlineSourceIds,
  unseenSourceIds,
  pendingNewSubfolders = [],
  onAcceptAllNewSubfolders,
  onChooseNewSubfolders,
  onIgnoreNewSubfolders,
  onCreateTagsFromFolders,
  onDropPhotosToFolder,
  onAddFolderSource,
  onAddFilesSource,
  onCreateVirtualFolder,
  onRenameVirtualFolder,
  renamingFolderId,
  onClearRenamingFolder,
  creatingNestedUnderId,
  onClearCreatingNested,
  onResyncAllSources,
  onRelocateSource,
  onFolderContextMenu,
  onFolderAreaContextMenu,
  onMoveFolder,
  onRenameFolder,
  onRequestRenameFolder,
  selectedPhotoIds,
  onSelectPhotoFromTree,
  onPhotoContextMenu,
  removableSourceIds,
  activeTopTab: controlledTopTab,
  onChangeTopTab,
}) => {
  const [internalTopTab, setInternalTopTab] = useState<'catalog' | 'folders'>('catalog');
  const topTabListRef = useRef<HTMLDivElement>(null);
  const activeTopTab = controlledTopTab ?? internalTopTab;
  const setActiveTopTab = (next: 'catalog' | 'folders') => {
    setInternalTopTab(next);
    onChangeTopTab?.(next);
  };
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLOR_PALETTE[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#F59E0B');
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [photoDropCatId, setPhotoDropCatId] = useState<string | null>(null);
  const [photoDropContactSheet, setPhotoDropContactSheet] = useState(false);
  const [photoDropOrganizer, setPhotoDropOrganizer] = useState(false);
  const [tagSortBy, setTagSortBy] = useState<TagSortBy>('manual');
  const [tagSortDir, setTagSortDir] = useState<TagSortDir>('asc');
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [ratingsExpanded, setRatingsExpanded] = useState(true);
  const [exifExpanded, setExifExpanded] = useState(false);
  const [fileTypeExpanded, setFileTypeExpanded] = useState(true);
  const [rawExtsExpanded, setRawExtsExpanded] = useState(true);
  const [activeExifTab, setActiveExifTab] = useState<ExifFacetKey>('camera');

  const fileTypeCounts = useMemo(() => computeFileTypeCounts(photos.filter((p) => !p.rejected)), [photos]);

  const addTagInputRef = useRef<HTMLInputElement>(null);
  const draggedPhotoCount = getActiveDraggedPhotoIds().length;

  // Compute live counts efficiently in one pass
  const {
    totalNonRejected,
    untaggedCount,
    taggedCount,
    editedCount,
    rejectedCount,
    categoryCounts,
  } = useMemo(() => {
    let nonRejected = 0;
    let untagged = 0;
    let tagged = 0;
    let edited = 0;
    let rejected = 0;
    const counts: Record<string, number> = {};
    for (const c of categories) counts[c.id] = 0;

    for (const p of photos) {
      if (p.rejected) {
        rejected++;
        continue;
      }
      nonRejected++;
      if (isPhotoEdited(p)) edited++;
      if (p.categoryIds.length === 0) {
        untagged++;
      } else {
        tagged++;
        for (const cid of p.categoryIds) {
          counts[cid] = (counts[cid] || 0) + 1;
        }
      }
    }
    return {
      totalNonRejected: nonRejected,
      untaggedCount: untagged,
      taggedCount: tagged,
      editedCount: edited,
      rejectedCount: rejected,
      categoryCounts: counts,
    };
  }, [categories, photos]);

  // Quick Views smart-ranked categories (combination of user view count + photo volume)
  const smartQuickViewCategories = useMemo(
    () => rankCategoriesForQuickViews(categories, categoryCounts),
    [categories, categoryCounts]
  );

  // Single-pass star rating counts (non-rejected photos)
  const ratingCounts = useMemo(() => buildRatingCounts(photos), [photos]);

  // Single-pass detected Camera & 4-way EXIF facet buckets for the selected Quick View tab
  const exifFacetBuckets = useMemo(
    () => buildExifFacetBuckets(photos, activeExifTab),
    [photos, activeExifTab]
  );

  // People & Tags sorted display list (preserves manual array order when switching back to 'manual')
  const displayedCategories = useMemo(
    () => sortCategoriesForDisplay(categories, categoryCounts, tagSortBy, tagSortDir),
    [categories, categoryCounts, tagSortBy, tagSortDir]
  );

  // Map category ID -> original manual index for quick-key badge & drag reordering
  const manualIndexById = useMemo(() => {
    const map = new Map<string, number>();
    categories.forEach((c, i) => map.set(c.id, i));
    return map;
  }, [categories]);

  const selectedCategorySet = useMemo(() => new Set(selectedCategoryIds), [selectedCategoryIds]);
  const excludedCategorySet = useMemo(() => new Set(excludedCategoryIds), [excludedCategoryIds]);

  const totalBanks = Math.max(1, Math.ceil(categories.length / 10));

  const handleSortClick = (mode: TagSortBy) => {
    if (tagSortBy === mode) {
      if (mode === 'manual') {
        setTagSortDir('asc');
      } else {
        setTagSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      }
    } else {
      setTagSortBy(mode);
      setTagSortDir(mode === 'name' || mode === 'manual' ? 'asc' : 'desc');
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) {
      return;
    }
    onAddCategory(trimmed, newCatColor);
    setNewCatName('');
    const nextColor =
      CATEGORY_COLOR_PALETTE[(categories.length + 1) % CATEGORY_COLOR_PALETTE.length];
    setNewCatColor(nextColor);
    // Keep cursor focused for rapid multi-tag entry; App.tsx allows Alt/Esc/Arrows while typing
    addTagInputRef.current?.focus();
  };

  const startEditing = (cat: Category) => {
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditColor(cat.color);
  };

  const commitEdit = (id: string) => {
    if (editName.trim()) {
      onRenameCategory(id, editName.trim(), editColor);
    }
    setEditingId(null);
  };

  if (collapsed) {
    return (
      <aside
        aria-label="Collapsed Category Sidebar"
        className="w-full flex-1 min-h-0 bg-[#0F1012] flex flex-col items-center py-3 justify-between shrink-0 select-none"
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand Category Sidebar"
            title="Expand Sidebar"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <div className="w-6 h-px bg-neutral-800" />
          {categories.slice(0, 9).map((cat, idx) => {
            const qk = getCategoryQuickKey(idx, activeBank);
            return (
              <button
                key={cat.id}
                type="button"
                data-drop-tag-id={cat.id}
                onClick={() => onAssignCategoryToCurrentSelection(cat.id)}
                onDragOver={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    if (photoDropCatId !== cat.id) setPhotoDropCatId(cat.id);
                  }
                }}
                onDragLeave={() => {
                  if (photoDropCatId === cat.id) setPhotoDropCatId(null);
                }}
                onDrop={(e) => {
                  if (!hasPhotoDragPayload(e.dataTransfer)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const ids = decodeDraggedPhotoIds(e.dataTransfer);
                  setPhotoDropCatId(null);
                  clearActiveDraggedPhotoIds();
                  if (ids.length > 0) onAssignPhotosToCategory?.(ids, cat.id);
                }}
                title={`${cat.name} (${categoryCounts[cat.id] || 0} photos) — Click to toggle or drop photos here`}
                aria-label={`Assign ${cat.name}`}
                className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-semibold border transition-colors relative overflow-hidden ${
                  photoDropCatId === cat.id
                    ? 'border-amber-400 ring-2 ring-amber-400/40 scale-105'
                    : 'border-neutral-800 hover:border-neutral-600'
                }`}
                style={{ backgroundColor: `${cat.color}18`, color: cat.color }}
              >
                {cat.avatarUrl ? (
                  <TagAvatar category={cat} size="lg" shape="rounded" className="w-full h-full border-0" />
                ) : (
                  qk || cat.name.slice(0, 1).toUpperCase()
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            data-drop-nav-id="sheet"
            onClick={onOpenContactSheetModal}
            onDragOver={(e) => {
              if (hasPhotoDragPayload(e.dataTransfer)) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                if (!photoDropContactSheet) setPhotoDropContactSheet(true);
              }
            }}
            onDragLeave={() => setPhotoDropContactSheet(false)}
            onDrop={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              const ids = decodeDraggedPhotoIds(e.dataTransfer);
              setPhotoDropContactSheet(false);
              clearActiveDraggedPhotoIds();
              if (ids.length > 0) onDropPhotosToContactSheet?.(ids);
            }}
            aria-label="Open Contact Sheet Generator"
            title="Contact Sheet Generator (Ctrl+Shift+E) — Drop photos to open"
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-amber-400 hover:bg-amber-500/15 transition-colors ${
              photoDropContactSheet ? 'ring-2 ring-amber-400 bg-amber-500/20' : ''
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenOrganizerModal}
            aria-label="Open Automated File Organizer"
            title="Automated File Organizer (Ctrl+Shift+M)"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-sky-400 hover:bg-sky-500/15 transition-colors"
          >
            <FolderCog className="w-4 h-4" />
          </button>
        </div>
      </aside>
    );
  }

  const activeFilterCount = selectedCategoryIds.length + excludedCategoryIds.length;
  const isManualSort = tagSortBy === 'manual' && tagSortDir === 'asc';

  return (
    <aside
      aria-label="Category and People Manager Sidebar"
      data-testid="category-sidebar"
      style={{ width: `${width}px` }}
      className="bg-[#0F1012] flex flex-col flex-1 min-h-0 w-full shrink-0 select-none overflow-hidden"
    >
      {/* Sidebar Header: Compact 2-Tab Segmented Switch (Catalog | Folders) flush under PROJECTS bar */}
      <div className="h-10 px-2 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-1.5 shrink-0">
        <div
          ref={topTabListRef}
          role="tablist"
          aria-label="Sidebar Top Section"
          className="relative flex-1 min-w-0 grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#0F1012] border border-neutral-800/90"
        >
          <SlidingIndicator
            containerRef={topTabListRef}
            activeSelector='[aria-selected="true"]'
            dependencyKey={activeTopTab}
            className="rounded bg-[#1B1D21] border border-neutral-700/70"
          />
          <button
            type="button"
            role="tab"
            aria-selected={activeTopTab === 'catalog'}
            data-testid="sidebar-tab-catalog"
            onClick={() => setActiveTopTab('catalog')}
            className={`relative z-10 h-6 px-2 rounded text-[11px] font-medium st-seg-btn truncate cursor-pointer ${
              activeTopTab === 'catalog'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Catalog
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTopTab === 'folders'}
            data-testid="sidebar-tab-folders"
            onClick={() => setActiveTopTab('folders')}
            className={`relative z-10 h-6 px-2 rounded text-[11px] font-medium st-seg-btn truncate cursor-pointer flex items-center justify-center gap-1 ${
              activeTopTab === 'folders'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <span className="truncate">Folders</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse Category Sidebar"
          title="Collapse Sidebar"
          className="p-1 rounded-md text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80 transition-colors shrink-0 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      {activeTopTab === 'folders' ? (
        <div
          data-testid="folders-top-slot"
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          <FolderTreePanel
            sources={sources}
            photos={photos}
            selectedFolderId={selectedFolderId}
            selectedFolderIds={selectedFolderIds}
            selectedPhotoIds={selectedPhotoIds}
            onSelectFolder={(id) => onSelectFolder?.(id)}
            onSelectFolders={onSelectFolders}
            onSelectPhotoFromTree={onSelectPhotoFromTree}
            onPhotoContextMenu={onPhotoContextMenu}
            onCopyFolders={onCopyFolders}
            includeSubfolders={includeSubfolders}
            onToggleIncludeSubfolders={() => onToggleIncludeSubfolders?.()}
            offlineSourceIds={offlineSourceIds}
            unseenSourceIds={unseenSourceIds}
            removableSourceIds={removableSourceIds}
            pendingNewSubfolders={pendingNewSubfolders}
            onAcceptAllNewSubfolders={onAcceptAllNewSubfolders}
            onChooseNewSubfolders={onChooseNewSubfolders}
            onIgnoreNewSubfolders={onIgnoreNewSubfolders}
            onCreateTagsFromFolders={onCreateTagsFromFolders}
            onDropPhotosToFolder={onDropPhotosToFolder}
            onMoveFolder={onMoveFolder}
            onAddFolderSource={onAddFolderSource}
            onAddFilesSource={onAddFilesSource}
            onCreateVirtualFolder={onCreateVirtualFolder}
            onRenameVirtualFolder={onRenameVirtualFolder}
            onRenameFolder={onRenameFolder}
            renamingFolderId={renamingFolderId}
            onRequestRenameFolder={onRequestRenameFolder}
            onClearRenamingFolder={onClearRenamingFolder}
            creatingNestedUnderId={creatingNestedUnderId}
            onClearCreatingNested={onClearCreatingNested}
            onResyncAllSources={onResyncAllSources}
            onRelocateSource={onRelocateSource}
            onFolderContextMenu={onFolderContextMenu}
            onFolderAreaContextMenu={onFolderAreaContextMenu}
          />
        </div>
      ) : (
        <>
      {/* Resizable & Scrollable Quick Views Section (System Filters + Smart-Ranked Tags) */}
      <div
        data-testid="quick-views-panel"
        style={{ height: `${Math.min(quickViewsHeight, 260)}px`, contain: 'layout style paint' }}
        className="flex flex-col shrink-0 min-h-[110px] overflow-hidden"
      >
        <div className="px-3.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 flex items-center justify-between shrink-0 gap-1.5">
          <span className="truncate">Quick Views</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {(ratingFilter || exifFacetFilter || selectedCategoryIds.length > 0 || excludedCategoryIds.length > 0) &&
              onClearAllFilters && (
                <button
                  type="button"
                  data-testid="quick-views-clear-all"
                  onClick={onClearAllFilters}
                  className="text-[10px] font-medium text-neutral-200 hover:text-white hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
              {photos.length} total
            </span>
          </div>
        </div>

        <div
          data-testid="quick-views-scroll"
          className="flex-1 overflow-y-auto px-2.5 pb-2 space-y-0.5"
        >
          {(
            [
              { id: 'all', label: 'All Photos', count: totalNonRejected },
              { id: 'untagged', label: 'Untagged Only', count: untaggedCount },
              { id: 'tagged', label: 'Tagged', count: taggedCount },
              { id: 'edited', label: 'Edited', count: editedCount },
              { id: 'rejected', label: 'Rejected (X)', count: rejectedCount },
            ] as Array<{ id: FilterMode; label: string; count: number }>
          ).map((item) => {
            const isActive =
              filterMode === item.id &&
              selectedCategoryIds.length === 0 &&
              excludedCategoryIds.length === 0 &&
              !ratingFilter &&
              !exifFacetFilter;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectFilterMode(item.id);
                  if (selectedCategoryIds.length > 0 || excludedCategoryIds.length > 0) {
                    onClearCategoryFilter();
                  }
                  if (ratingFilter) onChangeRatingFilter?.(null);
                  if (exifFacetFilter) onChangeExifFacetFilter?.(null);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-neutral-800/90 text-white border border-neutral-700/80'
                    : 'text-neutral-400 hover:bg-neutral-800/50 hover:text-neutral-100 border border-transparent'
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    isActive ? 'text-white font-semibold' : 'text-neutral-400'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}

          {rejectedCount > 0 && (
            <button
              type="button"
              onClick={onPurgeRejectedPhotos}
              className="w-full mt-1 flex items-center justify-between px-2.5 py-1 rounded-md text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                Delete Rejected
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums">
                {rejectedCount}
              </span>
            </button>
          )}

          {/* Smart-Ranked Dynamic Tags inside Quick Views */}
          {smartQuickViewCategories.length > 0 && (
            <div className="pt-1.5 mt-1.5 border-t border-neutral-800/70 space-y-0.5">
              {smartQuickViewCategories.map((cat) => {
                const isSelected =
                  selectedCategoryIds.length === 1 && selectedCategoryIds[0] === cat.id;
                const count = categoryCounts[cat.id] || 0;
                return (
                  <button
                    key={`qv_${cat.id}`}
                    type="button"
                    data-drop-tag-id={cat.id}
                    data-testid={`quick-view-tag-${cat.id}`}
                    data-drop-active={photoDropCatId === `qv_${cat.id}` ? 'true' : 'false'}
                    onClick={() => onSelectQuickViewTag(cat.id)}
                    onDragOver={(e) => {
                      if (hasPhotoDragPayload(e.dataTransfer)) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        if (photoDropCatId !== `qv_${cat.id}`) {
                          setPhotoDropCatId(`qv_${cat.id}`);
                        }
                      }
                    }}
                    onDragLeave={() => {
                      if (photoDropCatId === `qv_${cat.id}`) setPhotoDropCatId(null);
                    }}
                    onDrop={(e) => {
                      if (!hasPhotoDragPayload(e.dataTransfer)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const ids = decodeDraggedPhotoIds(e.dataTransfer);
                      setPhotoDropCatId(null);
                      clearActiveDraggedPhotoIds();
                      if (ids.length > 0) onAssignPhotosToCategory?.(ids, cat.id);
                    }}
                    onContextMenu={(e) => {
                      if (onQuickViewTagContextMenu) {
                        e.preventDefault();
                        e.stopPropagation();
                        onQuickViewTagContextMenu(e, cat);
                      }
                    }}
                    title={`${cat.name} · ${count} photos · ${cat.viewCount || 0} views — Drop photos here to tag`}
                    className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      photoDropCatId === `qv_${cat.id}`
                        ? 'bg-white/15 text-white border border-white/50 ring-1 ring-white/25'
                        : isSelected
                        ? 'bg-neutral-800/90 text-white border border-neutral-600/80'
                        : 'text-neutral-300 hover:bg-neutral-800/55 hover:text-white border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <TagAvatar category={cat} size="sm" shape="rounded" />
                      <span className="truncate">{cat.name}</span>
                    </span>
                    <span
                      className={`font-mono text-xs tabular-nums shrink-0 pl-2 ${
                        photoDropCatId === `qv_${cat.id}` || isSelected
                          ? 'text-white font-semibold'
                          : 'text-neutral-400'
                      }`}
                    >
                      {photoDropCatId === `qv_${cat.id}` && draggedPhotoCount > 0
                        ? `+${draggedPhotoCount}`
                        : count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

        </div>
      </div>

      {/* Vertical Draggable Divider between Quick Views and Standalone Filter Groups / People & Tags */}
      <ResizeHandle
        direction="vertical"
        testId="resize-quickviews-divider"
        ariaLabel="Resize Quick Views height"
        onDragDelta={onResizeQuickViews}
        onReset={onResetQuickViewsHeight}
      />

      {/* Standalone Collapsible File Type Group (All Files / JPEG / expandable RAW extensions) */}
      {onChangeFileTypeFilter && (
        <div
          data-testid="quick-views-file-type"
          className="px-3 py-2 border-b border-neutral-800/70 shrink-0"
        >
          <button
            type="button"
            onClick={() => setFileTypeExpanded((e) => !e)}
            aria-expanded={fileTypeExpanded}
            className="w-full flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-neutral-500 hover:text-neutral-200 cursor-pointer st-seg-btn"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <ChevronRight
                data-open={fileTypeExpanded ? 'true' : 'false'}
                className="w-3 h-3 shrink-0 st-chevron"
              />
              <Layers className="w-3 h-3 text-neutral-400 shrink-0" />
              <span className="truncate">File Type</span>
            </span>
            {fileTypeFilter.kind !== 'all' && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--st-accent)] shrink-0" />
            )}
          </button>

          <div className="st-collapse" data-open={fileTypeExpanded ? 'true' : 'false'}>
            <div className="st-collapse-inner">
              <div className="pt-1.5 space-y-0.5">
                <button
                  type="button"
                  data-testid="file-type-filter-all"
                  onClick={() => onChangeFileTypeFilter({ kind: 'all' })}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    fileTypeFilter.kind === 'all'
                      ? 'bg-neutral-800/90 text-white border border-neutral-700/80'
                      : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border border-transparent'
                  }`}
                >
                  <span className="truncate">All Files</span>
                  <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.all}</span>
                </button>

                <button
                  type="button"
                  data-testid="file-type-filter-jpeg"
                  onClick={() =>
                    onChangeFileTypeFilter(
                      fileTypeFilter.kind === 'jpeg' ? { kind: 'all' } : { kind: 'jpeg' }
                    )
                  }
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    fileTypeFilter.kind === 'jpeg'
                      ? 'bg-white/15 text-white border border-white/40'
                      : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border border-transparent'
                  }`}
                >
                  <span className="truncate">JPEG</span>
                  <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.jpeg}</span>
                </button>

                <div className="space-y-0.5">
                  <div
                    className={`flex items-center rounded-md border transition-colors ${
                      fileTypeFilter.kind === 'raw' && !fileTypeFilter.ext
                        ? 'bg-white/15 text-white border-white/40'
                        : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border-transparent'
                    }`}
                  >
                    {fileTypeCounts.rawByExt.length > 0 && (
                      <button
                        type="button"
                        aria-label={rawExtsExpanded ? 'Collapse RAW formats' : 'Expand RAW formats'}
                        onClick={() => setRawExtsExpanded((v) => !v)}
                        className="pl-1.5 pr-0.5 py-1 text-neutral-500 hover:text-neutral-200 cursor-pointer"
                      >
                        <ChevronRight
                          data-open={rawExtsExpanded ? 'true' : 'false'}
                          className="w-3 h-3 st-chevron"
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="file-type-filter-raw"
                      onClick={() =>
                        onChangeFileTypeFilter(
                          fileTypeFilter.kind === 'raw' && !fileTypeFilter.ext
                            ? { kind: 'all' }
                            : { kind: 'raw' }
                        )
                      }
                      className={`flex-1 min-w-0 flex items-center justify-between py-1 pr-2 text-xs font-medium cursor-pointer ${
                        fileTypeCounts.rawByExt.length > 0 ? 'pl-0.5' : 'pl-2'
                      }`}
                    >
                      <span className="truncate">RAW</span>
                      <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.rawTotal}</span>
                    </button>
                  </div>

                  {rawExtsExpanded && fileTypeCounts.rawByExt.length > 0 && (
                    <div className="pl-4 space-y-0.5">
                      {fileTypeCounts.rawByExt.map(({ ext, count }) => {
                        const isExtActive =
                          fileTypeFilter.kind === 'raw' && fileTypeFilter.ext === ext;
                        return (
                          <button
                            key={ext}
                            type="button"
                            data-testid={`file-type-filter-raw-${ext}`}
                            onClick={() =>
                              onChangeFileTypeFilter(
                                isExtActive ? { kind: 'all' } : { kind: 'raw', ext }
                              )
                            }
                            className={`w-full flex items-center justify-between px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                              isExtActive
                                ? 'bg-[var(--st-accent)]/20 text-[var(--st-accent-text)] border border-[var(--st-accent)]/50 font-semibold'
                                : 'text-neutral-400 hover:bg-neutral-800/50 hover:text-neutral-200 border border-transparent'
                            }`}
                          >
                            <span className="truncate">.{ext}</span>
                            <span className="tabular-nums">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Collapsible Ratings Group (compact horizontal 1★–5★ + Unrated row) */}
      {onChangeRatingFilter && (
        <div
          data-testid="quick-views-ratings"
          className="px-3 py-2 border-b border-neutral-800/70 shrink-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => setRatingsExpanded((e) => !e)}
              aria-expanded={ratingsExpanded}
              className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 hover:text-neutral-200 cursor-pointer st-seg-btn"
            >
              <ChevronRight
                data-open={ratingsExpanded ? 'true' : 'false'}
                className="w-3 h-3 shrink-0 st-chevron"
              />
              <Star className="w-3 h-3 text-neutral-400 shrink-0" />
              <span>Ratings</span>
              {ratingFilter && (
                <span className="w-1.5 h-1.5 rounded-full bg-white/80 shrink-0" />
              )}
            </button>
            <span className="text-[9.5px] font-mono text-neutral-500">
              {ratingFilter === 'unrated'
                ? 'Unrated'
                : ratingFilter
                  ? `${ratingFilter.stars}★${ratingFilter.mode === 'gte' ? '+' : ''}`
                  : 'Click: = / + / off'}
            </span>
          </div>

          <div className="st-collapse" data-open={ratingsExpanded ? 'true' : 'false'}>
            <div className="st-collapse-inner">
            <div className="flex items-center gap-1 pt-1.5">
              {[1, 2, 3, 4, 5].map((stars) => {
                const activeMode =
                  ratingFilter !== null &&
                  ratingFilter !== 'unrated' &&
                  ratingFilter.stars === stars
                    ? ratingFilter.mode
                    : null;
                const exactCount = ratingCounts.exact[stars] || 0;
                const gteCount = ratingCounts.atLeast[stars] || 0;
                return (
                  <button
                    key={`rate_${stars}`}
                    type="button"
                    data-testid={`quick-view-rating-${stars}`}
                    data-mode={activeMode || 'off'}
                    onClick={() => {
                      const next =
                        !ratingFilter || ratingFilter === 'unrated' || ratingFilter.stars !== stars
                          ? { stars, mode: 'eq' as const }
                          : ratingFilter.mode === 'eq'
                            ? { stars, mode: 'gte' as const }
                            : null;
                      if (next) onSelectFilterMode('all');
                      onChangeRatingFilter(next);
                    }}
                    title={
                      activeMode === 'eq'
                        ? `Exact ${stars}★ (${exactCount} photos) — click again for ${stars}★+`
                        : activeMode === 'gte'
                          ? `${stars}★ or higher (${gteCount} photos) — click again to clear`
                          : `Click for exact ${stars}★ (${exactCount}) · twice for ${stars}★+ (${gteCount})`
                    }
                    className={`flex-1 min-w-0 h-6 rounded-md border text-[10px] font-mono tabular-nums flex items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                      activeMode === 'gte'
                        ? 'bg-[var(--st-accent)]/20 border-[var(--st-accent)]/70 text-[var(--st-accent-text)] font-semibold'
                        : activeMode === 'eq'
                          ? 'bg-white/15 border-white/45 text-white font-semibold'
                          : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                    }`}
                  >
                    <span>{stars}</span>
                    <Star
                      className={`w-2.5 h-2.5 shrink-0 ${
                        activeMode === 'gte'
                          ? 'text-[var(--st-accent)] fill-[var(--st-accent)]'
                          : activeMode === 'eq'
                            ? 'text-white fill-white'
                            : 'text-neutral-500'
                      }`}
                    />
                    {activeMode === 'gte' && <span className="text-[9px] leading-none">+</span>}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid="quick-view-rating-unrated"
                onClick={() => {
                  if (ratingFilter === 'unrated') {
                    onChangeRatingFilter(null);
                  } else {
                    onSelectFilterMode('all');
                    onChangeRatingFilter('unrated');
                  }
                }}
                title={`Unrated (${ratingCounts.unrated} photos)`}
                className={`h-6 px-1.5 rounded-md border text-[10px] font-medium shrink-0 transition-colors cursor-pointer ${
                  ratingFilter === 'unrated'
                    ? 'bg-white/15 border-white/45 text-white font-semibold'
                    : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                }`}
              >
                None
              </button>
            </div>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Collapsible Camera & EXIF Group (collapsed by default) */}
      {onChangeExifFacetFilter && (
        <div
          data-testid="quick-views-camera-exif"
          className="px-3 py-2 border-b border-neutral-800/70 shrink-0"
        >
          <button
            type="button"
            onClick={() => setExifExpanded((e) => !e)}
            aria-expanded={exifExpanded}
            className="w-full flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-neutral-500 hover:text-neutral-200 cursor-pointer st-seg-btn"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <ChevronRight
                data-open={exifExpanded ? 'true' : 'false'}
                className="w-3 h-3 shrink-0 st-chevron"
              />
              <Camera className="w-3 h-3 text-neutral-400 shrink-0" />
              <span className="truncate">Camera &amp; EXIF</span>
            </span>
            {exifFacetFilter && (
              <span className="w-1.5 h-1.5 rounded-full bg-white/80 shrink-0" />
            )}
          </button>

          <div className="st-collapse" data-open={exifExpanded ? 'true' : 'false'}>
            <div className="st-collapse-inner">
            <div className="space-y-1.5 pt-1.5">
              <div
                role="tablist"
                aria-label="Camera and exposure facets"
                className="grid grid-cols-5 gap-0.5 bg-[#141518] p-0.5 rounded-lg border border-neutral-800/80"
              >
                {EXIF_SUB_SORT_KEYS.map((tab) => {
                  const isTabActive = activeExifTab === tab.key;
                  const hasFilterOnTab = exifFacetFilter?.key === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={isTabActive}
                      data-testid={`exif-tab-${tab.key}`}
                      onClick={() => setActiveExifTab(tab.key)}
                      title={tab.label}
                      className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors relative cursor-pointer ${
                        isTabActive
                          ? 'bg-neutral-800 text-white'
                          : hasFilterOnTab
                          ? 'text-neutral-200 hover:bg-neutral-900'
                          : 'text-neutral-500 hover:text-neutral-200'
                      }`}
                    >
                      {tab.shortLabel}
                      {hasFilterOnTab && !isTabActive && (
                        <span className="absolute top-0.5 right-0.5 w-1 h-1 rounded-full bg-white/80" />
                      )}
                    </button>
                  );
                })}
              </div>

              {exifFacetBuckets.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-neutral-500">
                  No EXIF values detected
                </div>
              ) : (
                <div className="max-h-32 overflow-y-auto space-y-0.5">
                  {exifFacetBuckets.map((bucket) => {
                    const isActive =
                      exifFacetFilter?.key === activeExifTab &&
                      exifFacetFilter.value === bucket.value;
                    return (
                      <button
                        key={`${activeExifTab}_${bucket.value}`}
                        type="button"
                        data-testid={`exif-bucket-${activeExifTab}`}
                        onClick={() => {
                          if (isActive) {
                            onChangeExifFacetFilter(null);
                          } else {
                            onSelectFilterMode('all');
                            onChangeExifFacetFilter({
                              key: activeExifTab,
                              value: bucket.value,
                            });
                          }
                        }}
                        title={`Filter by ${bucket.value} (${bucket.count} photos)`}
                        className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-white/15 text-white border border-white/40'
                            : 'text-neutral-300 hover:bg-neutral-800/70 hover:text-white border border-transparent'
                        }`}
                      >
                        <span className="truncate font-mono text-[11px]">{bucket.value}</span>
                        <span
                          className={`font-mono text-xs tabular-nums shrink-0 pl-2 ${
                            isActive ? 'text-white font-semibold' : 'text-neutral-400'
                          }`}
                        >
                          {bucket.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}

      {/* People & Tags Section — Exclusive to Catalog mode */}
      {activeTopTab !== 'folders' && (
      <>
      {/* People & Tags Header + Icon-Only Sort Controls + Copy Tags */}
      <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between gap-1.5 shrink-0 relative">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 truncate">
            People &amp; Tags
          </span>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onClearCategoryFilter}
              className="text-[10px] text-amber-400 hover:underline font-medium shrink-0 cursor-pointer"
            >
              ({activeFilterCount})
            </button>
          )}
        </div>

        {/* Icon-Only Sort Controls (Manual / Name / Date Added / Photo Count) + Copy Tags Icon */}
        <div
          role="group"
          aria-label="Sort tags"
          data-testid="tag-sort-icon-bar"
          className="flex items-center gap-0.5 shrink-0"
        >
          <button
            type="button"
            data-testid="sort-tags-manual"
            onClick={() => handleSortClick('manual')}
            aria-label="Manual drag order"
            title="Manual drag order"
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'manual'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="sort-tags-name"
            onClick={() => handleSortClick('name')}
            aria-label="Sort tags by name"
            title={`Sort by name (${
              tagSortBy === 'name' && tagSortDir === 'desc' ? 'Z → A' : 'A → Z'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'name'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            {tagSortBy === 'name' && tagSortDir === 'desc' ? (
              <ArrowUpZA className="w-3.5 h-3.5" />
            ) : (
              <ArrowDownAZ className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            data-testid="sort-tags-date"
            onClick={() => handleSortClick('createdAt')}
            aria-label="Sort tags by date added"
            title={`Sort by date added (${
              tagSortBy === 'createdAt' && tagSortDir === 'asc' ? 'Oldest first' : 'Newest first'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'createdAt'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="sort-tags-count"
            onClick={() => handleSortClick('count')}
            aria-label="Sort tags by photo count"
            title={`Sort by photo count (${
              tagSortBy === 'count' && tagSortDir === 'asc' ? 'Fewest first' : 'Most photos first'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'count'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <Hash className="w-3.5 h-3.5" />
          </button>

          {otherProjectsWithTags.length > 0 && (
            <button
              type="button"
              data-testid="copy-tags-menu-btn"
              onClick={() => setCopyMenuOpen((o) => !o)}
              aria-label="Copy tags from another project"
              title="Copy tags from another project"
              className={`p-1 rounded transition-colors ml-0.5 ${
                copyMenuOpen
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-neutral-500 hover:text-sky-300 hover:bg-neutral-800/80'
              }`}
            >
              <CopyPlus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Inline Copy-Tags-From-Project Popover */}
        {copyMenuOpen && otherProjectsWithTags.length > 0 && (
          <div
            data-testid="copy-tags-dropdown"
            className="absolute right-3 top-9 z-30 w-56 rounded-lg bg-[#1B1D21] border border-neutral-700/80 shadow-xl p-1.5 space-y-1"
          >
            <div className="px-2 py-1 text-[10px] font-semibold text-neutral-400 uppercase tracking-wider">
              Copy Tags From Project
            </div>
            {otherProjectsWithTags.map((src) => (
              <button
                key={src.id}
                type="button"
                data-testid={`copy-tags-from-${src.id}`}
                onClick={() => {
                  onCopyTagsFromProject(src.id);
                  setCopyMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-left text-xs text-neutral-200 hover:bg-amber-500/15 hover:text-amber-300 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="truncate">{src.name}</span>
                <span className="font-mono text-[10px] text-neutral-400 shrink-0 tabular-nums">
                  {src.categories.length}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Horizontal People & Tags Face Avatar Quick Strip (matching Stage 2 Image 1) */}
      <div
        data-testid="people-avatar-strip"
        className="px-3 pb-2 flex items-center gap-1.5 overflow-x-auto shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {displayedCategories.slice(0, 8).map((cat) => {
          const isChecked = selectedCategorySet.has(cat.id);
          const count = categoryCounts[cat.id] || 0;
          return (
            <button
              key={`strip_${cat.id}`}
              type="button"
              data-testid={`people-strip-avatar-${cat.id}`}
              onClick={() => onAssignCategoryToCurrentSelection(cat.id)}
              onContextMenu={(e) => {
                if (onCategoryContextMenu) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCategoryContextMenu(e, cat);
                }
              }}
              data-drop-tag-id={cat.id}
              onDragOver={(e) => {
                if (hasPhotoDragPayload(e.dataTransfer)) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                  if (photoDropCatId !== `strip_${cat.id}`) setPhotoDropCatId(`strip_${cat.id}`);
                }
              }}
              onDragLeave={() => {
                if (photoDropCatId === `strip_${cat.id}`) setPhotoDropCatId(null);
              }}
              onDrop={(e) => {
                if (!hasPhotoDragPayload(e.dataTransfer)) return;
                e.preventDefault();
                e.stopPropagation();
                const ids = decodeDraggedPhotoIds(e.dataTransfer);
                setPhotoDropCatId(null);
                clearActiveDraggedPhotoIds();
                if (ids.length > 0) onAssignPhotosToCategory?.(ids, cat.id);
              }}
              title={`${cat.name} (${count}) — Click to toggle on selected photo(s) · Right-click to crop face`}
              className={`relative rounded-md p-0.5 transition-all shrink-0 cursor-pointer border ${
                photoDropCatId === `strip_${cat.id}`
                  ? 'border-amber-400 ring-2 ring-amber-400/50 scale-105'
                  : isChecked
                  ? 'border-amber-400 ring-1 ring-amber-400/40 bg-amber-500/10'
                  : 'border-transparent hover:border-neutral-600'
              }`}
            >
              <TagAvatar category={cat} size="lg" shape="rounded" />
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => addTagInputRef.current?.focus()}
          title="Add a new person or tag"
          aria-label="Focus new tag input"
          className="w-8 h-8 rounded-md bg-[#141518] hover:bg-neutral-800 border border-dashed border-neutral-700 hover:border-amber-400/60 text-neutral-400 hover:text-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Add Category Form */}
      <form onSubmit={handleCreate} className="px-3 pb-2.5 border-b border-neutral-800/70 shrink-0">
        <div className="flex items-center gap-1.5">
          <input
            type="color"
            aria-label="New category color"
            value={newCatColor}
            onChange={(e) => setNewCatColor(e.target.value)}
            className="w-7 h-8 rounded bg-neutral-900 border border-neutral-700 cursor-pointer shrink-0 p-0.5"
          />
          <input
            ref={addTagInputRef}
            type="text"
            data-testid="sidebar-add-tag-input"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.currentTarget.blur();
              }
            }}
            placeholder="Add person or tag..."
            aria-label="New person or category name"
            className="w-full h-7 px-2.5 text-xs bg-[#141518] border border-neutral-800 rounded-md text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-amber-500/70"
          />
          <button
            type="submit"
            aria-label="Add category"
            className="h-7 px-2 bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-neutral-100 font-semibold text-xs rounded-md transition-colors flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        {totalBanks > 1 && (
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[10px] text-neutral-500">Quick-key bank</span>
            <button
              type="button"
              onClick={onCycleBank}
              title="Press Tab to switch quick-key bank (1..0)"
              className="px-1.5 py-0.5 text-[10px] font-mono bg-neutral-900 hover:bg-neutral-800 text-neutral-300 rounded border border-neutral-800 transition-colors"
            >
              Bank {activeBank + 1}/{totalBanks} (Tab)
            </button>
          </div>
        )}
      </form>

      {/* Scrollable Categories List */}
      <div
        onContextMenu={(e) => {
          if (onSidebarEmptyContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onSidebarEmptyContextMenu(e);
          }
        }}
        onDragOver={(e) => {
          if (draggedIdx !== null) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(e) => {
          if (draggedIdx !== null) {
            e.preventDefault();
            e.stopPropagation();
            if (dragOverIdx !== null && draggedIdx !== dragOverIdx) {
              onReorderCategories?.(draggedIdx, dragOverIdx);
            }
            setDraggedIdx(null);
            setDragOverIdx(null);
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1"
      >
        {categories.length === 0 ? (
          <div
            data-testid="empty-categories-state"
            className="px-3 py-6 text-center space-y-2.5"
          >
            <p className="text-xs text-neutral-400">
              No tags yet. Type above or press{' '}
              <kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-700 font-mono text-[10px] text-amber-300">
                Alt+Ctrl
              </kbd>{' '}
              to create one.
            </p>
            {otherProjectsWithTags.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <div className="text-[11px] text-neutral-500">Or copy tags from another project:</div>
                <div className="flex flex-col gap-1">
                  {otherProjectsWithTags.map((src) => (
                    <button
                      key={`empty_copy_${src.id}`}
                      type="button"
                      data-testid={`empty-copy-tags-from-${src.id}`}
                      onClick={() => onCopyTagsFromProject(src.id)}
                      className="w-full px-2.5 py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 hover:border-amber-500/50 text-xs text-amber-300 font-medium flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <CopyPlus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{src.name}</span>
                      </span>
                      <span className="font-mono text-[10px] text-neutral-400 shrink-0 tabular-nums">
                        {src.categories.length}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          displayedCategories.map((cat, displayIdx) => {
            const manualIdx = manualIndexById.get(cat.id) ?? displayIdx;
            const quickKey = getCategoryQuickKey(manualIdx, activeBank);
            const isChecked = selectedCategorySet.has(cat.id);
            const isExcluded = excludedCategorySet.has(cat.id);
            const count = categoryCounts[cat.id] || 0;
            const isEditing = editingId === cat.id;

            if (isEditing) {
              return (
                <div
                  key={cat.id}
                  className="p-2 rounded-md bg-neutral-800/90 border border-neutral-700 space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label={`Color for ${cat.name}`}
                      value={editColor}
                      onChange={(e) => setEditColor(e.target.value)}
                      className="w-6 h-7 rounded bg-neutral-900 border border-neutral-700 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label={`Edit name for ${cat.name}`}
                      className="w-full h-7 px-2 text-xs bg-neutral-900 border border-neutral-700 rounded text-white focus:outline-none focus:border-amber-500"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit(cat.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-2 py-1 text-[11px] text-neutral-400 hover:text-white rounded"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => commitEdit(cat.id)}
                      className="px-2.5 py-1 text-[11px] bg-amber-500 text-neutral-950 font-semibold rounded flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" /> Save
                    </button>
                  </div>
                </div>
              );
            }

            const isDragOver =
              dragOverIdx === manualIdx && draggedIdx !== null && draggedIdx !== manualIdx;
            const isPhotoDropTarget = photoDropCatId === cat.id;
            const isBeingDragged = draggedIdx === manualIdx;

            return (
              <div
                key={cat.id}
                data-testid={`category-row-${displayIdx}`}
                data-category-id={cat.id}
                data-drop-tag-id={cat.id}
                data-drop-active={isPhotoDropTarget ? 'true' : 'false'}
                draggable={isManualSort}
                onContextMenu={(e) => {
                  if (onCategoryContextMenu) {
                    e.preventDefault();
                    e.stopPropagation();
                    onCategoryContextMenu(e, cat);
                  }
                }}
                onDragStart={(e) => {
                  if (!isManualSort) return;
                  e.stopPropagation();
                  setDraggedIdx(manualIdx);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('application/x-luminance-category', String(manualIdx));
                  e.dataTransfer.setData('text/plain', String(manualIdx));
                }}
                onDragOver={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    if (photoDropCatId !== cat.id) setPhotoDropCatId(cat.id);
                    return;
                  }
                  if (!isManualSort) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverIdx !== manualIdx) {
                    setDragOverIdx(manualIdx);
                  }
                }}
                onDragLeave={() => {
                  if (photoDropCatId === cat.id) setPhotoDropCatId(null);
                }}
                onDrop={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    const ids = decodeDraggedPhotoIds(e.dataTransfer);
                    setPhotoDropCatId(null);
                    clearActiveDraggedPhotoIds();
                    if (ids.length > 0) {
                      onAssignPhotosToCategory?.(ids, cat.id);
                    }
                    return;
                  }
                  if (!isManualSort) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rawFrom =
                    e.dataTransfer.getData('application/x-luminance-category') ||
                    e.dataTransfer.getData('text/plain');
                  const from =
                    draggedIdx !== null
                      ? draggedIdx
                      : rawFrom !== ''
                      ? Number(rawFrom)
                      : -1;
                  if (!Number.isNaN(from) && from >= 0 && from !== manualIdx) {
                    onReorderCategories?.(from, manualIdx);
                  }
                  setDraggedIdx(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={(e) => {
                  e.stopPropagation();
                  setDraggedIdx(null);
                  setDragOverIdx(null);
                  setPhotoDropCatId(null);
                }}
                className={`group flex items-center justify-between px-2 py-1.5 rounded-lg border transition-colors ${
                  isPhotoDropTarget || isDragOver
                    ? 'bg-amber-500/15 border-amber-400/70 ring-1 ring-amber-400/40'
                    : isBeingDragged
                    ? 'opacity-45 border-dashed border-amber-500/60 bg-[#141518]'
                    : isExcluded
                    ? 'bg-rose-950/25 border-rose-500/40 text-rose-200'
                    : isChecked
                    ? 'bg-neutral-800/80 border-amber-500/35 text-white'
                    : 'bg-transparent hover:bg-[#141518] border-transparent hover:border-neutral-800/80 text-neutral-200'
                }`}
              >
                {/* Drag Handle + Multi-Select Filter Checkbox + Exclude Toggle + Category Name */}
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span
                    data-testid={`category-drag-handle-${displayIdx}`}
                    title={
                      isManualSort
                        ? 'Drag to reorder tag priority & quick-key'
                        : 'Switch to Manual Order icon to drag-reorder'
                    }
                    className={`shrink-0 flex items-center ${
                      isManualSort
                        ? 'text-neutral-600 group-hover:text-amber-400 cursor-grab active:cursor-grabbing'
                        : 'text-neutral-800 cursor-default'
                    }`}
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </span>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleSelectCategoryFilter(cat.id)}
                    aria-label={`Filter or export ${cat.name}`}
                    title="Include category in filter or batch export"
                    className="w-3.5 h-3.5 rounded border-neutral-600 bg-neutral-900 text-amber-500 focus:ring-amber-500/40 cursor-pointer shrink-0"
                  />
                  {onToggleExcludeCategoryFilter && (
                    <button
                      type="button"
                      data-testid={`exclude-category-${cat.id}`}
                      aria-label={`Exclude ${cat.name}`}
                      onClick={() => onToggleExcludeCategoryFilter(cat.id)}
                      title={
                        isExcluded
                          ? `Stop excluding "${cat.name}"`
                          : `Exclude photos tagged with "${cat.name}" from view`
                      }
                      className={`p-0.5 rounded border transition-colors shrink-0 ${
                        isExcluded
                          ? 'bg-rose-500/25 border-rose-500/60 text-rose-300'
                          : 'bg-neutral-950/70 border-neutral-800 text-neutral-500 hover:text-rose-400 hover:border-rose-500/40'
                      }`}
                    >
                      <Ban className="w-3 h-3" />
                    </button>
                  )}
                  <TagAvatar category={cat} size="md" shape="rounded" />
                  <button
                    type="button"
                    onClick={() => onAssignCategoryToCurrentSelection(cat.id)}
                    title={`Toggle "${cat.name}" on selected photo(s)${
                      quickKey ? ` (Alt+${quickKey})` : ''
                    }`}
                    className={`text-xs font-medium truncate text-left hover:text-amber-300 transition-colors flex-1 flex items-center gap-1 ${
                      isExcluded ? 'line-through opacity-80' : ''
                    }`}
                  >
                    <span className="truncate">{cat.name}</span>
                    {isExcluded && (
                      <span className="px-1 py-0.2 rounded text-[9px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 shrink-0">
                        EXCL
                      </span>
                    )}
                  </button>
                </div>

                {/* Right: Quick-key badge, photo count, and edit/delete actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {quickKey !== null && (
                    <span
                      title={`Hold Alt + ${quickKey} to toggle`}
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-neutral-950 text-neutral-400 border border-neutral-800"
                    >
                      Alt+{quickKey}
                    </span>
                  )}
                  <span
                    className={`font-mono text-xs tabular-nums min-w-[1.5rem] text-right ${
                      isPhotoDropTarget ? 'text-amber-200 font-bold' : 'text-neutral-300'
                    }`}
                  >
                    {isPhotoDropTarget && draggedPhotoCount > 0
                      ? `+${draggedPhotoCount}`
                      : count}
                  </span>
                  <div className="hidden group-hover:flex items-center gap-0.5 pl-1">
                    <button
                      type="button"
                      onClick={() => startEditing(cat)}
                      aria-label={`Rename ${cat.name}`}
                      className="p-1 text-neutral-400 hover:text-white rounded"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCategory(cat.id)}
                      aria-label={`Delete ${cat.name}`}
                      className="p-1 text-neutral-400 hover:text-rose-400 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      </>
      )}
      {/* Fixed h-8 footer aligned flush with center workspace bottom EXIF status bar */}
      <div
        data-testid="sidebar-tags-hint"
        className="h-8 px-3.5 border-t border-neutral-800/80 bg-[#0F1012] flex items-center text-[10.5px] text-neutral-500 tabular-nums shrink-0 truncate"
      >
        {activeTopTab === 'folders'
          ? `${sources.length} ${sources.length === 1 ? 'folder' : 'folders'} • ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`
          : `${categories.length} ${categories.length === 1 ? 'tag' : 'tags'} • Alt+Ctrl to add`}
      </div>
    </aside>
  );
});

CategorySidebar.displayName = 'CategorySidebar';
