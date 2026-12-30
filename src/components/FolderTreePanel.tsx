import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpToLine,
  Ban,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Tags,
  X,
} from 'lucide-react';
import { PhotoAsset, ProjectSource } from '../types/studio';
import {
  buildFolderPhotoIndex,
  canMoveFolderIntoTarget,
  computeFolderRangeSelection,
  getFolderShortSubtitle,
  normalizeSourceHierarchyFromPaths,
  orderSourcesHierarchically,
  resolveSourceDiskPath,
} from '../utils/projectSources';
import {
  clearActiveDraggedFolderId,
  clearActiveDraggedPhotoIds,
  clearInternalDragActive,
  decodeDraggedPhotoIds,
  encodeDraggedPhotoIds,
  FOLDER_DRAG_MIME,
  getActiveDraggedFolderId,
  getActiveDraggedPhotoIds,
  hasPhotoDragPayload,
  markInternalDragActive,
  PHOTO_DRAG_MIME,
  setActiveDraggedFolderId,
  setActiveDraggedPhotoIds,
} from '../utils/gridSelectionAndDrag';
import {
  isElectronEnvironment,
  resolvePhotoDiskPath,
  tryStartElectronNativeDrag,
} from '../utils/nativeBridge';
import {
  matchesFolderSmartSearch,
  matchesPhotoSmartSearch,
  parseSmartSearchQuery,
} from '../utils/smartSearch';

export { FOLDER_DRAG_MIME };
const TREE_PHOTO_CHUNK = 60;

interface FolderTreePanelProps {
  sources: ProjectSource[];
  photos: PhotoAsset[];
  selectedFolderId: string | null;
  selectedFolderIds?: string[];
  selectedPhotoIds?: Set<string> | string[];
  onSelectFolder: (sourceId: string | null) => void;
  onSelectFolders?: (sourceIds: string[]) => void;
  onSelectPhotoFromTree?: (
    photoId: string,
    modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  ) => void;
  onPhotoContextMenu?: (e: React.MouseEvent, photo: PhotoAsset) => void;
  onCopyFolders?: (sources: ProjectSource[]) => void;
  includeSubfolders: boolean;
  onToggleIncludeSubfolders: () => void;
  offlineSourceIds?: Set<string>;
  unseenSourceIds?: Set<string>;
  removableSourceIds?: Set<string>;
  pendingNewSubfolders?: string[];
  onAcceptAllNewSubfolders?: () => void;
  onChooseNewSubfolders?: () => void;
  onIgnoreNewSubfolders?: () => void;
  onCreateTagsFromFolders?: () => void;
  onDropPhotosToFolder?: (photoIds: string[], targetSourceId: string, mode: 'move' | 'copy') => void;
  onMoveFolder?: (draggedId: string, targetParentId: string | null) => void;
  onAddFolderSource?: () => void;
  onAddFilesSource?: () => void;
  onCreateVirtualFolder?: (name: string, parentSourceId?: string) => void;
  onRenameVirtualFolder?: (sourceId: string, newName: string) => void;
  onRenameFolder?: (sourceId: string, newName: string) => void;
  renamingFolderId?: string | null;
  onRequestRenameFolder?: (sourceId: string) => void;
  onClearRenamingFolder?: () => void;
  creatingNestedUnderId?: string | null;
  onClearCreatingNested?: () => void;
  onResyncAllSources?: () => void;
  onRelocateSource?: (sourceId: string) => void;
  onFolderContextMenu?: (e: React.MouseEvent, source: ProjectSource, selectedSources: ProjectSource[]) => void;
  onFolderAreaContextMenu?: (e: React.MouseEvent) => void;
}

const DashedFolderIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeDasharray="3 2.5"
    aria-hidden="true"
    className={className}
  >
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
  </svg>
);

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
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.source.name.localeCompare(b.source.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(roots);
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
  selectedPhotoIds,
  onSelectFolder,
  onSelectFolders,
  onSelectPhotoFromTree,
  onPhotoContextMenu,
  onCopyFolders,
  includeSubfolders,
  onToggleIncludeSubfolders,
  offlineSourceIds,
  unseenSourceIds,
  removableSourceIds,
  pendingNewSubfolders = [],
  onAcceptAllNewSubfolders,
  onChooseNewSubfolders,
  onIgnoreNewSubfolders,
  onCreateTagsFromFolders,
  onDropPhotosToFolder,
  onMoveFolder,
  onAddFolderSource,
  onAddFilesSource,
  onCreateVirtualFolder,
  onRenameVirtualFolder,
  onRenameFolder,
  renamingFolderId,
  onRequestRenameFolder,
  onClearRenamingFolder,
  creatingNestedUnderId,
  onClearCreatingNested,
  onResyncAllSources,
  onRelocateSource,
  onFolderContextMenu,
  onFolderAreaContextMenu,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [creatingVirtualParentId, setCreatingVirtualParentId] = useState<string | null | undefined>(undefined);
  const [newVirtualName, setNewVirtualName] = useState('');
  const [internalRenamingId, setInternalRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [photoLimits, setPhotoLimits] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [dropState, setDropState] = useState<{ sourceId: string; mode: 'move' | 'copy' } | null>(null);
  const [folderDropState, setFolderDropState] = useState<{
    sourceId: string | 'root';
    allowed: boolean;
    reason?: string;
  } | null>(null);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const anchorIdRef = useRef<string | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const activeDraggedFolderIdRef = useRef<string | null>(null);
  const renameCommittedRef = useRef(false);

  const activeRenamingId = renamingFolderId ?? internalRenamingId;

  const selectedPhotoIdSet = useMemo(() => {
    if (!selectedPhotoIds) return new Set<string>();
    return selectedPhotoIds instanceof Set ? selectedPhotoIds : new Set(selectedPhotoIds);
  }, [selectedPhotoIds]);

  const parsedSearch = useMemo(() => parseSmartSearchQuery(searchQuery), [searchQuery]);
  const isSearchActive = parsedSearch.tokens.length > 0;

  // Clear folder drag state cleanly on any global dragend/drop
  useEffect(() => {
    const clearFolderDrag = () => {
      activeDraggedFolderIdRef.current = null;
      clearActiveDraggedFolderId(0);
      clearInternalDragActive(350);
      setDraggedFolderId(null);
      setFolderDropState(null);
    };
    window.addEventListener('dragend', clearFolderDrag);
    window.addEventListener('drop', clearFolderDrag);
    return () => {
      window.removeEventListener('dragend', clearFolderDrag);
      window.removeEventListener('drop', clearFolderDrag);
    };
  }, []);

  // Sync external context-menu triggers for nested creation & inline renaming
  useEffect(() => {
    if (creatingNestedUnderId) {
      setCreatingVirtualParentId(creatingNestedUnderId);
      setNewVirtualName('');
      setCollapsedIds((prev) => {
        if (!prev.has(creatingNestedUnderId)) return prev;
        const next = new Set(prev);
        next.delete(creatingNestedUnderId);
        return next;
      });
    }
  }, [creatingNestedUnderId]);

  useEffect(() => {
    if (creatingVirtualParentId !== undefined) {
      const t = window.setTimeout(() => createInputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [creatingVirtualParentId]);

  useEffect(() => {
    if (activeRenamingId) {
      renameCommittedRef.current = false;
      const target = sources.find((s) => s.id === activeRenamingId);
      setRenameDraft(target?.name || '');
      const t = window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 20);
      return () => window.clearTimeout(t);
    }
  }, [activeRenamingId, sources]);

  const cancelCreateVirtual = () => {
    setCreatingVirtualParentId(undefined);
    setNewVirtualName('');
    onClearCreatingNested?.();
  };

  const commitCreateVirtual = () => {
    const trimmed = newVirtualName.trim();
    if (!trimmed) {
      cancelCreateVirtual();
      return;
    }
    const parentId = creatingVirtualParentId || undefined;
    onCreateVirtualFolder?.(trimmed, parentId);
    setCreatingVirtualParentId(undefined);
    setNewVirtualName('');
    onClearCreatingNested?.();
  };

  const cancelRename = () => {
    renameCommittedRef.current = true;
    setInternalRenamingId(null);
    onClearRenamingFolder?.();
  };

  const commitRenameFolder = (sourceId: string) => {
    if (renameCommittedRef.current) return;
    renameCommittedRef.current = true;
    const trimmed = renameDraft.trim();
    const target = sources.find((s) => s.id === sourceId);
    if (trimmed && target && trimmed !== target.name) {
      if (onRenameFolder) {
        onRenameFolder(sourceId, trimmed);
      } else if (target.kind === 'virtual') {
        onRenameVirtualFolder?.(sourceId, trimmed);
      }
    }
    setInternalRenamingId(null);
    onClearRenamingFolder?.();
  };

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

  const normalizedHierarchy = useMemo(
    () => normalizeSourceHierarchyFromPaths(sources, photos),
    [sources, photos]
  );
  const treeSources = normalizedHierarchy.sources;
  const treePhotos = normalizedHierarchy.photos;

  const ordered = useMemo(() => orderSourcesHierarchically(treeSources), [treeSources]);
  const treeRoots = useMemo(() => buildSourceTree(treeSources), [treeSources]);
  // Single O(N) memoized pass for direct/total folder counts AND naturally sorted direct photo buckets
  const folderIndex = useMemo(() => buildFolderPhotoIndex(treeSources, treePhotos), [treeSources, treePhotos]);
  const counts = folderIndex;
  const directPhotosBySourceId = folderIndex.directBySourceId;

  // Smart search visibility map for auto-expanding matching ancestors
  const searchVisibility = useMemo(() => {
    if (!isSearchActive) return null;
    const visibleFolderIds = new Set<string>();
    const autoExpandIds = new Set<string>();
    const matchingPhotosBySource = new Map<string, PhotoAsset[]>();

    const evaluate = (node: TreeNode): boolean => {
      const folderMatches = matchesFolderSmartSearch(node.source.name, node.source.relativePath, parsedSearch);
      const directPhotos = directPhotosBySourceId.get(node.source.id) || [];
      const matchedPhotos = folderMatches
        ? directPhotos
        : directPhotos.filter((p) => matchesPhotoSmartSearch(p, parsedSearch));

      let childMatched = false;
      for (const child of node.children) {
        if (evaluate(child)) childMatched = true;
      }

      if (folderMatches || matchedPhotos.length > 0 || childMatched) {
        visibleFolderIds.add(node.source.id);
        if (childMatched || matchedPhotos.length > 0) {
          autoExpandIds.add(node.source.id);
        }
        matchingPhotosBySource.set(node.source.id, matchedPhotos);
        return true;
      }
      return false;
    };

    for (const root of treeRoots) {
      evaluate(root);
    }
    return { visibleFolderIds, autoExpandIds, matchingPhotosBySource };
  }, [isSearchActive, parsedSearch, treeRoots, directPhotosBySourceId]);

  // Visible ordered IDs for Shift+Click range selection
  const visibleOrderedIds = useMemo(() => {
    const byId = new Map(treeSources.map((s) => [s.id, s]));
    const isHidden = (src: ProjectSource): boolean => {
      if (searchVisibility && !searchVisibility.visibleFolderIds.has(src.id)) return true;
      let parentId = src.parentSourceId;
      const seen = new Set<string>([src.id]);
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        if (!searchVisibility && collapsedIds.has(parentId)) return true;
        parentId = byId.get(parentId)?.parentSourceId;
      }
      return false;
    };
    return ordered.filter((node) => !isHidden(node.source)).map((n) => n.source.id);
  }, [ordered, treeSources, collapsedIds, searchVisibility]);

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
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    if (e.key === 'F2' && effectiveSelectedIds.length === 1) {
      const targetId = effectiveSelectedIds[0];
      const src = sources.find((s) => s.id === targetId);
      if (src && (src.kind === 'folder' || src.kind === 'virtual')) {
        e.preventDefault();
        e.stopPropagation();
        if (onRequestRenameFolder) {
          onRequestRenameFolder(src.id);
        } else {
          setInternalRenamingId(src.id);
        }
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !e.shiftKey && !e.altKey) {
      if (effectiveSelectedIds.length === 0) return;
      const selectedSources = sources.filter((s) => selectedSet.has(s.id));
      if (selectedSources.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onCopyFolders?.(selectedSources);
    }
  };

  const getDraggedFolderId = (dataTransfer: DataTransfer | null | undefined): string | null => {
    if (activeDraggedFolderIdRef.current) return activeDraggedFolderIdRef.current;
    const sharedId = getActiveDraggedFolderId();
    if (sharedId) return sharedId;
    if (dataTransfer && Array.from(dataTransfer.types || []).includes(FOLDER_DRAG_MIME)) {
      try {
        const raw = dataTransfer.getData(FOLDER_DRAG_MIME);
        return raw || null;
      } catch {
        return null;
      }
    }
    return null;
  };

  const isElectron = isElectronEnvironment();
  const hasRemovableMedia = Boolean(removableSourceIds && removableSourceIds.size > 0);
  const draggedFolderObj = draggedFolderId ? sources.find((s) => s.id === draggedFolderId) : undefined;
  const showMoveToRootStrip = Boolean(draggedFolderObj && draggedFolderObj.parentSourceId && onMoveFolder);

  const visibleRoots = useMemo(() => {
    if (!searchVisibility) return treeRoots;
    return treeRoots.filter((r) => searchVisibility.visibleFolderIds.has(r.source.id));
  }, [treeRoots, searchVisibility]);

  const renderTreeNode = (node: TreeNode, isSubsequentRoot = false): React.ReactNode => {
    const { source, depth, children } = node;
    if (searchVisibility && !searchVisibility.visibleFolderIds.has(source.id)) {
      return null;
    }

    const isVirtual = source.kind === 'virtual';
    const isRenamedDisk = source.kind === 'folder' && Boolean(source.isRenamed);
    const isRenaming = activeRenamingId === source.id;
    const isSelected = selectedSet.has(source.id);
    const isCollapsed = isSearchActive
      ? !(searchVisibility?.autoExpandIds.has(source.id) ?? false)
      : collapsedIds.has(source.id);
    const isOffline = !isVirtual && Boolean(offlineSourceIds?.has(source.id));
    const isUnseen = Boolean(unseenSourceIds?.has(source.id));
    const activeDrop = dropState?.sourceId === source.id ? dropState : null;
    const activeFolderDrop = folderDropState?.sourceId === source.id ? folderDropState : null;
    const draggedCount = activeDrop ? getActiveDraggedPhotoIds().length : 0;
    const displayCount = includeSubfolders
      ? counts.total[source.id] ?? 0
      : counts.direct[source.id] ?? 0;

    const visibleChildren = searchVisibility
      ? children.filter((c) => searchVisibility.visibleFolderIds.has(c.source.id))
      : children;
    const directPhotos = searchVisibility
      ? searchVisibility.matchingPhotosBySource.get(source.id) || []
      : directPhotosBySourceId.get(source.id) || [];
    const photoLimit = photoLimits[source.id] ?? TREE_PHOTO_CHUNK;
    const shownPhotos = directPhotos.slice(0, photoLimit);
    const remainingPhotos = directPhotos.length - shownPhotos.length;

    const diskPath = isVirtual ? '' : resolveSourceDiskPath(source, sources);
    const rootSubtitle = depth === 0 && treeRoots.length > 1 ? getFolderShortSubtitle(source, sources) : '';
    const canDragFolder = source.kind === 'virtual' || (source.kind === 'folder' && Boolean(diskPath || onMoveFolder));

    const hasExpandableContent = visibleChildren.length > 0 || directPhotos.length > 0 || creatingVirtualParentId === source.id;

    return (
      <div
        key={source.id}
        className={`space-y-0.5 ${isSubsequentRoot ? 'pt-1.5 mt-1.5 border-t border-neutral-800/75' : ''}`}
      >
        <div
          data-testid={`folder-tree-row-${source.id}`}
          data-selected={isSelected ? 'true' : undefined}
          data-drop-active={activeDrop || activeFolderDrop ? 'true' : undefined}
          data-drop-allowed={activeFolderDrop ? (activeFolderDrop.allowed ? 'true' : 'false') : undefined}
          draggable={canDragFolder && !isRenaming}
          onDragStart={(e) => {
            if (!canDragFolder || isRenaming) return;
            e.stopPropagation();
            clearActiveDraggedPhotoIds(0);
            markInternalDragActive();
            activeDraggedFolderIdRef.current = source.id;
            setActiveDraggedFolderId(source.id);
            setDraggedFolderId(source.id);
            try {
              e.dataTransfer.setData(FOLDER_DRAG_MIME, source.id);
              e.dataTransfer.effectAllowed = 'move';
            } catch {
              // Ignore synthetic event quirks
            }

            if (isElectron && source.kind === 'folder' && diskPath) {
              const dragTargets = selectedSet.has(source.id)
                ? sources.filter((s) => selectedSet.has(s.id) && s.kind === 'folder')
                : [source];
              const paths = dragTargets
                .map((s) => resolveSourceDiskPath(s, sources))
                .filter((p): p is string => Boolean(p));
              if (paths.length > 0 && tryStartElectronNativeDrag(paths)) {
                e.preventDefault();
              }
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
            const folderId = getDraggedFolderId(e.dataTransfer);
            if (folderId && onMoveFolder) {
              const check = canMoveFolderIntoTarget(sources, folderId, source.id);
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = check.allowed ? 'move' : 'none';
              const reason = !check.allowed ? check.reason : undefined;
              if (
                !folderDropState ||
                folderDropState.sourceId !== source.id ||
                folderDropState.allowed !== check.allowed ||
                folderDropState.reason !== reason
              ) {
                setFolderDropState({ sourceId: source.id, allowed: check.allowed, reason });
              }
              return;
            }

            if (!onDropPhotosToFolder || (source.kind !== 'folder' && source.kind !== 'virtual')) return;
            if (!hasPhotoDragPayload(e.dataTransfer)) return;
            e.preventDefault();
            e.stopPropagation();
            const mode: 'move' | 'copy' = isVirtual ? 'copy' : e.ctrlKey || e.metaKey ? 'copy' : 'move';
            e.dataTransfer.dropEffect = mode;
            if (!dropState || dropState.sourceId !== source.id || dropState.mode !== mode) {
              setDropState({ sourceId: source.id, mode });
            }
          }}
          onDragLeave={(e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !e.currentTarget.contains(next)) {
              setDropState((prev) => (prev?.sourceId === source.id ? null : prev));
              setFolderDropState((prev) => (prev?.sourceId === source.id ? null : prev));
            }
          }}
          onDrop={(e) => {
            const folderId = getDraggedFolderId(e.dataTransfer);
            if (folderId && onMoveFolder) {
              e.preventDefault();
              e.stopPropagation();
              const check = canMoveFolderIntoTarget(sources, folderId, source.id);
              activeDraggedFolderIdRef.current = null;
              setDraggedFolderId(null);
              setFolderDropState(null);
              if (check.allowed) {
                setCollapsedIds((prev) => {
                  if (!prev.has(source.id)) return prev;
                  const next = new Set(prev);
                  next.delete(source.id);
                  return next;
                });
                onMoveFolder(folderId, source.id);
              }
              return;
            }

            if (!onDropPhotosToFolder || (source.kind !== 'folder' && source.kind !== 'virtual')) return;
            if (!hasPhotoDragPayload(e.dataTransfer)) return;
            e.preventDefault();
            e.stopPropagation();
            const mode: 'move' | 'copy' = isVirtual ? 'copy' : e.ctrlKey || e.metaKey ? 'copy' : 'move';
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
            activeFolderDrop
              ? activeFolderDrop.allowed
                ? 'bg-[var(--st-accent)]/18 border-[var(--st-accent)] text-white'
                : 'bg-rose-500/10 border-rose-500/50 text-neutral-300 cursor-not-allowed'
              : activeDrop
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

          {/* Expand / Collapse Chevron (shown on every folder so users can expand/collapse subfolders & photos) */}
          <button
            type="button"
            data-testid={`folder-expand-btn-${source.id}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleNodeCollapsed(source.id);
            }}
            aria-label={isCollapsed ? `Expand ${source.name}` : `Collapse ${source.name}`}
            aria-expanded={!isCollapsed}
            className="w-4 h-4 rounded flex items-center justify-center text-neutral-500 hover:text-neutral-200 shrink-0 cursor-pointer"
          >
            <ChevronRight
              data-open={!isCollapsed ? 'true' : 'false'}
              className={`w-3 h-3 st-chevron ${hasExpandableContent ? '' : 'opacity-35'}`}
            />
          </button>

          {/* Selectable Folder Row Button (or inline rename input) */}
          {isRenaming ? (
            <div className="flex-1 min-w-0 flex items-center gap-1.5">
              {isVirtual ? (
                <DashedFolderIcon className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
              )}
              <input
                ref={renameInputRef}
                type="text"
                data-testid={`folder-rename-input-${source.id}`}
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    commitRenameFolder(source.id);
                  } else if (e.key === 'Escape') {
                    cancelRename();
                  }
                }}
                onBlur={() => commitRenameFolder(source.id)}
                className="flex-1 min-w-0 h-5 px-1.5 rounded bg-[var(--st-bg-app)] border border-[var(--st-accent)] text-xs text-[var(--st-text)] focus:outline-none"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => handleRowClick(e, source.id)}
              title={
                isVirtual
                  ? `${source.name} (Virtual folder — metadata only, nothing created on disk)`
                  : isOffline
                  ? `${diskPath || source.name} (Offline or unreachable)`
                  : `${diskPath || source.name}${isRenamedDisk ? ' (Renamed)' : ''} — F2 to rename, Ctrl/Shift+Click to multi-select`
              }
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-xs font-medium cursor-pointer"
            >
              {isVirtual ? (
                <DashedFolderIcon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isSelected ? 'text-[var(--st-accent)]' : 'text-[var(--st-accent)]/85'
                  }`}
                />
              ) : isSelected ? (
                <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              )}
              <span className="min-w-0 flex-1 flex flex-col">
                <span
                  className={`truncate ${
                    isRenamedDisk ? 'text-[var(--st-accent)]' : ''
                  }`}
                >
                  {source.name}
                </span>
                {rootSubtitle && (
                  <span className="text-[9.5px] font-mono text-neutral-500 truncate leading-tight">
                    {rootSubtitle}
                  </span>
                )}
              </span>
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
          )}

          {/* Drop status badge, Relocate inline action when offline, or right-aligned count */}
          {activeFolderDrop ? (
            activeFolderDrop.allowed ? (
              <span className="font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-[var(--st-accent)]/25 text-white shrink-0">
                Move inside
              </span>
            ) : (
              <span
                title={
                  activeFolderDrop.reason === 'incompatible'
                    ? 'Cannot nest Disk and Virtual folders together'
                    : 'Invalid drop target'
                }
                className="font-mono text-[9.5px] font-semibold px-1 py-0.5 rounded bg-rose-500/20 text-rose-300 inline-flex items-center gap-0.5 shrink-0"
              >
                <Ban className="w-2.5 h-2.5" />
                {activeFolderDrop.reason === 'incompatible' ? 'Mismatch' : 'Blocked'}
              </span>
            )
          ) : activeDrop ? (
            <span className="font-mono text-[9.5px] font-semibold px-1 py-0.5 rounded bg-black/50 text-white shrink-0">
              {isVirtual ? 'Add' : activeDrop.mode === 'copy' ? 'Copy' : 'Move'}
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

        {/* Smooth animated child container: 1) Child Subfolders First, 2) Direct Photos Below */}
        {hasExpandableContent && (
          <div
            className="st-collapse"
            data-open={!isCollapsed || creatingVirtualParentId === source.id ? 'true' : 'false'}
          >
            <div className="st-collapse-inner space-y-0.5">
              {/* 1. Child Subfolders First */}
              {visibleChildren.map((child) => renderTreeNode(child))}

              {/* Inline nested virtual folder creator */}
              {creatingVirtualParentId === source.id && (
                <div
                  style={{ paddingLeft: `${Math.min(depth + 1, 5) * 12 + 20}px` }}
                  className="flex items-center gap-1.5 pr-1.5 py-1"
                >
                  <DashedFolderIcon className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
                  <input
                    ref={createInputRef}
                    type="text"
                    data-testid="virtual-folder-create-input"
                    value={newVirtualName}
                    onChange={(e) => setNewVirtualName(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') commitCreateVirtual();
                      else if (e.key === 'Escape') cancelCreateVirtual();
                    }}
                    onBlur={commitCreateVirtual}
                    placeholder="Nested virtual folder…"
                    className="flex-1 min-w-0 h-6 px-2 rounded bg-[var(--st-bg-app)] border border-[var(--st-accent)] text-xs text-[var(--st-text)] placeholder:text-[var(--st-text-muted)] focus:outline-none"
                  />
                </div>
              )}

              {/* 2. Direct Photos Below (NOT recursive descendants) */}
              {!isCollapsed && shownPhotos.length > 0 && (
                <div className="space-y-[1px] pt-0.5">
                  {shownPhotos.map((photo) => {
                    const isPhotoSelected = selectedPhotoIdSet.has(photo.id);
                    const fileLabel = photo.displayFilename || photo.nefFilename || photo.jpgFilename || photo.basename;
                    return (
                      <button
                        key={`${source.id}:${photo.id}`}
                        type="button"
                        data-testid={`folder-tree-photo-${photo.id}`}
                        data-selected={isPhotoSelected ? 'true' : undefined}
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          activeDraggedFolderIdRef.current = null;
                          clearActiveDraggedFolderId(0);
                          setDraggedFolderId(null);
                          const dragIds = isPhotoSelected
                            ? Array.from(selectedPhotoIdSet)
                            : [photo.id];
                          setActiveDraggedPhotoIds(dragIds);
                          try {
                            e.dataTransfer.setData(PHOTO_DRAG_MIME, encodeDraggedPhotoIds(dragIds));
                            e.dataTransfer.effectAllowed = 'copyMove';
                          } catch {
                            // Ignore synthetic drag quirks
                          }
                          if (isElectron) {
                            const diskPaths = dragIds
                              .map((id) => photos.find((p) => p.id === id))
                              .filter((p): p is PhotoAsset => Boolean(p))
                              .map((p) => resolvePhotoDiskPath(p, 'any', sources))
                              .filter((p): p is string => Boolean(p));
                            if (diskPaths.length > 0 && tryStartElectronNativeDrag(diskPaths)) {
                              e.preventDefault();
                            }
                          }
                        }}
                        onDragEnd={() => clearActiveDraggedPhotoIds()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPhotoFromTree?.(photo.id, {
                            ctrlKey: e.ctrlKey,
                            metaKey: e.metaKey,
                            shiftKey: e.shiftKey,
                          });
                        }}
                        onContextMenu={(e) => {
                          if (!onPhotoContextMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onPhotoContextMenu(e, photo);
                        }}
                        style={{ paddingLeft: `${Math.min(depth + 1, 5) * 12 + 18}px` }}
                        title={fileLabel}
                        className={`w-full relative flex items-center gap-1.5 pr-2 py-0.5 rounded-md text-left text-[11px] transition-colors cursor-pointer ${
                          isPhotoSelected
                            ? 'bg-[var(--st-accent)]/16 text-white'
                            : 'text-neutral-400 hover:bg-neutral-800/50 hover:text-neutral-200'
                        }`}
                      >
                        <div className="w-4 h-4 rounded-[3px] bg-neutral-900/90 border border-neutral-800 shrink-0 flex items-center justify-center">
                          {photo.format === 'RAW' || photo.format === 'NEF' ? (
                            <span className="font-mono text-[6.5px] font-bold tracking-tight text-amber-400/90 leading-none">
                              RAW
                            </span>
                          ) : (
                            <ImageIcon className="w-2.5 h-2.5 text-neutral-400" />
                          )}
                        </div>
                        <span className="truncate font-mono text-[10.5px] leading-tight">
                          {fileLabel}
                        </span>
                      </button>
                    );
                  })}
                  {remainingPhotos > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPhotoLimits((prev) => ({
                          ...prev,
                          [source.id]: (prev[source.id] ?? TREE_PHOTO_CHUNK) + TREE_PHOTO_CHUNK,
                        }));
                      }}
                      style={{ paddingLeft: `${Math.min(depth + 1, 5) * 12 + 18}px` }}
                      className="w-full py-1 pr-2 text-left text-[10.5px] font-medium text-[var(--st-accent)] hover:underline cursor-pointer"
                    >
                      Show {Math.min(TREE_PHOTO_CHUNK, remainingPhotos)} more ({remainingPhotos} remaining)
                    </button>
                  )}
                </div>
              )}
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
        <div className="flex items-center gap-1.5 min-w-0 pl-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 truncate">
            Project Folders
            {effectiveSelectedIds.length > 1 && (
              <span className="ml-1.5 font-mono text-[var(--st-accent-text)]">
                ({effectiveSelectedIds.length})
              </span>
            )}
          </span>
          {hasRemovableMedia && (
            <span
              data-testid="removable-media-badge"
              title="One or more project folders reside on a removable drive (SD card / USB)"
              className="px-1.5 py-[1px] rounded bg-amber-500/15 border border-amber-500/35 text-[9px] font-medium text-amber-300 inline-flex items-center gap-1 shrink-0 leading-tight"
            >
              <HardDrive className="w-2.5 h-2.5" />
              Removable Media
            </span>
          )}
        </div>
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
              {onCreateVirtualFolder && (
                <>
                  <div className="my-1 border-t border-neutral-800" />
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="folder-tree-add-virtual-option"
                    onClick={() => {
                      setAddMenuOpen(false);
                      const selectedVirtual =
                        effectiveSelectedIds.length === 1
                          ? sources.find(
                              (s) => s.id === effectiveSelectedIds[0] && s.kind === 'virtual'
                            )
                          : undefined;
                      setNewVirtualName('');
                      setCreatingVirtualParentId(selectedVirtual ? selectedVirtual.id : null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                  >
                    <DashedFolderIcon className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
                    <span>New Virtual Folder</span>
                  </button>
                </>
              )}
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
            disabled={sources.filter((s) => s.kind === 'folder').length === 0}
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

      {/* Compact Smart Search Input for Folders & Files */}
      <div className="px-2 py-1.5 border-b border-neutral-800/50 shrink-0">
        <div className="relative">
          <Search className="w-3 h-3 text-neutral-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="folder-tree-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setSearchQuery('');
            }}
            placeholder="Search folders & files..."
            aria-label="Search folders and files"
            className={`w-full h-6.5 pl-6.5 ${
              searchQuery ? 'pr-6' : 'pr-2'
            } rounded-md bg-[var(--st-bg-app)] border border-neutral-800 focus:border-[var(--st-accent)] text-[11px] text-neutral-200 placeholder-neutral-500 focus:outline-none transition-colors`}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear folder search"
              className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-400 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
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

      {/* Move to Root Level Drop Strip (visible when dragging a nested subfolder) */}
      {showMoveToRootStrip && (
        <div
          data-testid="folder-move-to-root-strip"
          onDragOver={(e) => {
            const folderId = getDraggedFolderId(e.dataTransfer);
            if (!folderId || !onMoveFolder) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (folderDropState?.sourceId !== 'root') {
              setFolderDropState({ sourceId: 'root', allowed: true });
            }
          }}
          onDragLeave={(e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !e.currentTarget.contains(next)) {
              setFolderDropState((prev) => (prev?.sourceId === 'root' ? null : prev));
            }
          }}
          onDrop={(e) => {
            const folderId = getDraggedFolderId(e.dataTransfer);
            if (!folderId || !onMoveFolder) return;
            e.preventDefault();
            e.stopPropagation();
            activeDraggedFolderIdRef.current = null;
            setDraggedFolderId(null);
            setFolderDropState(null);
            onMoveFolder(folderId, null);
          }}
          className={`mx-2 mt-1.5 px-2.5 py-1.5 rounded-lg border border-dashed flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors shrink-0 ${
            folderDropState?.sourceId === 'root'
              ? 'border-[var(--st-accent)] bg-[var(--st-accent)]/20 text-white'
              : 'border-neutral-600 bg-neutral-900/70 text-neutral-300'
          }`}
        >
          <ArrowUpToLine className="w-3.5 h-3.5 text-[var(--st-accent)]" />
          <span>Move to Root Level</span>
        </div>
      )}

      {/* Scrollable Folder Tree List */}
      <div
        onContextMenu={(e) => {
          if (e.target === e.currentTarget && onFolderAreaContextMenu) {
            e.preventDefault();
            onFolderAreaContextMenu(e);
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5 space-y-0.5"
      >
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

        {/* Inline Root-Level Virtual Folder Creator */}
        {creatingVirtualParentId === null && (
          <div className="flex items-center gap-1.5 px-2 py-1">
            <DashedFolderIcon className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
            <input
              ref={createInputRef}
              type="text"
              data-testid="virtual-folder-create-input"
              value={newVirtualName}
              onChange={(e) => setNewVirtualName(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitCreateVirtual();
                else if (e.key === 'Escape') cancelCreateVirtual();
              }}
              onBlur={commitCreateVirtual}
              placeholder="Virtual folder name…"
              className="flex-1 min-w-0 h-6 px-2 rounded bg-[var(--st-bg-app)] border border-[var(--st-accent)] text-xs text-[var(--st-text)] placeholder:text-[var(--st-text-muted)] focus:outline-none"
            />
          </div>
        )}

        {visibleRoots.length === 0 && creatingVirtualParentId !== null ? (
          <div
            data-testid="folder-tree-empty"
            onContextMenu={(e) => {
              if (onFolderAreaContextMenu) {
                e.preventDefault();
                onFolderAreaContextMenu(e);
              }
            }}
            className="px-2.5 py-5 text-center space-y-2"
          >
            <p className="text-[11px] text-neutral-500">
              {isSearchActive
                ? `No folders or files match “${searchQuery.trim()}”.`
                : 'No folders linked to this project yet.'}
            </p>
            {!isSearchActive && onAddFolderSource && (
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
            {visibleRoots.map((root, idx) => renderTreeNode(root, idx > 0))}
          </div>
        )}
      </div>
    </div>
  );
});

FolderTreePanel.displayName = 'FolderTreePanel';
