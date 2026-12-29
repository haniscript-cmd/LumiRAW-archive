import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Tags,
} from 'lucide-react';
import { PhotoAsset, ProjectSource } from '../types/studio';
import {
  computeFolderRangeSelection,
  computeFolderTreeCounts,
  orderSourcesHierarchically,
  resolveSourceDiskPath,
} from '../utils/projectSources';
import {
  clearActiveDraggedPhotoIds,
  decodeDraggedPhotoIds,
  getActiveDraggedPhotoIds,
  hasPhotoDragPayload,
} from '../utils/gridSelectionAndDrag';
import { isElectronEnvironment, tryStartElectronNativeDrag } from '../utils/nativeBridge';

interface FolderTreePanelProps {
  sources: ProjectSource[];
  photos: PhotoAsset[];
  selectedFolderId: string | null;
  selectedFolderIds?: string[];
  onSelectFolder: (sourceId: string | null) => void;
  onSelectFolders?: (sourceIds: string[]) => void;
  onCopyFolders?: (sources: ProjectSource[]) => void;
  includeSubfolders: boolean;
  onToggleIncludeSubfolders: () => void;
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
  onResyncAllSources?: () => void;
  onRelocateSource?: (sourceId: string) => void;
  onFolderContextMenu?: (e: React.MouseEvent, source: ProjectSource, selectedSources: ProjectSource[]) => void;
}

interface TreeNode {
  source: ProjectSource;
  depth: number;
  children: TreeNode[];
}

function buildSourceTree(sources: ProjectSource[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const s of sources) {
    byId.set(s.id, { source: s, depth: 0, children: [] });
  }
  const roots: TreeNode[] = [];
  for (const s of sources) {
    const node = byId.get(s.id)!;
    if (s.parentSourceId && byId.has(s.parentSourceId) && s.parentSourceId !== s.id) {
      byId.get(s.parentSourceId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const assignDepth = (nodes: TreeNode[], depth: number, visited: Set<string>) => {
    for (const n of nodes) {
      if (visited.has(n.source.id)) continue;
      visited.add(n.source.id);
      n.depth = depth;
      assignDepth(n.children, depth + 1, visited);
    }
  };
  assignDepth(roots, 0, new Set());
  return roots;
}

export const FolderTreePanel: React.FC<FolderTreePanelProps> = React.memo(({
  sources,
  photos,
  selectedFolderId,
  selectedFolderIds,
  onSelectFolder,
  onSelectFolders,
  onCopyFolders,
  includeSubfolders,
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
  onResyncAllSources,
  onRelocateSource,
  onFolderContextMenu,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [dropState, setDropState] = useState<{ sourceId: string; mode: 'move' | 'copy' } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const anchorIdRef = useRef<string | null>(null);

  const effectiveSelectedIds = useMemo(() => {
    if (selectedFolderIds && selectedFolderIds.length > 0) return selectedFolderIds;
    if (selectedFolderId) return [selectedFolderId];
    return [];
  }, [selectedFolderIds, selectedFolderId]);

  const selectedSet = useMemo(() => new Set(effectiveSelectedIds), [effectiveSelectedIds]);

  const applySelection = useCallback(
    (nextIds: string[]) => {
      if (onSelectFolders) {
        onSelectFolders(nextIds);
      } else {
        onSelectFolder(nextIds.length > 0 ? nextIds[0] : null);
      }
    },
    [onSelectFolders, onSelectFolder]
  );

  useEffect(() => {
    if (!addMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [addMenuOpen]);

  const ordered = useMemo(() => orderSourcesHierarchically(sources), [sources]);
  const treeRoots = useMemo(() => buildSourceTree(sources), [sources]);
  const counts = useMemo(() => computeFolderTreeCounts(sources, photos), [sources, photos]);

  // Visible ordered IDs for Shift+Click range selection
  const visibleOrderedIds = useMemo(() => {
    const byId = new Map(sources.map((s) => [s.id, s]));
    const isHidden = (src: ProjectSource): boolean => {
      let parentId = src.parentSourceId;
      const seen = new Set<string>([src.id]);
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        if (collapsedIds.has(parentId)) return true;
        parentId = byId.get(parentId)?.parentSourceId;
      }
      return false;
    };
    return ordered.filter((node) => !isHidden(node.source)).map((n) => n.source.id);
  }, [ordered, sources, collapsedIds]);

  const toggleNodeCollapsed = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRowClick = (e: React.MouseEvent, sourceId: string) => {
    const isToggle = e.ctrlKey || e.metaKey;
    const isRange = e.shiftKey;

    if (isRange) {
      const anchor = anchorIdRef.current || effectiveSelectedIds[effectiveSelectedIds.length - 1] || sourceId;
      const range = computeFolderRangeSelection(visibleOrderedIds, anchor, sourceId);
      if (isToggle) {
        const merged = Array.from(new Set([...effectiveSelectedIds, ...range]));
        applySelection(merged);
      } else {
        applySelection(range);
      }
      return;
    }

    if (isToggle) {
      const exists = selectedSet.has(sourceId);
      const next = exists
        ? effectiveSelectedIds.filter((id) => id !== sourceId)
        : [...effectiveSelectedIds, sourceId];
      anchorIdRef.current = sourceId;
      applySelection(next);
      return;
    }

    anchorIdRef.current = sourceId;
    applySelection([sourceId]);
  };

  const handleTreeKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !e.shiftKey && !e.altKey) {
      if (effectiveSelectedIds.length === 0) return;
      const selectedSources = sources.filter((s) => selectedSet.has(s.id));
      if (selectedSources.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onCopyFolders?.(selectedSources);
    }
  };

  const isElectron = isElectronEnvironment();

  const renderTreeNode = (node: TreeNode): React.ReactNode => {
    const { source, depth, children } = node;
    const childCount = children.length;
    const isSelected = selectedSet.has(source.id);
    const isCollapsed = collapsedIds.has(source.id);
    const isOffline = Boolean(offlineSourceIds?.has(source.id));
    const isUnseen = Boolean(unseenSourceIds?.has(source.id));
    const activeDrop = dropState?.sourceId === source.id ? dropState : null;
    const draggedCount = activeDrop ? getActiveDraggedPhotoIds().length : 0;
    const displayCount = includeSubfolders
      ? counts.total[source.id] ?? 0
      : counts.direct[source.id] ?? 0;

    const diskPath = resolveSourceDiskPath(source, sources);
    const canNativeDragOut = isElectron && source.kind === 'folder' && Boolean(diskPath);

    return (
      <div key={source.id} className="space-y-0.5">
        <div
          data-testid={`folder-tree-row-${source.id}`}
          data-selected={isSelected ? 'true' : undefined}
          data-drop-active={activeDrop ? 'true' : undefined}
          draggable={canNativeDragOut}
          onDragStart={(e) => {
            if (!canNativeDragOut) return;
            const dragTargets = selectedSet.has(source.id)
              ? sources.filter((s) => selectedSet.has(s.id))
              : [source];
            const paths = dragTargets
              .map((s) => resolveSourceDiskPath(s, sources))
              .filter((p): p is string => Boolean(p));
            if (paths.length > 0 && tryStartElectronNativeDrag(paths)) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onContextMenu={(e) => {
            if (!onFolderContextMenu) return;
            e.preventDefault();
            e.stopPropagation();
            let activeSources: ProjectSource[];
            if (selectedSet.has(source.id)) {
              activeSources = sources.filter((s) => selectedSet.has(s.id));
            } else {
              anchorIdRef.current = source.id;
              applySelection([source.id]);
              activeSources = [source];
            }
            onFolderContextMenu(e, source, activeSources);
          }}
          onDragOver={(e) => {
            if (!onDropPhotosToFolder || source.kind !== 'folder') return;
            if (!hasPhotoDragPayload(e.dataTransfer)) return;
            e.preventDefault();
            e.stopPropagation();
            const mode: 'move' | 'copy' = e.ctrlKey || e.metaKey ? 'copy' : 'move';
            e.dataTransfer.dropEffect = mode;
            if (!dropState || dropState.sourceId !== source.id || dropState.mode !== mode) {
              setDropState({ sourceId: source.id, mode });
            }
          }}
          onDragLeave={(e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !e.currentTarget.contains(next)) {
              setDropState((prev) => (prev?.sourceId === source.id ? null : prev));
            }
          }}
          onDrop={(e) => {
            if (!onDropPhotosToFolder || source.kind !== 'folder') return;
            if (!hasPhotoDragPayload(e.dataTransfer)) return;
            e.preventDefault();
            e.stopPropagation();
            const mode: 'move' | 'copy' = e.ctrlKey || e.metaKey ? 'copy' : 'move';
            const ids = decodeDraggedPhotoIds(e.dataTransfer);
            setDropState(null);
            clearActiveDraggedPhotoIds();
            if (ids.length > 0) {
              onDropPhotosToFolder(ids, source.id, mode);
            }
          }}
          style={depth > 0 ? { paddingLeft: `${Math.min(depth, 5) * 12 + 4}px` } : undefined}
          className={`group relative flex items-center gap-1 pr-1.5 py-1 rounded-lg border transition-colors ${
            depth === 0 ? 'pl-1' : ''
          } ${
            activeDrop
              ? activeDrop.mode === 'copy'
                ? 'bg-sky-500/15 border-sky-400/70 text-white'
                : 'bg-[var(--st-accent)]/15 border-[var(--st-accent)]/70 text-white'
              : isSelected
              ? 'bg-[var(--st-accent)]/14 border-[var(--st-accent)]/50 text-white'
              : 'border-transparent text-neutral-300 hover:bg-neutral-800/50 hover:text-white'
          } ${!source.enabled ? 'opacity-50' : ''}`}
        >
          {/* Subtle indentation guides for nested folders */}
          {depth > 0 &&
            Array.from({ length: Math.min(depth, 5) }).map((_, lvl) => (
              <span
                key={lvl}
                aria-hidden="true"
                style={{ left: `${lvl * 12 + 11}px` }}
                className="absolute top-0 bottom-0 w-px bg-neutral-800/80 pointer-events-none"
              />
            ))}

          {/* Expand / Collapse Chevron */}
          {childCount > 0 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleNodeCollapsed(source.id);
              }}
              aria-label={isCollapsed ? `Expand ${source.name}` : `Collapse ${source.name}`}
              className="w-4 h-4 rounded flex items-center justify-center text-neutral-500 hover:text-neutral-200 shrink-0 cursor-pointer"
            >
              <ChevronRight
                data-open={!isCollapsed ? 'true' : 'false'}
                className="w-3 h-3 st-chevron"
              />
            </button>
          ) : (
            <span className="w-4 h-4 shrink-0" />
          )}

          {/* Selectable Folder Row Button */}
          <button
            type="button"
            onClick={(e) => handleRowClick(e, source.id)}
            title={
              isOffline
                ? `${diskPath || source.name} (Offline or unreachable)`
                : `${diskPath || source.name} — Ctrl/Shift+Click to multi-select`
            }
            className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-xs font-medium cursor-pointer"
          >
            {isSelected ? (
              <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            )}
            <span className="truncate">{source.name}</span>
            {isUnseen && (
              <span
                data-testid={`folder-unseen-dot-${source.id}`}
                title="Newly created or discovered folder"
                className="w-1.5 h-1.5 rounded-full bg-[var(--st-accent)] shrink-0"
              />
            )}
            {isOffline && (
              <span
                data-testid={`folder-offline-dot-${source.id}`}
                title="Folder path not reachable on disk"
                className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
              />
            )}
          </button>

          {/* Drop mode badge, Relocate inline action when offline, or right-aligned count */}
          {activeDrop ? (
            <span className="font-mono text-[9.5px] font-semibold px-1 py-0.5 rounded bg-black/50 text-white shrink-0">
              {activeDrop.mode === 'copy' ? 'Copy' : 'Move'}
              {draggedCount > 0 ? ` ${draggedCount}` : ''}
            </span>
          ) : isOffline && onRelocateSource ? (
            <button
              type="button"
              data-testid={`folder-relocate-btn-${source.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onRelocateSource(source.id);
              }}
              title="Relocate missing folder on disk"
              className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-medium text-amber-300 flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>Relocate</span>
            </button>
          ) : (
            <span
              className={`font-mono text-[11px] tabular-nums shrink-0 pl-1.5 ${
                isSelected ? 'text-white font-semibold' : 'text-neutral-400'
              }`}
            >
              {displayCount}
            </span>
          )}
        </div>

        {/* Smooth animated child container */}
        {childCount > 0 && (
          <div className="st-collapse" data-open={!isCollapsed ? 'true' : 'false'}>
            <div className="st-collapse-inner space-y-0.5">
              {children.map((child) => renderTreeNode(child))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="folder-tree-panel"
      tabIndex={0}
      onKeyDown={handleTreeKeyDown}
      className="flex flex-col min-h-0 flex-1 overflow-hidden focus:outline-none"
    >
      {/* Compact Folder Tree Action Bar */}
      <div className="px-2.5 pt-2 pb-1.5 border-b border-neutral-800/60 flex items-center justify-between gap-1 shrink-0">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 pl-1 truncate">
          Project Folders
          {effectiveSelectedIds.length > 1 && (
            <span className="ml-1.5 font-mono text-[var(--st-accent-text)]">
              ({effectiveSelectedIds.length})
            </span>
          )}
        </span>
        <div className="flex items-center gap-0.5 shrink-0 relative" ref={menuRef}>
          {/* Add Folder / Import RAW & JPG */}
          <button
            type="button"
            data-testid="folder-tree-add-btn"
            onClick={() => setAddMenuOpen((v) => !v)}
            aria-label="Add folder or import photos"
            aria-expanded={addMenuOpen}
            title="Add Folder or Import RAW / JPG"
            className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
              addMenuOpen
                ? 'bg-[#1B1D21] border-neutral-600 text-white'
                : 'bg-transparent border-transparent text-neutral-400 hover:text-white hover:bg-[#1B1D21]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {addMenuOpen && (
            <div
              role="menu"
              data-testid="folder-tree-add-menu"
              className="absolute right-0 top-7 z-40 w-44 rounded-lg bg-[#181A1E] border border-neutral-700/90 shadow-xl py-1 st-dropdown-enter"
            >
              <button
                type="button"
                role="menuitem"
                data-testid="folder-tree-add-folder-option"
                onClick={() => {
                  setAddMenuOpen(false);
                  onAddFolderSource?.();
                }}
                className="w-full px-2.5 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-neutral-300 shrink-0" />
                <span>Add Source Folder…</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="folder-tree-add-files-option"
                onClick={() => {
                  setAddMenuOpen(false);
                  onAddFilesSource?.();
                }}
                className="w-full px-2.5 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-neutral-300 shrink-0" />
                <span>Import RAW / JPG…</span>
              </button>
            </div>
          )}

          {/* Tag from Folders */}
          {onCreateTagsFromFolders && (
            <button
              type="button"
              data-testid="folder-tree-tag-from-folders-btn"
              onClick={onCreateTagsFromFolders}
              disabled={sources.filter((s) => s.kind === 'folder').length === 0}
              aria-label="Create tags from detected folders"
              title="Tag from Folders (batch-create tags matching folder names)"
              className="w-6 h-6 rounded-md flex items-center justify-center text-neutral-400 hover:text-white hover:bg-[#1B1D21] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Tags className="w-3 h-3" />
            </button>
          )}

          {/* Resync All */}
          <button
            type="button"
            data-testid="folder-tree-resync-all-btn"
            onClick={() => onResyncAllSources?.()}
            disabled={sources.length === 0}
            aria-label="Resync all project folders"
            title="Resync All Folders"
            className="w-6 h-6 rounded-md flex items-center justify-center text-neutral-400 hover:text-white hover:bg-[#1B1D21] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>

          {/* Include Subfolders Toggle */}
          <button
            type="button"
            data-testid="folder-tree-subfolders-toggle"
            aria-pressed={includeSubfolders}
            aria-label="Include subfolders when filtering"
            onClick={onToggleIncludeSubfolders}
            title={
              includeSubfolders
                ? 'Include Subfolders: ON (click to show direct files only)'
                : 'Include Subfolders: OFF (click to include nested subfolders)'
            }
            className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
              includeSubfolders
                ? 'bg-[var(--st-accent)]/15 border-[var(--st-accent)]/50 text-[var(--st-accent-text)]'
                : 'bg-transparent border-transparent text-neutral-500 hover:text-neutral-200 hover:bg-[#1B1D21]'
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Smart Resync Prompt Bar for Newly Discovered Subfolders */}
      {pendingNewSubfolders.length > 0 && (
        <div
          data-testid="folder-tree-new-subfolders-bar"
          className="px-2.5 py-1.5 bg-[#141518] border-b border-neutral-800/80 flex flex-col gap-1 shrink-0 st-banner-enter"
        >
          <span className="text-[10.5px] font-medium text-neutral-200 truncate">
            {pendingNewSubfolders.length} new subfolder{pendingNewSubfolders.length === 1 ? '' : 's'} found
          </span>
          <div className="flex items-center gap-1">
            {onAcceptAllNewSubfolders && (
              <button
                type="button"
                data-testid="folder-tree-new-subfolders-add-all"
                onClick={onAcceptAllNewSubfolders}
                className="px-2 py-0.5 rounded bg-[var(--st-accent)]/20 hover:bg-[var(--st-accent)]/30 border border-[var(--st-accent)]/45 text-[10px] font-semibold text-[var(--st-accent-text)] cursor-pointer"
              >
                Add All
              </button>
            )}
            {onChooseNewSubfolders && (
              <button
                type="button"
                data-testid="folder-tree-new-subfolders-choose"
                onClick={onChooseNewSubfolders}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[10px] font-medium text-neutral-200 cursor-pointer"
              >
                Choose…
              </button>
            )}
            {onIgnoreNewSubfolders && (
              <button
                type="button"
                data-testid="folder-tree-new-subfolders-ignore"
                onClick={onIgnoreNewSubfolders}
                className="px-1.5 py-0.5 rounded text-[10px] font-medium text-neutral-400 hover:text-neutral-200 cursor-pointer ml-auto"
              >
                Ignore
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Folder Tree List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5 space-y-0.5">
        {/* Top "All Folders" row */}
        <button
          type="button"
          data-testid="folder-tree-all-btn"
          onClick={() => {
            anchorIdRef.current = null;
            applySelection([]);
          }}
          className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            effectiveSelectedIds.length === 0
              ? 'bg-neutral-800/90 text-white border border-neutral-700/80'
              : 'text-neutral-300 hover:bg-neutral-800/50 hover:text-white border border-transparent'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Layers className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <span className="truncate">All Folders</span>
          </span>
          <span
            className={`font-mono text-xs tabular-nums shrink-0 pl-2 ${
              effectiveSelectedIds.length === 0 ? 'text-white font-semibold' : 'text-neutral-400'
            }`}
          >
            {photos.length}
          </span>
        </button>

        {treeRoots.length === 0 ? (
          <div
            data-testid="folder-tree-empty"
            className="px-2.5 py-5 text-center space-y-2"
          >
            <p className="text-[11px] text-neutral-500">
              No folders linked to this project yet.
            </p>
            {onAddFolderSource && (
              <button
                type="button"
                data-testid="folder-tree-empty-add-btn"
                onClick={onAddFolderSource}
                className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderPlus className="w-3 h-3" />
                <span>Add Folder</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-0.5 pt-0.5">
            {treeRoots.map((root) => renderTreeNode(root))}
          </div>
        )}
      </div>
    </div>
  );
});

FolderTreePanel.displayName = 'FolderTreePanel';
