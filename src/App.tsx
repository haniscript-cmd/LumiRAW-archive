/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckCircle2,
  Columns,
  Columns2,
  Copy,
  Cpu,
  Download,
  Edit3,
  ExternalLink,
  Film,
  FolderCog,
  FolderOpen,
  FolderPlus,
  Grid,
  HelpCircle,
  Home,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanFace,
  Search,
  Settings,
  Sliders,
  SlidersHorizontal,
  Square,
  Star,
  Tag,
  Trash2,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Category,
  CategoryAvatarCrop,
  ContactSheetCellCrop,
  ContactSheetSlideOverride,
  CustomThemeDefinition,
  DiscoveredSubfolder,
  ExifFacetFilter,
  FileTypeFilter,
  FilterMode,
  FormatFilter,
  GridDisplayMode,
  GridSortBy,
  GridSortDir,
  PanelLayoutSizes,
  PhotoAsset,
  ProjectSource,
  RatingFilter,
  RawQueueItem,
  SessionPersistenceData,
  StudioProject,
  StudioSettings,
  ViewMode,
  WorkspaceId,
} from './types/studio';
import {
  buildTagBindingsMap,
  computeFilteredPhotos,
  computeNextFocusAfterFilteredChange,
  computeNextIndexAfterBatchAdvance,
  computeNextSelection,
  deletePhotosFromCatalog,
  FILE_INPUT_ACCEPT_STRING,
  FileTagBinding,
  filterCategoriesByPrefix,
  isSupportedPhotoExtension,
  normalizeShortcutKey,
  pairFilesIntoAssets,
  RawFileEntry,
  reorderCategories,
  resolveCategoryByQuickKey,
  rotatePhotos,
  toggleCategoryOnPhotos,
} from './utils/cullingLogic';
import {
  isPhotoEdited,
  parseXmpSidecarText,
  partitionMediaAndSidecars,
} from './utils/xmpSidecar';
import {
  applyHistoryCommand,
  arraysEqualString,
  CullingHistoryCommand,
  CullingHistoryMap,
  formatHistoryFeedback,
  popRedoCommand,
  popUndoCommand,
  pushHistoryCommand,
  resolveRapidTagPlacement,
  stripBlobsFromPhoto,
} from './utils/cullingHistory';
import {
  launchExternalEditor,
  launchExternalEditorByPath,
  normalizeExternalEditors,
} from './utils/externalEditors';
import { ExternalEditorId } from './types/studio';
import {
  ExtractedExifFields,
  NefWorkerPool,
  readBinaryExifSummary,
} from './utils/nefExtractor';
import {
  computeMissingFolderTagNames,
  computeUnseenSubfolders,
  formatHoverExifReadout,
  joinTargetFilePath,
  matchesFileTypeFilter,
  normalizeRelativeSubfolderKey,
  readJpegDimensionsFromBytes,
  updatePhotoPathsAfterTransfer,
} from './utils/releasePolish';
import {
  DEFAULT_CATEGORIES,
  generateSampleStudioAssets,
} from './utils/sampleStudioGenerator';
import {
  applySessionToAssets,
  clearSavedStudioSessionFromIndexedDB,
  DEFAULT_PANEL_LAYOUT_SIZES,
  exportSessionJsonFile,
  flushSessionWithTimeout,
  loadFullStudioSessionFromIndexedDB,
  loadPanelLayoutSizes,
  loadSessionFromLocal,
  saveFullStudioSessionToIndexedDB,
  saveLightweightProjectsMetaToLocal,
  savePanelLayoutSizes,
  saveSessionToLocal,
} from './utils/sessionStorage';
import { CategorySidebar } from './components/CategorySidebar';
import { VirtualPhotoGrid } from './components/VirtualPhotoGrid';
import { LoupeContextMenuActions, LoupeViewer } from './components/LoupeViewer';
import { HoldToTagHud } from './components/HoldToTagHud';
import { QuickCreateTagModal } from './components/QuickCreateTagModal';
import { ResizeHandle } from './components/ResizeHandle';
import { ContactSheetModal } from './components/ContactSheetModal';
import {
  ExportOrganizeCompletionInfo,
  ExportOrganizeView,
} from './components/ExportOrganizeView';
import {
  applyMovedPhotoPathUpdates,
  ExportOutputFormat,
  ExportSourceScope,
  MovedPhotoPathUpdate,
} from './utils/exportOrganizeEngine';
import {
  computeRelativePathFromRoot,
  normalizeDiskPath,
  rehydrateProjectPaths,
} from './utils/pathRehydration';
import {
  addItemsToRawQueue,
  photoAssetToRawQueueItem,
} from './utils/rawConverterQueue';
import { decodeFullRawSensorToBlob } from './utils/rawConverter';
import { ContextMenu, ContextMenuItem, ContextMenuState } from './components/ContextMenu';
import { ProjectSourcesModal } from './components/ProjectSourcesModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { StandaloneExeModal } from './components/StandaloneExeModal';
import {
  applyDiskFolderMoveUpdates,
  applyDiskFolderRenameUpdates,
  assignPhotosToVirtualFolder,
  canMoveFolderIntoTarget,
  createProjectSource,
  createVirtualFolder,
  deduplicatePhotos,
  discoverSubfoldersFromDirHandle,
  discoverSubfoldersFromFileList,
  ensureProjectSources,
  filterPhotosByEnabledSources,
  filterPhotosByFolderIds,
  findParentSourceForFolder,
  getTopLevelResyncRoots,
  groupScannedEntriesBySubfolder,
  mergeIncomingSourcePhotos,
  moveVirtualFolderInTree,
  computeIncrementalResyncDiff,
  normalizeSourceHierarchyFromPaths,
  reconcileResyncedSourcePhotos,
  removeProjectSource,
  resolveSourceDiskPath,
  syncSourcePhotoCounts,
  toggleProjectSourceEnabled,
  normalizeCanonicalDiskPath,
} from './utils/projectSources';
import {
  addCategoryToPhotos,
  clearActiveDraggedFolderId,
  clearActiveDraggedPhotoIds,
  clearInternalDragActive,
  copyPhotosIntoTargetProject,
  decodeDraggedPhotoIds,
  FOLDER_DRAG_MIME,
  getActiveDraggedFolderId,
  getActiveDraggedPhotoIds,
  hasFolderDragPayload,
  hasPhotoDragPayload,
  isInternalDragActive,
  PHOTO_DRAG_MIME,
  transferFolderIntoTargetProject,
} from './utils/gridSelectionAndDrag';
import { DeveloperPasscodeModal } from './components/DeveloperPasscodeModal';
import { DevPerformanceHud } from './components/DevPerformanceHud';
import { GlobalSearchBar } from './components/GlobalSearchBar';
import { LumiLogo } from './components/LumiLogo';
import { SettingsModal } from './components/SettingsModal';
import { SlidingIndicator } from './components/SlidingIndicator';
import { SubfolderPickerModal } from './components/SubfolderPickerModal';
import { TagAvatarCropModal } from './components/TagAvatarCropModal';
import { CompareView } from './components/CompareView';
import { DEFAULT_DEV_TOOLS_STATE, DevToolsState } from './utils/developerMode';
import {
  ProjectModal,
  ProjectModalValues,
  renderProjectIcon,
} from './components/ProjectModal';
import { ProjectHomePopover } from './components/ProjectHomePopover';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
import { resolveComparePair } from './utils/exifAndRating';
import {
  loadRecentProjects,
  normalizeRecentProjectKey,
  openProjectFromElectronDialog,
  openProjectFromFilePath,
  RecentProjectEntry,
  saveProjectToFile,
  saveRecentProjects,
  upsertRecentProject,
} from './utils/projectFile';
import {
  buildLumiMediaUrl,
  getLumiNative,
  isElectronEnvironment,
  logDiskPathFailure,
  LumiUpdateStatus,
  resolvePhotoDiskPath,
} from './utils/nativeBridge';
import { createPrioritizedQueue } from './utils/thumbQueue';
import { clearTrueFullResPreviewCache } from './utils/rawPreviewCache';
import {
  CURRENT_ORIENTATION_SCHEMA_VERSION,
  resolveSafePhotoRotation,
} from './utils/orientationMigration';
import {
  bakeUprightImageBlob,
  orientationTagToDegrees,
  readJpegExifOrientationTag,
  THUMB_JPEG_QUALITY,
  THUMB_MAX_LONG_EDGE,
} from './utils/imageBaking';
import {
  installGlobalErrorHandlers,
  logError,
  logInfo,
  logWarn,
} from './utils/debugLogger';
import {
  generateAutoTagAvatarFromPhoto,
  pickDefaultTagAvatarPhoto,
} from './utils/faceAvatar';
import {
  DEFAULT_STUDIO_SETTINGS,
  loadStudioSettings,
  saveStudioSettings,
} from './utils/settingsStore';
import {
  applyThemeToDocument,
  loadCustomThemes,
  saveCustomThemes,
} from './utils/themeSystem';
import { applyFontSettingsToDocument } from './utils/fontSystem';
import { loadAndRegisterAllUploadedFonts } from './utils/fontStorage';
import {
  copyPhotosToClipboard,
  exportPhotosToDirectory,
} from './utils/externalExport';
import {
  isDesktopWrapperEnvironment,
  pickDirectorySafe,
  startNativeBridgeHeartbeat,
  tryWindowControl,
} from './utils/folderOpener';
import { useHorizontalWheelScroll } from './utils/useHorizontalWheelScroll';
import {
  clampGridColumns,
  sortPhotosForGrid,
} from './utils/workspaceEnhancements';
import { getGridSortLabel, setRatingOnPhotos } from './utils/exifAndRating';

function getInitialCategories(): Category[] {
  if (
    typeof window !== 'undefined' &&
    Array.isArray((window as any).__INITIAL_CATEGORIES__) &&
    (window as any).__INITIAL_CATEGORIES__.length > 0
  ) {
    return (window as any).__INITIAL_CATEGORIES__;
  }
  return [];
}

export default function App() {
  // Multi-Project Workspace State (clean empty zero-state startup)
  const [projects, setProjects] = useState<StudioProject[]>(() => [
    {
      id: 'proj_default_1',
      name: 'Project 1',
      folderName: 'Catalog_1',
      sources: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      categories: getInitialCategories(),
      photos: [],
      contactSheetCrops: {},
      slideOverrides: {},
      viewMode: 'split',
      filterMode: 'all',
      selectedCategoryIds: [],
      excludedCategoryIds: [],
      focusedPhotoId: null,
    },
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>('proj_default_1');
  const [photosOwnerProjectId, setPhotosOwnerProjectId] = useState<string>('proj_default_1');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState<string>('');

  // Active Project Studio State
  const [folderName, setFolderName] = useState<string>('Catalog_1');
  const [dirHandle, setDirHandle] = useState<any | null>(null);
  const [projectSources, setProjectSources] = useState<ProjectSource[]>([]);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const selectedFolderId = selectedFolderIds[0] ?? null;
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(
    () => loadStudioSettings().defaultIncludeSubfolders !== false
  );
  const [sidebarTopTab, setSidebarTopTab] = useState<'catalog' | 'folders'>('catalog');
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const workspaceNavRef = useRef<HTMLElement | null>(null);
  const viewModeGroupRef = useRef<HTMLDivElement | null>(null);
  const [offlineSourceIds, setOfflineSourceIds] = useState<Set<string>>(() => new Set());
  const [removableSourceIds, setRemovableSourceIds] = useState<Set<string>>(() => new Set());
  const [unseenSourceIds, setUnseenSourceIds] = useState<Set<string>>(() => new Set());
  const [rejectedSubfolders, setRejectedSubfolders] = useState<string[]>([]);
  const [rejectedPhotoKeys, setRejectedPhotoKeys] = useState<string[]>([]);
  const [baseTagBindings, setBaseTagBindings] = useState<Record<string, FileTagBinding>>({});
  const [pendingNewSubfolders, setPendingNewSubfolders] = useState<Array<{
    parentSource: ProjectSource;
    relativePath: string;
    name: string;
    diskPath?: string;
    nativeEntries?: Array<{ name: string; size: number; lastModified: number; diskPath: string }>;
  }>>([]);
  const [fileTypeFilter, setFileTypeFilter] = useState<FileTypeFilter>({ kind: 'all' });
  const [hoveredPhotoId, setHoveredPhotoId] = useState<string | null>(null);
  const [defaultProjectsDirFallback, setDefaultProjectsDirFallback] = useState<string>('');
  const [categories, setCategories] = useState<Category[]>(getInitialCategories);
  const [photos, setPhotos] = useState<PhotoAsset[]>([]);
  const [contactSheetCrops, setContactSheetCrops] = useState<
    Record<string, ContactSheetCellCrop>
  >({});
  const [slideOverrides, setSlideOverrides] = useState<
    Record<string, ContactSheetSlideOverride>
  >({});
  const [isSessionRestored, setIsSessionRestored] = useState(false);
  const [lastAutoSaveTime, setLastAutoSaveTime] = useState<number | null>(null);

  // Studio Settings & Dynamic Theme System
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(loadStudioSettings);
  const [customThemes, setCustomThemes] = useState<CustomThemeDefinition[]>(loadCustomThemes);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<string | undefined>(undefined);
  const [loupeFullscreen, setLoupeFullscreen] = useState(false);
  const [loupeShowEdited, setLoupeShowEdited] = useState(false);
  const [loupeCompareMode, setLoupeCompareMode] = useState(false);
  const [avatarCropCategoryId, setAvatarCropCategoryId] = useState<string | null>(null);
  const avatarAttemptedRef = useRef<Set<string>>(new Set());
  const avatarInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    saveStudioSettings(studioSettings);
  }, [studioSettings]);

  useEffect(() => {
    saveCustomThemes(customThemes);
  }, [customThemes]);

  useEffect(() => {
    applyThemeToDocument(studioSettings.themeId, customThemes);
  }, [studioSettings.themeId, customThemes]);

  // Register any locally uploaded Beta preview fonts stored in IndexedDB on startup
  useEffect(() => {
    void loadAndRegisterAllUploadedFonts();
  }, []);

  // Apply active Display / Sans / Mono font families immediately to CSS variables
  useEffect(() => {
    applyFontSettingsToDocument(studioSettings.fonts);
  }, [studioSettings.fonts]);

  useEffect(() => {
    document.documentElement.classList.toggle(
      'reduce-motion',
      studioSettings.enableUiAnimations === false
    );
  }, [studioSettings.enableUiAnimations]);

  useEffect(() => {
    return startNativeBridgeHeartbeat();
  }, []);

  // Built-in GitHub auto-updater state & listeners
  const [updateStatus, setUpdateStatus] = useState<LumiUpdateStatus>({
    state: 'idle',
    currentVersion: '0.1.0',
  });
  const [updateToastDismissed, setUpdateToastDismissed] = useState(false);

  // Session-only hidden Developer & Diagnostics Mode (resets automatically on restart)
  const [isDeveloperMode, setIsDeveloperMode] = useState(false);
  const [devPasscodeOpen, setDevPasscodeOpen] = useState(false);
  const [devToolsState, setDevToolsState] = useState<DevToolsState>(DEFAULT_DEV_TOOLS_STATE);
  const isDeveloperModeRef = useRef(false);
  isDeveloperModeRef.current = isDeveloperMode;
  const handleUpdateDevTools = useCallback((partial: Partial<DevToolsState>) => {
    setDevToolsState((prev) => ({ ...prev, ...partial }));
  }, []);

  useEffect(() => {
    const native = getLumiNative();
    if (!native?.updater) return;
    let mounted = true;
    void native.updater
      .getVersion()
      .then((ver) => {
        if (!mounted || !ver) return;
        setUpdateStatus((prev) => ({ ...prev, currentVersion: ver }));
      })
      .catch(() => {});
    const unsubscribe = native.updater.onStatus((next) => {
      if (!mounted) return;
      setUpdateStatus(next);
      if (next.state === 'available' || next.state === 'downloaded') {
        setUpdateToastDismissed(false);
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  // Sync silent install-on-quit updater preference with Electron main process
  useEffect(() => {
    const native = getLumiNative();
    if (!native?.updater?.setAutoInstallOnQuit) return;
    void native.updater
      .setAutoInstallOnQuit(studioSettings.silentInstallUpdatesOnRestart !== false)
      .catch(() => {});
  }, [studioSettings.silentInstallUpdatesOnRestart]);

  // Non-intrusive automatic update check shortly after launch (Electron only)
  const autoUpdateCheckRanRef = useRef(false);
  useEffect(() => {
    if (autoUpdateCheckRanRef.current) return;
    autoUpdateCheckRanRef.current = true;
    const native = getLumiNative();
    if (!native?.updater || studioSettings.autoCheckUpdatesOnLaunch === false) return;
    const timer = window.setTimeout(() => {
      void native.updater
        ?.checkForUpdates()
        .then((res) => {
          if (res) {
            setUpdateStatus(res);
            if (res.state === 'available' || res.state === 'downloaded') {
              setUpdateToastDismissed(false);
            }
          }
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [studioSettings.autoCheckUpdatesOnLaunch]);

  // Resolve Electron default projects directory (<Documents>/LumiRAW Projects)
  useEffect(() => {
    const native = getLumiNative();
    if (!native?.fs?.getDefaultProjectsDir) return;
    let mounted = true;
    void native.fs
      .getDefaultProjectsDir()
      .then((dir) => {
        if (mounted && dir) setDefaultProjectsDirFallback(dir);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // Detect offline/unreachable root source paths in Electron (e.g., unplugged external drive)
  useEffect(() => {
    const native = getLumiNative();
    if (!native?.fs?.stat) {
      setOfflineSourceIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const sourcesWithPaths = projectSources.filter(
      (s) => s.kind === 'folder' && !s.parentSourceId && Boolean(s.diskPath)
    );
    if (sourcesWithPaths.length === 0) {
      setOfflineSourceIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let cancelled = false;
    void (async () => {
      const nextOffline = new Set<string>();
      for (const s of sourcesWithPaths) {
        try {
          const st = await native.fs.stat(s.diskPath!);
          if (!st?.exists || !st?.isDirectory) {
            nextOffline.add(s.id);
          }
        } catch {
          nextOffline.add(s.id);
        }
      }
      if (!cancelled) {
        setOfflineSourceIds(nextOffline);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectSources]);

  // Detect root source folders located on removable drives (SD card / USB) on Windows Electron
  useEffect(() => {
    const native = getLumiNative();
    if (!native?.fs?.checkRemovableDrives) {
      setRemovableSourceIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const rootDiskSources = projectSources.filter(
      (s) => s.kind === 'folder' && !s.parentSourceId && Boolean(s.diskPath)
    );
    if (rootDiskSources.length === 0) {
      setRemovableSourceIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let cancelled = false;
    void native.fs
      .checkRemovableDrives(rootDiskSources.map((s) => s.diskPath!))
      .then((removablePaths) => {
        if (cancelled) return;
        const setPaths = new Set((removablePaths || []).map((p) => p.toLowerCase()));
        const ids = new Set<string>();
        for (const s of rootDiskSources) {
          if (s.diskPath && setPaths.has(s.diskPath.toLowerCase())) {
            ids.add(s.id);
          }
        }
        setRemovableSourceIds(ids);
      })
      .catch(() => {
        if (!cancelled) setRemovableSourceIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [projectSources]);

  const handleCheckForUpdates = useCallback(async () => {
    const native = getLumiNative();
    if (!native?.updater) {
      setUpdateStatus((prev) => ({
        ...prev,
        state: 'dev-disabled',
        message: 'Auto-updates run inside the installed Windows app (haniscript-cmd/LumiRAW).',
      }));
      return;
    }
    setUpdateStatus((prev) => ({
      ...prev,
      state: 'checking',
      message: 'Checking GitHub Releases…',
    }));
    try {
      const res = await native.updater.checkForUpdates();
      setUpdateStatus(res);
      if (res.state === 'available' || res.state === 'downloaded') {
        setUpdateToastDismissed(false);
      }
    } catch (err: any) {
      setUpdateStatus((prev) => ({
        ...prev,
        state: 'error',
        message: err?.message || 'Unable to check for updates.',
      }));
    }
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    const native = getLumiNative();
    if (!native?.updater) return;
    setUpdateToastDismissed(false);
    setUpdateStatus((prev) => ({
      ...prev,
      state: 'downloading',
      progressPercent: prev.progressPercent || 0,
      message: 'Downloading update…',
    }));
    const res = await native.updater.downloadUpdate();
    if (!res.ok) {
      setUpdateStatus((prev) => ({
        ...prev,
        state: 'error',
        message: res.error || 'Failed to download update.',
      }));
    }
  }, []);

  const handleInstallUpdateNow = useCallback(async () => {
    const native = getLumiNative();
    if (!native?.updater) return;
    await native.updater.installUpdateNow();
  }, []);

  // Bounded RAW thumbnail queue (up to 4 concurrent slots) with viewport prioritization,
  // per-task 8000ms anti-stall watchdog, and project-scoped cancellation
  const rawThumbQueueRef = useRef(
    createPrioritizedQueue<void>(4, {
      perTaskTimeoutMs: 8000,
      onTimeout: (taskId, timeoutMs, projectId) => {
        logWarn(
          'raw',
          `Thumbnail extraction timed out after ${timeoutMs}ms for ${taskId}${projectId ? ` (project ${projectId})` : ''}; freeing slot`
        );
      },
    })
  );
  useEffect(() => {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const limit =
      studioSettings.rawPreviewConcurrency === 2
        ? 2
        : studioSettings.rawPreviewConcurrency === 4
          ? 4
          : hw >= 6
            ? 4
            : 3;
    rawThumbQueueRef.current.setMaxConcurrency(limit);
  }, [studioSettings.rawPreviewConcurrency]);
  const pendingPhotoDimsRef = useRef<Map<string, { width: number; height: number }>>(new Map());
  const photoDimsFlushTimerRef = useRef<number | null>(null);

  const handleVisiblePhotoIdsChange = useCallback((visibleIds: string[]) => {
    rawThumbQueueRef.current.prioritize(visibleIds);
  }, []);

  const handlePhotoDimensionsLoaded = useCallback(
    (photoId: string, width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      pendingPhotoDimsRef.current.set(photoId, { width, height });
      if (photoDimsFlushTimerRef.current !== null) return;
      photoDimsFlushTimerRef.current = window.setTimeout(() => {
        photoDimsFlushTimerRef.current = null;
        if (pendingPhotoDimsRef.current.size === 0) return;
        const batch = new Map(pendingPhotoDimsRef.current);
        pendingPhotoDimsRef.current.clear();
        React.startTransition(() => {
          setPhotos((prev) => {
            let changed = false;
            const next = prev.map((p) => {
              const dims = batch.get(p.id);
              if (!dims) return p;
              const nextRatio = dims.width / dims.height;
              if (
                p.width === dims.width &&
                p.height === dims.height &&
                typeof p.aspectRatio === 'number' &&
                Math.abs(p.aspectRatio - nextRatio) < 0.005
              ) {
                return p;
              }
              changed = true;
              return {
                ...p,
                width: dims.width,
                height: dims.height,
                aspectRatio: nextRatio,
                exif:
                  !p.exif.dimensions || p.exif.dimensions === '0 × 0'
                    ? { ...p.exif, dimensions: `${dims.width} × ${dims.height}` }
                    : p.exif,
              };
            });
            return changed ? next : prev;
          });
        });
      }, 120);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (photoDimsFlushTimerRef.current !== null) {
        window.clearTimeout(photoDimsFlushTimerRef.current);
      }
    };
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<StudioSettings>) => {
    setStudioSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleResetSettings = useCallback(() => {
    setStudioSettings({ ...DEFAULT_STUDIO_SETTINGS });
  }, []);

  const handleSaveCustomTheme = useCallback((theme: CustomThemeDefinition) => {
    setCustomThemes((prev) => [...prev, theme]);
  }, []);

  const handleDeleteCustomTheme = useCallback((themeId: string) => {
    setCustomThemes((prev) => prev.filter((t) => t.id !== themeId));
    setStudioSettings((prev) =>
      prev.themeId === themeId ? { ...prev, themeId: 'dark-lime' } : prev
    );
  }, []);

  // Navigation & Filtering State
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [excludedCategoryIds, setExcludedCategoryIds] = useState<string[]>([]);
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>(null);
  const [exifFacetFilter, setExifFacetFilter] = useState<ExifFacetFilter>(null);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [thumbnailSize, setThumbnailSize] = useState(220);
  const [gridCols, setGridCols] = useState(() => clampGridColumns(loadStudioSettings().defaultGridCols));
  const [gridDisplayMode, setGridDisplayMode] = useState<GridDisplayMode>(() => loadStudioSettings().defaultGridDisplayMode);
  const [gridSortBy, setGridSortBy] = useState<GridSortBy>(() => loadStudioSettings().defaultGridSortBy);
  const [gridSortDir, setGridSortDir] = useState<GridSortDir>(() => loadStudioSettings().defaultGridSortDir);
  const [gridColumns, setGridColumns] = useState(() => clampGridColumns(loadStudioSettings().defaultGridCols));
  const [autoAdvance, setAutoAdvance] = useState(() => loadStudioSettings().defaultAutoAdvance);
  const [activeBank, setActiveBank] = useState(0);
  const globalSearchInputRef = useRef<HTMLInputElement>(null);
  const projectTabsWheelRef = useHorizontalWheelScroll<HTMLDivElement>();
  const [projectTabsScrollEl, setProjectTabsScrollEl] = useState<HTMLDivElement | null>(null);
  const setProjectTabsScrollRef = useCallback(
    (el: HTMLDivElement | null) => {
      projectTabsWheelRef(el);
      setProjectTabsScrollEl((prev) => (prev === el ? prev : el));
    },
    [projectTabsWheelRef]
  );
  const [isProjectTabsOverflowing, setIsProjectTabsOverflowing] = useState(false);
  const [homeMenuOpen, setHomeMenuOpen] = useState(false);
  const homeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>(loadRecentProjects);
  const secondaryToolbarWheelRef = useHorizontalWheelScroll<HTMLDivElement>();
  const ctrlTagAccumulatedRef = useRef<boolean>(false);
  const [subfolderPrompt, setSubfolderPrompt] = useState<{
    rootFolderName: string;
    rootEntries: RawFileEntry[];
    rootDirHandle: any | null;
    rootDiskPath?: string;
    subfolders: DiscoveredSubfolder[];
    intent: { mode: 'auto' | 'append' | 'replace' | 'resync'; resyncSourceId?: string };
  } | null>(null);

  // Selection & Focus State
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(() => new Set());
  const [focusedPhotoId, setFocusedPhotoId] = useState<string | null>(null);
  const [lastAnchorId, setLastAnchorId] = useState<string | null>(null);

  // Resizable Panel Layout Sizes (persisted in localStorage)
  const [panelSizes, setPanelSizes] = useState<PanelLayoutSizes>(loadPanelLayoutSizes);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const splitGridElRef = useRef<HTMLDivElement | null>(null);
  const splitLoupeElRef = useRef<HTMLDivElement | null>(null);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const cullingHistoryRef = useRef<CullingHistoryMap>({});
  const [cullingHistoryTick, setCullingHistoryTick] = useState(0);

  useEffect(() => {
    const t = window.setTimeout(() => savePanelLayoutSizes(panelSizes), 220);
    return () => window.clearTimeout(t);
  }, [panelSizes]);

  // Hold-to-Tag HUD, Freeze Mode (Alt+Shift), Prefix Search & Quick Create Tag (Alt+Ctrl) State
  const [isHoldingAlt, setIsHoldingAlt] = useState(false);
  const [isHudFrozen, setIsHudFrozen] = useState(false);
  const [hudSearchQuery, setHudSearchQuery] = useState('');
  const [stagedPhotoCategories, setStagedPhotoCategories] = useState<Record<
    string,
    string[]
  > | null>(null);
  const [modifiedDuringHold, setModifiedDuringHold] = useState(false);
  const holdStartFocusedIdRef = useRef<string | null>(null);
  const preHoldPhotoCategoriesRef = useRef<Record<string, string[]> | null>(null);
  const freezeArmedRef = useRef<boolean>(false);
  const pendingHoldUsageIdsRef = useRef<Set<string>>(new Set());
  const altGraphHeldRef = useRef<boolean>(false);
  const holdCategoriesSnapshotRef = useRef<Category[] | null>(null);

  const [quickCreateTagOpen, setQuickCreateTagOpen] = useState(false);
  const [quickCreateInitialName, setQuickCreateInitialName] = useState('');

  // Active Full-Window Workspace, Modals, RAW Converter Queue, Context Menu & Undo Delete State
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('catalog');
  const [isDesktopApp] = useState<boolean>(() => isDesktopWrapperEnvironment());
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [contactSheetScopedPhotoIds, setContactSheetScopedPhotoIds] = useState<string[] | null>(
    null
  );
  const [organizerScopedPhotoIds, setOrganizerScopedPhotoIds] = useState<string[] | null>(null);
  const [exportInitialFormat, setExportInitialFormat] = useState<ExportOutputFormat | undefined>(undefined);
  const [exportInitialScope, setExportInitialScope] = useState<ExportSourceScope | undefined>(undefined);
  const [exportInitialFolderId, setExportInitialFolderId] = useState<string | undefined>(undefined);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [creatingNestedVirtualParentId, setCreatingNestedVirtualParentId] = useState<string | null>(null);
  const [navDropTarget, setNavDropTarget] = useState<string | null>(null);
  const [projectSourcesOpen, setProjectSourcesOpen] = useState(false);
  const [projectModalState, setProjectModalState] = useState<{
    open: boolean;
    mode: 'new' | 'edit';
    projectId: string | null;
  }>({ open: false, mode: 'new', projectId: null });
  const [unsavedDialog, setUnsavedDialog] = useState<{
    open: boolean;
    kind: 'close-tab' | 'quit-app';
    projectId?: string | null;
    title: string;
    description: string;
  } | null>(null);
  const [compareLeftId, setCompareLeftId] = useState<string | null>(null);
  const [compareRightId, setCompareRightId] = useState<string | null>(null);
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const prevViewModeBeforeCompareRef = useRef<'grid' | 'loupe' | 'split'>('loupe');
  useEffect(() => {
    if (viewMode !== 'compare') {
      prevViewModeBeforeCompareRef.current = viewMode;
    }
  }, [viewMode]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exeBuilderOpen, setExeBuilderOpen] = useState(false);
  const [rawQueue, setRawQueue] = useState<RawQueueItem[]>([]);
  const [lastExportDirHandle, setLastExportDirHandle] = useState<any | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [deletedBatches, setDeletedBatches] = useState<PhotoAsset[][]>([]);
  const pendingImportIntentRef = useRef<{
    mode: 'auto' | 'append' | 'replace' | 'resync';
    resyncSourceId?: string;
  }>({ mode: 'auto' });

  // Drag & Drop + Worker Import Progress State
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    processed: number;
    total: number;
    activeFilename: string;
    projectId?: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const extractionRunSeqRef = useRef(0);
  const extractionRunRef = useRef<{
    projectId: string;
    runId: number;
    abortController: AbortController;
  } | null>(null);

  const cancelActiveExtraction = useCallback((targetProjectId?: string) => {
    const current = extractionRunRef.current;
    const pid = targetProjectId || current?.projectId;
    if (current && (!targetProjectId || current.projectId === targetProjectId)) {
      if (!current.abortController.signal.aborted) {
        current.abortController.abort();
      }
      extractionRunRef.current = null;
      setImportProgress(null);
    }
    if (pid) {
      rawThumbQueueRef.current.cancelProject(pid);
    } else {
      rawThumbQueueRef.current.cancelAll();
      setImportProgress(null);
    }
  }, []);

  const workerPoolRef = useRef<NefWorkerPool | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const liveObjectUrlsSetRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);

  // Initialize Web Worker Pool & Beta Diagnostics Error Handlers
  useEffect(() => {
    const uninstallLogs = installGlobalErrorHandlers();
    workerPoolRef.current = new NefWorkerPool();
    return () => {
      uninstallLogs();
      workerPoolRef.current?.destroy();
      clearTrueFullResPreviewCache();
      for (const u of objectUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      objectUrlsRef.current = [];
      liveObjectUrlsSetRef.current.clear();
    };
  }, []);

  // Clear Alt Hold-to-Tag state when window loses focus/visibility, while keeping background extraction running unpaused
  useEffect(() => {
    const clearAltHoldOnBlur = () => {
      altGraphHeldRef.current = false;
      holdCategoriesSnapshotRef.current = null;
      setIsHoldingAlt(false);
      setModifiedDuringHold(false);
      holdStartFocusedIdRef.current = null;
    };
    const handleVisibilityChange = () => {
      const hidden = document.hidden || document.visibilityState === 'hidden';
      if (hidden) {
        clearAltHoldOnBlur();
      }
    };
    window.addEventListener('blur', clearAltHoldOnBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('blur', clearAltHoldOnBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Restore full persisted session (projects, uploaded photos, blobs, tags, rotations, crops, categories) from IndexedDB + localStorage on mount
  useEffect(() => {
    let cancelled = false;
    loadFullStudioSessionFromIndexedDB()
      .then((restored) => {
        if (cancelled) return;
        if (restored) {
          if (restored.dirHandle) {
            setDirHandle(restored.dirHandle);
          }
          if (Array.isArray(restored.projects) && restored.projects.length > 0) {
            const normalizedProjects = restored.projects.map((p) => {
              const deduped = deduplicatePhotos(p.photos || []);
              if (deduped.removedCount > 0 || deduped.repairedIds > 0) {
                logWarn('import', `Sanitized restored project "${p.name}"`, {
                  removedDuplicates: deduped.removedCount,
                  repairedIds: deduped.repairedIds,
                });
              }
              const ensured = ensureProjectSources(
                p.folderName,
                p.dirHandle || null,
                deduped.photos,
                p.sources
              );
              const rehydrated = rehydrateProjectPaths({
                sources: ensured.sources,
                photos: ensured.photos,
              });
              if (rehydrated.repairedCount > 0) {
                logInfo('import', `Rehydrated ${rehydrated.repairedCount} disk path(s) in "${p.name}"`);
              }
              return {
                ...p,
                sources: rehydrated.sources,
                photos: rehydrated.photos,
              };
            });
            setProjects(normalizedProjects);
            const targetProj =
              normalizedProjects.find((p) => p.id === restored.activeProjectId) ||
              normalizedProjects[0];
            setActiveProjectId(targetProj.id);
            setPhotosOwnerProjectId(targetProj.id);
            setFolderName(targetProj.folderName);
            setDirHandle(targetProj.dirHandle || restored.dirHandle || null);
            setProjectSources(targetProj.sources || []);
            setRejectedSubfolders(targetProj.rejectedSubfolders || []);
            setRejectedPhotoKeys(targetProj.rejectedPhotoKeys || []);
            setBaseTagBindings(targetProj.tagBindings || {});
            setCategories(Array.isArray(targetProj.categories) ? targetProj.categories : []);
            setPhotos(targetProj.photos);
            setContactSheetCrops(targetProj.contactSheetCrops || {});
            setSlideOverrides(targetProj.slideOverrides || {});
            if (targetProj.viewMode) setViewMode(targetProj.viewMode);
            if (targetProj.filterMode) setFilterMode(targetProj.filterMode);
            setSelectedCategoryIds(targetProj.selectedCategoryIds || []);
            setExcludedCategoryIds(targetProj.excludedCategoryIds || []);
            const firstId = targetProj.focusedPhotoId || targetProj.photos[0]?.id || null;
            setFocusedPhotoId(firstId);
            setSelectedPhotoIds(firstId ? new Set([firstId]) : new Set());
          } else {
            const deduped = deduplicatePhotos(restored.photos || []);
            if (deduped.removedCount > 0 || deduped.repairedIds > 0) {
              logWarn('import', `Sanitized restored legacy session "${restored.folderName}"`, {
                removedDuplicates: deduped.removedCount,
                repairedIds: deduped.repairedIds,
              });
            }
            const ensured = ensureProjectSources(
              restored.folderName,
              restored.dirHandle || null,
              deduped.photos
            );
            const rehydrated = rehydrateProjectPaths({
              sources: ensured.sources,
              photos: ensured.photos,
            });
            setFolderName(restored.folderName);
            setProjectSources(rehydrated.sources);
            if (restored.categories.length > 0) {
              setCategories(restored.categories);
            }
            setPhotos(rehydrated.photos);
            if (restored.contactSheetCrops) {
              setContactSheetCrops(restored.contactSheetCrops);
            }
            if (restored.slideOverrides) {
              setSlideOverrides(restored.slideOverrides);
            }
            if (restored.viewMode) {
              setViewMode(restored.viewMode);
            }
            if (restored.filterMode) {
              setFilterMode(restored.filterMode);
            }
            if (restored.selectedCategoryIds) {
              setSelectedCategoryIds(restored.selectedCategoryIds);
            }
            if (restored.excludedCategoryIds) {
              setExcludedCategoryIds(restored.excludedCategoryIds);
            }
            if (ensured.photos.length > 0) {
              setFocusedPhotoId(ensured.photos[0].id);
              setSelectedPhotoIds(new Set([ensured.photos[0].id]));
            } else {
              setFocusedPhotoId(null);
              setSelectedPhotoIds(new Set());
            }
          }
          setLastAutoSaveTime(Date.now());
        } else {
          // Fallback to localStorage metadata if IndexedDB is empty
          const saved = loadSessionFromLocal(folderName);
          if (saved) {
            if (saved.categories.length > 0) {
              setCategories(saved.categories);
            }
            if (saved.contactSheetCrops) {
              setContactSheetCrops(saved.contactSheetCrops);
            }
            setPhotos((prev) => applySessionToAssets(prev, saved));
          }
        }
        setIsSessionRestored(true);
      })
      .catch(() => {
        if (!cancelled) setIsSessionRestored(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isImportingBatch = importProgress !== null;

  // Keep latest focusedPhotoId in a ref so navigating photos never rebuilds syncedProjects or triggers auto-save stalls
  const focusedPhotoIdRef = useRef<string | null>(focusedPhotoId);
  focusedPhotoIdRef.current = focusedPhotoId;

  // Keep active project's sources counts synchronized with live photos array
  const liveProjectSources = useMemo(
    () => syncSourcePhotoCounts(projectSources, photos),
    [projectSources, photos]
  );

  // File-bound tag identity index keyed by durable fileFingerprint (survives moves/renames/relocations)
  const liveTagBindings = useMemo(
    () => buildTagBindingsMap(photos, baseTagBindings),
    [photos, baseTagBindings]
  );

  // Keep active project synchronized inside `projects` array ONLY when `photos` belongs to `activeProjectId`
  // (prevents Project B's tab/sidebar from briefly flashing Project A's photo count on tab switch)
  const syncedProjects = useMemo(() => {
    const isOwnerSynced = photosOwnerProjectId === activeProjectId;
    return projects.map((proj) =>
      proj.id === activeProjectId && isOwnerSynced
        ? {
            ...proj,
            folderName,
            dirHandle,
            sources: liveProjectSources,
            categories,
            photos,
            contactSheetCrops,
            slideOverrides,
            viewMode,
            filterMode,
            selectedCategoryIds,
            excludedCategoryIds,
            rejectedSubfolders,
            rejectedPhotoKeys,
            tagBindings: liveTagBindings,
            focusedPhotoId: focusedPhotoIdRef.current,
          }
        : proj
    );
  }, [
    projects,
    activeProjectId,
    photosOwnerProjectId,
    folderName,
    dirHandle,
    liveProjectSources,
    categories,
    photos,
    contactSheetCrops,
    slideOverrides,
    viewMode,
    filterMode,
    selectedCategoryIds,
    excludedCategoryIds,
    rejectedSubfolders,
    rejectedPhotoKeys,
    liveTagBindings,
  ]);

  // Other projects that have tags — ONLY depends on `projects` & `activeProjectId`, never active project edits!
  const otherProjectsWithTags = useMemo(
    () =>
      projects
        .filter((p) => p.id !== activeProjectId && p.categories.length > 0)
        .map((p) => ({
          id: p.id,
          name: p.name,
          categories: p.categories,
        })),
    [projects, activeProjectId]
  );

  // Debounced non-blocking auto-save (never blocks UI thread with giant localStorage JSON.stringify or arrow-key churn)
  const latestSavePayloadRef = useRef({
    folderName,
    categories,
    photos,
    contactSheetCrops,
    slideOverrides,
    viewMode,
    filterMode,
    selectedCategoryIds,
    excludedCategoryIds,
    focusedPhotoId,
    autoAdvance,
    thumbnailSize,
    syncedProjects,
    activeProjectId,
    dirHandle,
  });
  latestSavePayloadRef.current = {
    folderName,
    categories,
    photos,
    contactSheetCrops,
    slideOverrides,
    viewMode,
    filterMode,
    selectedCategoryIds,
    excludedCategoryIds,
    focusedPhotoId,
    autoAdvance,
    thumbnailSize,
    syncedProjects,
    activeProjectId,
    dirHandle,
  };

  const flushSessionNow = useCallback(
    (override?: { projects?: StudioProject[]; activeProjectId?: string }): Promise<boolean> => {
      const snap = latestSavePayloadRef.current;
      const nextProjects = override?.projects ?? snap.syncedProjects;
      const nextActiveId = override?.activeProjectId ?? snap.activeProjectId;
      saveLightweightProjectsMetaToLocal(nextProjects, nextActiveId);
      saveSessionToLocal(
        snap.folderName,
        snap.categories,
        snap.photos,
        snap.contactSheetCrops,
        snap.slideOverrides,
        snap.excludedCategoryIds
      );
      return saveFullStudioSessionToIndexedDB(
        {
          folderName: snap.folderName,
          categories: snap.categories,
          photos: snap.photos,
          contactSheetCrops: snap.contactSheetCrops,
          slideOverrides: snap.slideOverrides,
          viewMode: snap.viewMode,
          filterMode: snap.filterMode,
          selectedCategoryIds: snap.selectedCategoryIds,
          excludedCategoryIds: snap.excludedCategoryIds,
          focusedPhotoId: snap.focusedPhotoId,
          autoAdvance: snap.autoAdvance,
          thumbnailSize: snap.thumbnailSize,
          savedAt: Date.now(),
          projects: nextProjects,
          activeProjectId: nextActiveId,
          dirHandle: snap.dirHandle,
        },
        true
      ).then((ok) => {
        if (ok) {
          setLastAutoSaveTime((prev) => prev || Date.now());
        }
        return ok;
      });
    },
    []
  );

  // Persist lightweight localStorage backup only when leaving/hiding the tab (never stalls interactive culling)
  useEffect(() => {
    const flushLightweightMeta = () => {
      const snap = latestSavePayloadRef.current;
      saveLightweightProjectsMetaToLocal(snap.syncedProjects, snap.activeProjectId);
    };
    const handleVisibility = () => {
      if (document.hidden) flushLightweightMeta();
    };
    window.addEventListener('pagehide', flushLightweightMeta);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushLightweightMeta);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!isSessionRestored || isImportingBatch || studioSettings.autoSaveProject === false) return;

    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      const snap = latestSavePayloadRef.current;
      const runSave = () => {
        saveSessionToLocal(
          snap.folderName,
          snap.categories,
          snap.photos,
          snap.contactSheetCrops,
          snap.slideOverrides,
          snap.excludedCategoryIds
        );
        saveFullStudioSessionToIndexedDB(
          {
            folderName: snap.folderName,
            categories: snap.categories,
            photos: snap.photos,
            contactSheetCrops: snap.contactSheetCrops,
            slideOverrides: snap.slideOverrides,
            viewMode: snap.viewMode,
            filterMode: snap.filterMode,
            selectedCategoryIds: snap.selectedCategoryIds,
            excludedCategoryIds: snap.excludedCategoryIds,
            focusedPhotoId: snap.focusedPhotoId,
            autoAdvance: snap.autoAdvance,
            thumbnailSize: snap.thumbnailSize,
            savedAt: Date.now(),
            projects: snap.syncedProjects,
            activeProjectId: snap.activeProjectId,
            dirHandle: snap.dirHandle,
          },
          true
        ).then(() => {
          // Only set once when null so background auto-saves never force pointless full-App re-renders
          setLastAutoSaveTime((prev) => prev || Date.now());
        });
      };

      if (typeof (window as any).requestIdleCallback === 'function') {
        idleId = (window as any).requestIdleCallback(runSave, { timeout: 2000 });
      } else {
        runSave();
      }
    }, 1400);

    return () => {
      window.clearTimeout(timer);
      if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
        (window as any).cancelIdleCallback(idleId);
      }
    };
  }, [
    isSessionRestored,
    isImportingBatch,
    folderName,
    categories,
    photos,
    contactSheetCrops,
    slideOverrides,
    viewMode,
    filterMode,
    selectedCategoryIds,
    excludedCategoryIds,
    autoAdvance,
    thumbnailSize,
    activeProjectId,
    projects.length,
    studioSettings.autoSaveProject,
  ]);

  // Hide photos belonging to toggled-off sources without deleting their tags or metadata
  const visibleSourcePhotos = useMemo(
    () => filterPhotosByEnabledSources(photos, liveProjectSources),
    [photos, liveProjectSources]
  );

  // Narrow further by selected node(s) in Folder Tree (combines cleanly with all Catalog & Tag filters)
  const folderScopedPhotos = useMemo(
    () =>
      filterPhotosByFolderIds(
        visibleSourcePhotos,
        liveProjectSources,
        selectedFolderIds,
        includeSubfolders
      ),
    [visibleSourcePhotos, liveProjectSources, selectedFolderIds, includeSubfolders]
  );

  // Compute visible filtered AND sorted photos (including disabled sources, folder tree, file type, excluded tags, rating & EXIF facets)
  const filteredPhotos = useMemo(() => {
    const base = computeFilteredPhotos(
      folderScopedPhotos,
      filterMode,
      selectedCategoryIds,
      formatFilter,
      searchQuery,
      excludedCategoryIds,
      ratingFilter,
      exifFacetFilter
    );
    const typed =
      fileTypeFilter.kind === 'all'
        ? base
        : base.filter((p) => matchesFileTypeFilter(p, fileTypeFilter));
    return sortPhotosForGrid(typed, categories, gridSortBy, gridSortDir);
  }, [
    folderScopedPhotos,
    filterMode,
    selectedCategoryIds,
    formatFilter,
    fileTypeFilter,
    searchQuery,
    excludedCategoryIds,
    ratingFilter,
    exifFacetFilter,
    categories,
    gridSortBy,
    gridSortDir,
  ]);

  // Cross-folder fallback search matches (shown below primary scope matches with folder badges)
  const crossFolderSearchFallback = useMemo(() => {
    if (searchQuery.trim().length === 0) return [];
    const primaryIds = new Set(filteredPhotos.map((p) => p.id));
    const projectMatches = computeFilteredPhotos(
      visibleSourcePhotos,
      'all',
      [],
      'ALL',
      searchQuery
    );
    const outside = projectMatches.filter((p) => !primaryIds.has(p.id));
    return sortPhotosForGrid(outside, categories, gridSortBy, gridSortDir);
  }, [searchQuery, filteredPhotos, visibleSourcePhotos, categories, gridSortBy, gridSortDir]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; tone?: 'amber' | 'rose' | 'sky'; onRemove: () => void }> = [];
    if (selectedFolderIds.length === 1) {
      const folderNode = liveProjectSources.find((s) => s.id === selectedFolderIds[0]);
      if (folderNode) {
        chips.push({
          id: `folder-${selectedFolderIds[0]}`,
          label: `Folder: ${folderNode.name}`,
          onRemove: () => setSelectedFolderIds([]),
        });
      }
    } else if (selectedFolderIds.length > 1) {
      chips.push({
        id: 'folders-multi',
        label: `Folders: ${selectedFolderIds.length} selected`,
        onRemove: () => setSelectedFolderIds([]),
      });
    }
    if (filterMode === 'untagged') {
      chips.push({ id: 'mode-untagged', label: 'Untagged', onRemove: () => setFilterMode('all') });
    } else if (filterMode === 'tagged') {
      chips.push({ id: 'mode-tagged', label: 'Tagged', onRemove: () => setFilterMode('all') });
    } else if (filterMode === 'edited') {
      chips.push({ id: 'mode-edited', label: 'Edited', tone: 'amber', onRemove: () => setFilterMode('all') });
    } else if (filterMode === 'rejected') {
      chips.push({ id: 'mode-rejected', label: 'Rejected', tone: 'rose', onRemove: () => setFilterMode('all') });
    }
    if (ratingFilter) {
      const label =
        ratingFilter === 'unrated'
          ? 'Unrated'
          : `${ratingFilter.mode === 'gte' ? '≥' : ''}${'★'.repeat(ratingFilter.stars)}`;
      chips.push({ id: 'rating', label, tone: 'amber', onRemove: () => setRatingFilter(null) });
    }
    if (exifFacetFilter) {
      chips.push({
        id: `exif-${exifFacetFilter.key}`,
        label: exifFacetFilter.value,
        tone: 'sky',
        onRemove: () => setExifFacetFilter(null),
      });
    }
    if (fileTypeFilter.kind !== 'all') {
      chips.push({
        id: 'file-type',
        label:
          fileTypeFilter.kind === 'jpeg'
            ? 'JPEG'
            : fileTypeFilter.ext
            ? `RAW (.${fileTypeFilter.ext})`
            : 'RAW',
        onRemove: () => setFileTypeFilter({ kind: 'all' }),
      });
    }
    for (const cid of selectedCategoryIds) {
      const cat = categories.find((c) => c.id === cid);
      if (cat) {
        chips.push({
          id: `tag-${cid}`,
          label: cat.name,
          onRemove: () => setSelectedCategoryIds((prev) => prev.filter((id) => id !== cid)),
        });
      }
    }
    for (const cid of excludedCategoryIds) {
      const cat = categories.find((c) => c.id === cid);
      if (cat) {
        chips.push({
          id: `excl-${cid}`,
          label: `− ${cat.name}`,
          tone: 'rose',
          onRemove: () => setExcludedCategoryIds((prev) => prev.filter((id) => id !== cid)),
        });
      }
    }
    if (formatFilter !== 'ALL') {
      chips.push({
        id: 'format',
        label: formatFilter,
        onRemove: () => setFormatFilter('ALL'),
      });
    }
    if (searchQuery.trim().length > 0) {
      chips.push({
        id: 'search',
        label: `"${searchQuery.trim()}"`,
        onRemove: () => handleSearchQueryChange(''),
      });
    }
    return chips;
  }, [
    selectedFolderIds,
    liveProjectSources,
    filterMode,
    ratingFilter,
    exifFacetFilter,
    fileTypeFilter,
    selectedCategoryIds,
    excludedCategoryIds,
    formatFilter,
    searchQuery,
    categories,
  ]);

  // Track previous filteredPhotos so removing a photo from a filtered category advances to the next photo at the same index instead of jumping to index 0
  const prevFilteredPhotosRef = useRef<PhotoAsset[]>(filteredPhotos);
  // Tracks when the user intentionally deselected all photos via Ctrl+Click so the focus recovery effect doesn't immediately re-select photo #1
  const userClearedSelectionRef = useRef(false);
  // Decouple Loupe & pre-search scroll/selection while user types in Grid Search
  const preSearchStateRef = useRef<{
    focusedPhotoId: string | null;
    selectedPhotoIds: Set<string>;
    scrollTop: number;
  } | null>(null);
  const lastSearchQueryRef = useRef(searchQuery);
  const gridScrollTopRef = useRef(0);
  const restoreGridScrollTopRef = useRef<number | null>(null);
  const restoreScrollSeqRef = useRef(0);
  const [restoreScrollRequest, setRestoreScrollRequest] = useState<{ seq: number; top: number } | null>(null);
  const lastExplicitLoupePhotoIdRef = useRef<string | null>(focusedPhotoId);
  const justRestoredFromSearchRef = useRef(false);

  const handleGridScrollTopChange = useCallback((top: number) => {
    gridScrollTopRef.current = top;
  }, []);

  // Synchronous search updater so clearing search restores scrollTop & selection in the EXACT same render cycle
  const handleSearchQueryChange = useCallback((nextRaw: string) => {
    const prevQ = lastSearchQueryRef.current.trim();
    const nextQ = nextRaw.trim();
    lastSearchQueryRef.current = nextRaw;

    if (!prevQ && nextQ) {
      preSearchStateRef.current = {
        focusedPhotoId: focusedPhotoIdRef.current,
        selectedPhotoIds: new Set(selectedPhotoIdsRef.current),
        scrollTop: gridScrollTopRef.current,
      };
    } else if (prevQ && !nextQ && preSearchStateRef.current) {
      const saved = preSearchStateRef.current;
      preSearchStateRef.current = null;
      justRestoredFromSearchRef.current = true;
      restoreGridScrollTopRef.current = saved.scrollTop;
      const nextSeq = ++restoreScrollSeqRef.current;
      setRestoreScrollRequest({ seq: nextSeq, top: saved.scrollTop });
      if (saved.focusedPhotoId) {
        setFocusedPhotoId(saved.focusedPhotoId);
        lastExplicitLoupePhotoIdRef.current = saved.focusedPhotoId;
      }
      if (saved.selectedPhotoIds.size > 0) {
        setSelectedPhotoIds(saved.selectedPhotoIds);
      }
    }
    setSearchQuery(nextRaw);
  }, []);

  const handleNavigateToFallbackFolder = useCallback((sourceId: string | null) => {
    if (!sourceId) return;
    setSelectedFolderIds([sourceId]);
  }, []);

  useEffect(() => {
    const prevFiltered = prevFilteredPhotosRef.current;
    const listChanged = prevFiltered !== filteredPhotos;
    prevFilteredPhotosRef.current = filteredPhotos;

    if (listChanged) {
      userClearedSelectionRef.current = false;
    }

    // Do NOT jump or blank focused/Loupe photo while typing in Grid Search
    if (searchQuery.trim().length > 0) {
      return;
    }

    if (justRestoredFromSearchRef.current) {
      justRestoredFromSearchRef.current = false;
      if (focusedPhotoId && filteredPhotos.some((p) => p.id === focusedPhotoId)) {
        return;
      }
    }

    if (filteredPhotos.length === 0) {
      setFocusedPhotoId(null);
      return;
    }
    if (!focusedPhotoId && userClearedSelectionRef.current && !listChanged) {
      return;
    }
    const stillVisible =
      focusedPhotoId && filteredPhotos.some((p) => p.id === focusedPhotoId);
    if (!stillVisible) {
      const nextId =
        computeNextFocusAfterFilteredChange(prevFiltered, filteredPhotos, focusedPhotoId) ||
        filteredPhotos[0].id;
      setFocusedPhotoId(nextId);
      setSelectedPhotoIds(new Set([nextId]));
      setLastAnchorId(nextId);
    }
  }, [filteredPhotos, focusedPhotoId, searchQuery]);

  // Keep Loupe stable on the last explicitly viewed photo while typing in Grid Search
  useEffect(() => {
    if (searchQuery.trim().length === 0 && focusedPhotoId) {
      lastExplicitLoupePhotoIdRef.current = focusedPhotoId;
    }
  }, [focusedPhotoId, searchQuery]);

  const focusedPhotoIndex = useMemo(() => {
    if (!focusedPhotoId) return -1;
    return filteredPhotos.findIndex((p) => p.id === focusedPhotoId);
  }, [filteredPhotos, focusedPhotoId]);

  const focusedPhoto =
    focusedPhotoIndex >= 0
      ? filteredPhotos[focusedPhotoIndex]
      : (focusedPhotoId && photos.find((p) => p.id === focusedPhotoId)) ||
        filteredPhotos[0] ||
        null;

  const loupeDisplayPhoto = useMemo(() => {
    if (searchQuery.trim().length > 0 && lastExplicitLoupePhotoIdRef.current) {
      const locked = photos.find((p) => p.id === lastExplicitLoupePhotoIdRef.current);
      if (locked) return locked;
    }
    return focusedPhoto;
  }, [searchQuery, photos, focusedPhoto]);

  // Target photos for Hold-to-Tag, Rotation, or Sidebar Tagging
  const targetPhotosForTagging = useMemo(() => {
    if (selectedPhotoIds.size > 0) {
      const list = filteredPhotos.filter((p) => selectedPhotoIds.has(p.id));
      if (list.length > 0) return list;
    }
    return focusedPhoto ? [focusedPhoto] : [];
  }, [filteredPhotos, selectedPhotoIds, focusedPhoto]);

  // Helper to show temporary status toast
  const notifyStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Multi-Project Management Handlers (Non-blocking transition + preserves per-project dirHandle)
  const handleSwitchProject = useCallback(
    (targetId: string) => {
      if (targetId === activeProjectId) return;
      const target = syncedProjects.find((p) => p.id === targetId);
      if (!target) return;

      const snapshotToStore = syncedProjects.map((p) =>
        p.id === activeProjectId ? { ...p, updatedAt: Date.now() } : p
      );

      // Abort any ongoing extraction bound to the project we are leaving
      cancelActiveExtraction(activeProjectId);
      activeProjectIdRef.current = target.id;
      clearTrueFullResPreviewCache();
      setActiveProjectId(target.id);
      void flushSessionNow({ projects: snapshotToStore, activeProjectId: target.id });
      startTransition(() => {
        const ensured = ensureProjectSources(
          target.folderName,
          target.dirHandle || null,
          target.photos,
          target.sources
        );
        setProjects(snapshotToStore);
        setPhotosOwnerProjectId(target.id);
        setFolderName(target.folderName);
        setDirHandle(target.dirHandle || null);
        setProjectSources(ensured.sources);
        setRejectedSubfolders(target.rejectedSubfolders || []);
        setRejectedPhotoKeys(target.rejectedPhotoKeys || []);
        setBaseTagBindings(target.tagBindings || {});
        setPendingNewSubfolders([]);
        setSelectedFolderIds([]);
        setFileTypeFilter({ kind: 'all' });
        setCategories(target.categories);
        setPhotos(ensured.photos);
        setContactSheetCrops(target.contactSheetCrops || {});
        setSlideOverrides(target.slideOverrides || {});
        setViewMode(target.viewMode || 'split');
        setFilterMode(target.filterMode || 'all');
        setSelectedCategoryIds(target.selectedCategoryIds || []);
        setExcludedCategoryIds(target.excludedCategoryIds || []);
        const focusId = target.focusedPhotoId || ensured.photos[0]?.id || null;
        setFocusedPhotoId(focusId);
        setSelectedPhotoIds(focusId ? new Set([focusId]) : new Set());
        setLastAnchorId(focusId);
        setDeletedBatches([]);
      });
      notifyStatus(`Switched to project "${target.name}" (${target.photos.length} photos)`);
    },
    [activeProjectId, syncedProjects, notifyStatus, cancelActiveExtraction, flushSessionNow]
  );

  const handleOpenEditProjectModal = useCallback((projId: string) => {
    setProjectModalState({ open: true, mode: 'edit', projectId: projId });
  }, []);

  const handleCreateNewProject = useCallback(
    (values?: Partial<ProjectModalValues>) => {
      const nextNumber = syncedProjects.length + 1;
      const newId = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const newName = values?.name?.trim() || `Project ${nextNumber}`;
      const newFolderName = newName.replace(/\s+/g, '_') + '_Catalog';
      // Start brand-new projects with ZERO placeholder tags
      const freshCategories: Category[] = [];

      const newProj: StudioProject = {
        id: newId,
        name: newName,
        description: values?.description || '',
        color: values?.color || '#A3E635',
        icon: values?.icon || 'camera',
        saveDir: values?.saveDir || '',
        isDirty: false,
        folderName: newFolderName,
        sources: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        categories: freshCategories,
        photos: [],
        contactSheetCrops: {},
        slideOverrides: {},
        viewMode: 'split',
        filterMode: 'all',
        selectedCategoryIds: [],
        excludedCategoryIds: [],
        focusedPhotoId: null,
      };

      const nextList = [...syncedProjects, newProj];
      cancelActiveExtraction(activeProjectIdRef.current);
      activeProjectIdRef.current = newId;
      clearTrueFullResPreviewCache();
      setActiveProjectId(newId);
      void flushSessionNow({ projects: nextList, activeProjectId: newId });
      startTransition(() => {
        setProjects(nextList);
        setPhotosOwnerProjectId(newId);
        setFolderName(newFolderName);
        setDirHandle(null);
        setProjectSources([]);
        setRejectedSubfolders([]);
        setRejectedPhotoKeys([]);
        setBaseTagBindings({});
        setPendingNewSubfolders([]);
        setSelectedFolderIds([]);
        setFileTypeFilter({ kind: 'all' });
        setCategories(freshCategories);
        setPhotos([]);
        setContactSheetCrops({});
        setSlideOverrides({});
        setFilterMode('all');
        setSelectedCategoryIds([]);
        setExcludedCategoryIds([]);
        setRatingFilter(null);
        setExifFacetFilter(null);
        setFocusedPhotoId(null);
        setSelectedPhotoIds(new Set());
        setLastAnchorId(null);
        setDeletedBatches([]);
      });
      // Automatically save new project as <ProjectTitle>.lumiraw in central Default Projects Folder (Electron)
      const effectiveDefaultDir =
        (studioSettings.defaultProjectsDir || '').trim() || defaultProjectsDirFallback;
      if (getLumiNative() && effectiveDefaultDir) {
        void saveProjectToFile(newProj, {
          promptForPath: false,
          autoSaveDir: effectiveDefaultDir,
        }).then((res) => {
          if (res.ok && res.filePath) {
            setProjects((prev) =>
              prev.map((p) =>
                p.id === newId
                  ? {
                      ...p,
                      projectFilePath: res.filePath,
                      saveDir: effectiveDefaultDir,
                      lastSavedAt: res.savedAt,
                      isDirty: false,
                    }
                  : p
              )
            );
            setRecentProjects((prev) => {
              const next = upsertRecentProject(prev, {
                id: newId,
                name: newName,
                filePath: res.filePath!,
                lastOpenedAt: res.savedAt,
                color: newProj.color,
                icon: newProj.icon,
              });
              saveRecentProjects(next);
              return next;
            });
          }
        });
      }
      notifyStatus(`Created new project "${newName}".`);
    },
    [
      syncedProjects,
      notifyStatus,
      studioSettings.defaultProjectsDir,
      defaultProjectsDirFallback,
      cancelActiveExtraction,
      flushSessionNow,
    ]
  );

  const handleOpenNewProjectModal = useCallback(() => {
    if (studioSettings.promptNewProjectModal) {
      setProjectModalState({ open: true, mode: 'new', projectId: null });
    } else {
      handleCreateNewProject();
    }
  }, [studioSettings.promptNewProjectModal, handleCreateNewProject]);

  const handleSaveProjectToDisk = useCallback(
    async (projId: string, options?: { promptForPath?: boolean }): Promise<boolean> => {
      const target = syncedProjects.find((p) => p.id === projId);
      if (!target) return false;
      const effectiveDefaultDir =
        (studioSettings.defaultProjectsDir || '').trim() || defaultProjectsDirFallback;
      const res = await saveProjectToFile(target, {
        ...options,
        autoSaveDir: options?.promptForPath ? undefined : effectiveDefaultDir,
      });
      if (res.method === 'cancelled') return false;
      if (!res.ok) {
        notifyStatus(res.error || 'Could not save .lumiraw project file.');
        return false;
      }
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projId
            ? {
                ...p,
                projectFilePath: res.filePath || p.projectFilePath,
                lastSavedAt: res.savedAt,
                isDirty: false,
              }
            : p
        )
      );
      if (res.filePath || target.projectFilePath) {
        setRecentProjects((prev) => {
          const next = upsertRecentProject(prev, {
            id: target.id,
            name: target.name,
            filePath: (res.filePath || target.projectFilePath)!,
            lastOpenedAt: res.savedAt,
            color: target.color,
            icon: target.icon,
          });
          saveRecentProjects(next);
          return next;
        });
      }
      notifyStatus(`Saved "${target.name}" (.lumiraw).`);
      return true;
    },
    [
      syncedProjects,
      notifyStatus,
      studioSettings.defaultProjectsDir,
      defaultProjectsDirFallback,
    ]
  );

  const hydrateOpenedProject = useCallback(
    (filePath: string | undefined, pf: NonNullable<Awaited<ReturnType<typeof openProjectFromElectronDialog>>['data']>) => {
      const now = Date.now();
      const newId = pf.project.id || `proj_${now}`;
      const existingIdx = syncedProjects.findIndex((p) => p.id === newId);
      const hydrated: StudioProject = {
        id: existingIdx >= 0 ? `proj_${now}` : newId,
        name: pf.project.name,
        description: pf.project.description || '',
        color: pf.project.color || '#A3E635',
        icon: pf.project.icon || 'folder',
        saveDir: pf.project.saveDir || '',
        projectFilePath: filePath,
        lastSavedAt: Date.parse(pf.savedAt) || now,
        isDirty: false,
        folderName: pf.project.folderName,
        sources: pf.sources.map((s) => ({ ...s, dirHandle: null })),
        categories: pf.categories,
        photos: [],
        contactSheetCrops: pf.contactSheetCrops || {},
        slideOverrides: pf.slideOverrides || {},
        selectedCategoryIds: [],
        excludedCategoryIds: pf.project.excludedCategoryIds || [],
        rejectedSubfolders: pf.project.rejectedSubfolders || [],
        tagBindings: pf.project.tagBindings || undefined,
        filterMode: pf.project.filterMode || 'all',
        viewMode: 'split',
        thumbnailSize: pf.project.thumbnailSize,
        focusedPhotoId: null,
        createdAt: pf.project.createdAt,
        updatedAt: pf.project.updatedAt,
      };
      const nextOpenList = [...syncedProjects, hydrated];
      cancelActiveExtraction(activeProjectIdRef.current);
      activeProjectIdRef.current = hydrated.id;
      clearTrueFullResPreviewCache();
      setProjects(nextOpenList);
      setActiveProjectId(hydrated.id);
      void flushSessionNow({ projects: nextOpenList, activeProjectId: hydrated.id });
      setPhotosOwnerProjectId(hydrated.id);
      setFolderName(hydrated.folderName);
      setDirHandle(null);
      setProjectSources(hydrated.sources || []);
      setRejectedSubfolders(hydrated.rejectedSubfolders || []);
      setRejectedPhotoKeys(hydrated.rejectedPhotoKeys || []);
      setBaseTagBindings(hydrated.tagBindings || {});
      setPendingNewSubfolders([]);
      setSelectedFolderIds([]);
      setFileTypeFilter({ kind: 'all' });
      setCategories(hydrated.categories);
      setPhotos([]);
      setContactSheetCrops(hydrated.contactSheetCrops);
      setSlideOverrides(hydrated.slideOverrides || {});
      setSelectedCategoryIds([]);
      setExcludedCategoryIds(hydrated.excludedCategoryIds);
      setFocusedPhotoId(null);
      setSelectedPhotoIds(new Set());
      if (filePath) {
        setRecentProjects((prev) => {
          const next = upsertRecentProject(prev, {
            id: hydrated.id,
            name: hydrated.name,
            filePath,
            lastOpenedAt: now,
            color: hydrated.color,
            icon: hydrated.icon,
          });
          saveRecentProjects(next);
          return next;
        });
      }
      notifyStatus(`Opened project "${hydrated.name}".`);
    },
    [syncedProjects, notifyStatus, cancelActiveExtraction, flushSessionNow]
  );

  const handleOpenProjectFile = useCallback(async () => {
    const defaultDir =
      (studioSettings.defaultProjectsDir || '').trim() || defaultProjectsDirFallback || undefined;
    const res = await openProjectFromElectronDialog(defaultDir);
    if (res.cancelled) return;
    if (!res.ok || !res.data) {
      if (res.error) notifyStatus(res.error);
      return;
    }
    hydrateOpenedProject(res.filePath, res.data);
  }, [
    hydrateOpenedProject,
    notifyStatus,
    studioSettings.defaultProjectsDir,
    defaultProjectsDirFallback,
  ]);

  const handleSelectRecentProject = useCallback(
    async (entry: RecentProjectEntry) => {
      const normPath = (entry.filePath || '').trim().replace(/\\/g, '/').toLowerCase();
      const existing = syncedProjects.find((p) => {
        const pPath = (p.projectFilePath || '').trim().replace(/\\/g, '/').toLowerCase();
        return (normPath && pPath && normPath === pPath) || p.id === entry.id;
      });
      if (existing) {
        handleSwitchProject(existing.id);
        setRecentProjects((prev) => {
          const next = upsertRecentProject(prev, { ...entry, lastOpenedAt: Date.now() });
          saveRecentProjects(next);
          return next;
        });
        return;
      }
      const res = await openProjectFromFilePath(entry.filePath);
      if (!res.ok || !res.data) {
        notifyStatus(res.error || `Could not open "${entry.name}".`);
        return;
      }
      hydrateOpenedProject(res.filePath, res.data);
    },
    [syncedProjects, handleSwitchProject, hydrateOpenedProject, notifyStatus]
  );

  const handleRemoveRecentProject = useCallback((entry: RecentProjectEntry) => {
    const key = normalizeRecentProjectKey(entry);
    setRecentProjects((prev) => {
      const next = prev.filter((item) => normalizeRecentProjectKey(item) !== key);
      saveRecentProjects(next);
      return next;
    });
  }, []);

  // Measure whether project tabs overflow so Chrome-style '+' button pins smoothly with shadow
  useEffect(() => {
    if (!projectTabsScrollEl) {
      setIsProjectTabsOverflowing(false);
      return;
    }
    const update = () => {
      setIsProjectTabsOverflowing(
        projectTabsScrollEl.scrollWidth > projectTabsScrollEl.clientWidth + 1
      );
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(projectTabsScrollEl);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [projectTabsScrollEl, syncedProjects.length, activeWorkspace]);

  // Global Ctrl+N (New Project) and Ctrl+O (Open Saved .lumiraw Project)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl || e.altKey || e.shiftKey) return;
      if (isHoldingAlt || isHudFrozen) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const hasBlockingModal =
        settingsOpen ||
        shortcutsOpen ||
        exeBuilderOpen ||
        projectSourcesOpen ||
        projectModalState.open ||
        Boolean(subfolderPrompt);
      if (hasBlockingModal) return;

      const lower = e.key.toLowerCase();
      if (lower === 'n') {
        e.preventDefault();
        handleOpenNewProjectModal();
      } else if (lower === 'o') {
        e.preventDefault();
        void handleOpenProjectFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isHoldingAlt,
    isHudFrozen,
    settingsOpen,
    shortcutsOpen,
    exeBuilderOpen,
    projectSourcesOpen,
    projectModalState.open,
    subfolderPrompt,
    handleOpenNewProjectModal,
    handleOpenProjectFile,
  ]);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const handleCopyTagsFromProject = useCallback(
    (sourceProjectId: string) => {
      const source = projectsRef.current.find((p) => p.id === sourceProjectId);
      if (!source || source.categories.length === 0) return;

      let addedCount = 0;
      setCategories((prev) => {
        const existingNames = new Set(prev.map((c) => c.name.trim().toLowerCase()));
        const cloned: Category[] = [];
        const baseNow = Date.now();
        source.categories.forEach((cat, idx) => {
          if (!existingNames.has(cat.name.trim().toLowerCase())) {
            addedCount++;
            cloned.push({
              id: `cat_${baseNow}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              name: cat.name,
              color: cat.color,
              createdAt: baseNow + idx,
              viewCount: 0,
            });
          }
        });
        return cloned.length > 0 ? [...prev, ...cloned] : prev;
      });

      notifyStatus(
        addedCount > 0
          ? `Copied ${addedCount} tag${addedCount === 1 ? '' : 's'} from "${source.name}".`
          : `All tags from "${source.name}" already exist in this project.`
      );
    },
    [notifyStatus]
  );

  const closeProjectTabImmediate = useCallback(
    (projId: string) => {
      if (syncedProjects.length <= 1) {
        notifyStatus('At least one project must remain open.');
        return;
      }
      const remaining = syncedProjects.filter((p) => p.id !== projId);
      // Cancel any extraction job running for the closed project
      cancelActiveExtraction(projId);
      setProjects(remaining);
      const nextActiveId =
        projId === activeProjectId ? remaining[remaining.length - 1].id : activeProjectId;
      void flushSessionNow({ projects: remaining, activeProjectId: nextActiveId });
      if (projId === activeProjectId) {
        activeProjectIdRef.current = nextActiveId;
        clearTrueFullResPreviewCache();
        const nextActive = remaining[remaining.length - 1];
        setActiveProjectId(nextActive.id);
        startTransition(() => {
          const ensured = ensureProjectSources(
            nextActive.folderName,
            nextActive.dirHandle || null,
            nextActive.photos,
            nextActive.sources
          );
          setPhotosOwnerProjectId(nextActive.id);
          setFolderName(nextActive.folderName);
          setDirHandle(nextActive.dirHandle || null);
          setProjectSources(ensured.sources);
          setRejectedSubfolders(nextActive.rejectedSubfolders || []);
          setRejectedPhotoKeys(nextActive.rejectedPhotoKeys || []);
          setBaseTagBindings(nextActive.tagBindings || {});
          setPendingNewSubfolders([]);
          setCategories(nextActive.categories);
          setPhotos(ensured.photos);
          setContactSheetCrops(nextActive.contactSheetCrops || {});
          setSlideOverrides(nextActive.slideOverrides || {});
          setFilterMode(nextActive.filterMode || 'all');
          setSelectedCategoryIds(nextActive.selectedCategoryIds || []);
          setExcludedCategoryIds(nextActive.excludedCategoryIds || []);
          const focusId = nextActive.focusedPhotoId || ensured.photos[0]?.id || null;
          setFocusedPhotoId(focusId);
          setSelectedPhotoIds(focusId ? new Set([focusId]) : new Set());
        });
      }
      notifyStatus('Closed project tab.');
    },
    [syncedProjects, activeProjectId, notifyStatus, cancelActiveExtraction, flushSessionNow]
  );

  const handleDeleteProject = useCallback(
    (projId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (syncedProjects.length <= 1) {
        notifyStatus('At least one project must remain open.');
        return;
      }
      const target = syncedProjects.find((p) => p.id === projId);
      if (target?.isDirty) {
        setUnsavedDialog({
          open: true,
          kind: 'close-tab',
          projectId: projId,
          title: `Unsaved changes in "${target.name}"`,
          description: 'Do you want to save this project as a .lumiraw file before closing the tab?',
        });
        return;
      }
      closeProjectTabImmediate(projId);
    },
    [syncedProjects, notifyStatus, closeProjectTabImmediate]
  );

  const handleCommitRenameProject = useCallback(
    (projId: string) => {
      const trimmed = editingProjectName.trim();
      setEditingProjectId(null);
      if (!trimmed) return;
      setProjects((prev) =>
        prev.map((p) => (p.id === projId ? { ...p, name: trimmed } : p))
      );
    },
    [editingProjectName]
  );

  // Live refs so grid/loupe/sidebar callbacks remain 100% referentially stable across photo navigation & selection
  const filteredPhotosRef = useRef(filteredPhotos);
  filteredPhotosRef.current = filteredPhotos;
  const focusedPhotoIndexRef = useRef(focusedPhotoIndex);
  focusedPhotoIndexRef.current = focusedPhotoIndex;
  const selectedPhotoIdsRef = useRef(selectedPhotoIds);
  selectedPhotoIdsRef.current = selectedPhotoIds;
  const lastAnchorIdRef = useRef(lastAnchorId);
  lastAnchorIdRef.current = lastAnchorId;
  const targetPhotosForTaggingRef = useRef(targetPhotosForTagging);
  targetPhotosForTaggingRef.current = targetPhotosForTagging;
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const selectedCategoryIdsRef = useRef(selectedCategoryIds);
  selectedCategoryIdsRef.current = selectedCategoryIds;

  // Navigate to previous or next photo in filtered list (stable identity forever)
  const navigateRelative = useCallback((delta: number) => {
    const list = filteredPhotosRef.current;
    if (list.length === 0) return;
    const currentIdx = focusedPhotoIndexRef.current >= 0 ? focusedPhotoIndexRef.current : 0;
    const nextIdx = Math.max(0, Math.min(list.length - 1, currentIdx + delta));
    const nextPhoto = list[nextIdx];
    if (nextPhoto) {
      setFocusedPhotoId(nextPhoto.id);
      setSelectedPhotoIds(new Set([nextPhoto.id]));
      setLastAnchorId(nextPhoto.id);
    }
  }, []);

  const handleNavigatePrev = useCallback(() => navigateRelative(-1), [navigateRelative]);
  const handleNavigateNext = useCallback(() => navigateRelative(1), [navigateRelative]);

  const handleSelectPhotoInGrid = useCallback(
    (
      photoId: string,
      modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
    ) => {
      const { selectedIds, anchorId } = computeNextSelection(
        filteredPhotosRef.current,
        selectedPhotoIdsRef.current,
        lastAnchorIdRef.current,
        photoId,
        modifiers
      );
      userClearedSelectionRef.current = selectedIds.size === 0;
      setSelectedPhotoIds(selectedIds);
      setFocusedPhotoId(
        selectedIds.has(photoId)
          ? photoId
          : Array.from(selectedIds).pop() ?? null
      );
      setLastAnchorId(anchorId);
    },
    []
  );

  const handleSetGridSelection = useCallback((nextIds: Set<string>, focusId?: string | null) => {
    userClearedSelectionRef.current = nextIds.size === 0;
    setSelectedPhotoIds(nextIds);
    if (nextIds.size === 0) {
      setFocusedPhotoId(null);
      setLastAnchorId(null);
    } else {
      const nextFocus =
        focusId && nextIds.has(focusId)
          ? focusId
          : Array.from(nextIds).pop() ?? null;
      setFocusedPhotoId(nextFocus);
      if (nextFocus) {
        setLastAnchorId(nextFocus);
      }
    }
  }, []);

  const handleDoubleClickPhoto = useCallback((photoId: string) => {
    lastExplicitLoupePhotoIdRef.current = photoId;
    setFocusedPhotoId(photoId);
    setSelectedPhotoIds(new Set([photoId]));
    setViewMode('loupe');
  }, []);

  const handleSelectPhotoById = useCallback((photoId: string) => {
    lastExplicitLoupePhotoIdRef.current = photoId;
    setFocusedPhotoId(photoId);
    setSelectedPhotoIds(new Set([photoId]));
  }, []);

  // Helper: record a lightweight per-project culling history command
  const recordCullingCommand = useCallback(
    (command: CullingHistoryCommand) => {
      const pid = activeProjectId || 'default';
      cullingHistoryRef.current = pushHistoryCommand(cullingHistoryRef.current, pid, command);
      setCullingHistoryTick((t) => t + 1);
    },
    [activeProjectId]
  );

  // Rotate selected photo(s) or a specific photo by +90 (E) or -90 (Q) degrees (stable identity)
  const handleRotatePhotos = useCallback(
    (deltaDegrees: 90 | -90, specificPhotoId?: string) => {
      const targetIds = specificPhotoId
        ? [specificPhotoId]
        : targetPhotosForTaggingRef.current.map((p) => p.id);
      if (targetIds.length === 0) return;
      const idSet = new Set(targetIds);
      const beforeMap = new Map<string, number>();
      for (const p of photosRef.current) {
        if (idSet.has(p.id)) beforeMap.set(p.id, p.rotation || 0);
      }
      const nextEntries = Array.from(beforeMap.entries()).map(([photoId, before]) => ({
        photoId,
        before,
        after: ((before + deltaDegrees) % 360 + 360) % 360,
      }));
      if (nextEntries.length > 0) {
        recordCullingCommand({
          type: 'rotate',
          entries: nextEntries,
          deltaDegrees,
          timestamp: Date.now(),
        });
      }

      setPhotos((prev) => rotatePhotos(prev, targetIds, deltaDegrees));
      notifyStatus(
        `Rotated ${targetIds.length === 1 ? 'photo' : `${targetIds.length} photos`} ${
          deltaDegrees > 0 ? '90° Clockwise (E)' : '90° Counter-Clockwise (Q)'
        }`
      );
    },
    [notifyStatus, recordCullingCommand]
  );

  const handleRotatePhotoById = useCallback(
    (photoId: string, delta: 90 | -90) => handleRotatePhotos(delta, photoId),
    [handleRotatePhotos]
  );

  // Update individual photo crop/zoom inside Contact Sheet Modal
  const handleUpdateContactSheetCrop = useCallback(
    (photoId: string, crop: ContactSheetCellCrop) => {
      setContactSheetCrops((prev) => ({
        ...prev,
        [photoId]: crop,
      }));
    },
    []
  );

  const handleResetContactSheetCrops = useCallback((photoIds: string[]) => {
    setContactSheetCrops((prev) => {
      const next = { ...prev };
      for (const id of photoIds) {
        delete next[id];
      }
      return next;
    });
  }, []);

  // Photo counts per category + Rapid Hold usage/recency ranked order
  const photoCountByCategoryId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of photos) {
      for (const cid of p.categoryIds) {
        counts[cid] = (counts[cid] || 0) + 1;
      }
    }
    return counts;
  }, [photos]);

  // Keep Rapid Tag order strictly frozen to deterministic manual `categories` order (never auto-promote/reorder on use)
  const rankedRapidHoldCategories = categories;

  // Keep Rapid Hold slot assignments (1..0) stable for the entire hold/freeze session so tags never jump mid-hold
  const isHudActive = isHoldingAlt || isHudFrozen;
  if (isHudActive && holdCategoriesSnapshotRef.current === null) {
    holdCategoriesSnapshotRef.current = rankedRapidHoldCategories;
  } else if (!isHudActive && holdCategoriesSnapshotRef.current !== null) {
    holdCategoriesSnapshotRef.current = null;
  }
  const activeRapidHoldCategories =
    isHudActive && holdCategoriesSnapshotRef.current
      ? holdCategoriesSnapshotRef.current
      : rankedRapidHoldCategories;

  // No-op: tag order stays frozen after use; only explicit user drag-reorder changes priority & 1-9 bindings
  const recordCategoryUsage = useCallback((_categoryIds: string[]) => {}, []);

  // Toggle category on active selection (stable identity)
  const handleToggleCategoryOnSelection = useCallback(
    (categoryId: string, markHoldModified = false) => {
      const targets = targetPhotosForTaggingRef.current;
      const targetIds = targets.map((p) => p.id);
      if (targetIds.length === 0) return;

      const isAdding = !targets.every((p) => p.categoryIds.includes(categoryId));
      const catName = categories.find((c) => c.id === categoryId)?.name;

      // Capture lean tag diff for instant Undo/Redo (defer history push if inside alt-hold? No, record per toggle unless frozen)
      const currentPhotos = photosRef.current;
      const idSet = new Set(targetIds);
      const { updatedPhotos } = toggleCategoryOnPhotos(currentPhotos, targetIds, categoryId);
      const tagEntries: Array<{ photoId: string; before: string[]; after: string[] }> = [];
      for (let i = 0; i < currentPhotos.length; i++) {
        const beforeP = currentPhotos[i];
        if (!idSet.has(beforeP.id)) continue;
        const afterP = updatedPhotos[i];
        if (afterP && !arraysEqualString(beforeP.categoryIds, afterP.categoryIds)) {
          tagEntries.push({
            photoId: beforeP.id,
            before: [...beforeP.categoryIds],
            after: [...afterP.categoryIds],
          });
        }
      }
      if (tagEntries.length > 0 && !markHoldModified) {
        recordCullingCommand({
          type: 'tag',
          entries: tagEntries,
          tagName: catName,
          timestamp: Date.now(),
        });
      }

      setPhotos(updatedPhotos);

      if (markHoldModified) {
        setModifiedDuringHold(true);
        // Defer usage rank update until Alt is released so HUD buttons don't jump mid-hold
        if (isAdding) {
          pendingHoldUsageIdsRef.current.add(categoryId);
        }
      } else if (isAdding) {
        recordCategoryUsage([categoryId]);
      }
    },
    [recordCategoryUsage, categories, recordCullingCommand]
  );

  const handleAssignCategoryFromSidebar = useCallback(
    (catId: string) => handleToggleCategoryOnSelection(catId, false),
    [handleToggleCategoryOnSelection]
  );

  // Toggle category on a specific photo ID
  const handleToggleCategoryOnPhotoId = useCallback(
    (photoId: string, categoryId: string) => {
      const currentPhotos = photosRef.current;
      const targetPhoto = currentPhotos.find((p) => p.id === photoId);
      const isAdding = targetPhoto ? !targetPhoto.categoryIds.includes(categoryId) : false;
      const catName = categories.find((c) => c.id === categoryId)?.name;

      const { updatedPhotos } = toggleCategoryOnPhotos(currentPhotos, [photoId], categoryId);
      const afterPhoto = updatedPhotos.find((p) => p.id === photoId);
      if (targetPhoto && afterPhoto && !arraysEqualString(targetPhoto.categoryIds, afterPhoto.categoryIds)) {
        recordCullingCommand({
          type: 'tag',
          entries: [
            {
              photoId,
              before: [...targetPhoto.categoryIds],
              after: [...afterPhoto.categoryIds],
            },
          ],
          tagName: catName,
          timestamp: Date.now(),
        });
      }
      setPhotos(updatedPhotos);

      if (isAdding) {
        recordCategoryUsage([categoryId]);
      }
    },
    [recordCategoryUsage, categories, recordCullingCommand]
  );

  // Toggle Reject flag ('X') optimistically on the immediate frame and advance selection
  // while session/IndexedDB persistence runs deferred via idle callback.
  const handleToggleReject = useCallback((specificPhotoId?: string) => {
    const targetList = specificPhotoId
      ? [specificPhotoId]
      : targetPhotosForTaggingRef.current.map((p) => p.id);
    if (targetList.length === 0) return;
    const ids = new Set(targetList);

    const currentPhotos = photosRef.current;
    const rejectEntries: Array<{ photoId: string; before: boolean; after: boolean }> = [];
    for (const p of currentPhotos) {
      if (ids.has(p.id)) {
        rejectEntries.push({
          photoId: p.id,
          before: Boolean(p.rejected),
          after: !p.rejected,
        });
      }
    }
    if (rejectEntries.length > 0) {
      recordCullingCommand({
        type: 'reject',
        entries: rejectEntries,
        timestamp: Date.now(),
      });
    }

    const transitioningToRejected =
      targetList.length === 1 &&
      Boolean(currentPhotos.find((p) => p.id === targetList[0] && !p.rejected));

    // Apply rejected state immediately on this frame without churning untouched photo references
    setPhotos((prev) => {
      let changed = false;
      const next = prev.map((p) => {
        if (!ids.has(p.id)) return p;
        changed = true;
        return { ...p, rejected: !p.rejected };
      });
      return changed ? next : prev;
    });

    // When rejecting a single active frame via culling shortcut, advance focus optimistically
    if (transitioningToRejected && !specificPhotoId) {
      const visibleList = filteredPhotosRef.current;
      const currentIdx = visibleList.findIndex((p) => p.id === targetList[0]);
      if (currentIdx !== -1 && visibleList.length > 1) {
        const nextPhoto = visibleList[currentIdx + 1] || visibleList[currentIdx - 1];
        if (nextPhoto) {
          setFocusedPhotoId(nextPhoto.id);
          setSelectedPhotoIds(new Set([nextPhoto.id]));
          setLastAnchorId(nextPhoto.id);
        }
      }
    }
  }, [recordCullingCommand]);

  // Set star rating (0..5) on selected photos or explicit photo IDs (repeat same rating clears to 0)
  const handleSetRating = useCallback(
    (desiredRating: number, explicitIds?: string[]) => {
      const ids =
        explicitIds && explicitIds.length > 0
          ? new Set(explicitIds)
          : new Set(targetPhotosForTaggingRef.current.map((p) => p.id));
      if (ids.size === 0) return;

      const currentPhotos = photosRef.current;
      const { updatedPhotos, appliedRating } = setRatingOnPhotos(
        currentPhotos,
        ids,
        desiredRating,
        true
      );
      if (updatedPhotos !== currentPhotos) {
        const ratingEntries: Array<{ photoId: string; before: number; after: number }> = [];
        for (let i = 0; i < currentPhotos.length; i++) {
          const bp = currentPhotos[i];
          if (!ids.has(bp.id)) continue;
          const ap = updatedPhotos[i];
          if (ap && (bp.rating || 0) !== (ap.rating || 0)) {
            ratingEntries.push({
              photoId: bp.id,
              before: bp.rating || 0,
              after: ap.rating || 0,
            });
          }
        }
        if (ratingEntries.length > 0) {
          recordCullingCommand({
            type: 'rating',
            entries: ratingEntries,
            appliedRating,
            timestamp: Date.now(),
          });
        }
        setPhotos(updatedPhotos);
      }
      const countLabel = ids.size > 1 ? ` (${ids.size} photos)` : '';
      notifyStatus(
        appliedRating > 0
          ? `Rated ${'★'.repeat(appliedRating)}${countLabel}`
          : `Cleared star rating${countLabel}`
      );
    },
    [notifyStatus, recordCullingCommand]
  );

  const handleSetRatingOnPhoto = useCallback(
    (photoId: string, desiredRating: number) => {
      handleSetRating(desiredRating, [photoId]);
    },
    [handleSetRating]
  );

  // Delete photo(s) from Catalog (with Undo support, stable identity)
  const handleDeletePhotosFromCatalog = useCallback(
    (specificPhotoId?: string) => {
      const targetIds = specificPhotoId
        ? [specificPhotoId]
        : targetPhotosForTaggingRef.current.map((p) => p.id);
      if (targetIds.length === 0) return;

      const { remainingPhotos, deletedPhotos, nextFocusedId } = deletePhotosFromCatalog(
        photosRef.current,
        filteredPhotosRef.current,
        targetIds
      );
      if (deletedPhotos.length === 0) return;

      recordCullingCommand({
        type: 'delete',
        snapshots: deletedPhotos.map(stripBlobsFromPhoto),
        timestamp: Date.now(),
      });
      setDeletedBatches((prev) => [...prev, deletedPhotos]);
      setPhotos(remainingPhotos);
      setFocusedPhotoId(nextFocusedId);
      setSelectedPhotoIds(nextFocusedId ? new Set([nextFocusedId]) : new Set());
      setLastAnchorId(nextFocusedId);
      notifyStatus(
        deletedPhotos.length === 1
          ? `Deleted ${deletedPhotos[0].displayFilename} from catalog.`
          : `Deleted ${deletedPhotos.length} photos from catalog.`
      );
    },
    [notifyStatus, recordCullingCommand]
  );

  // Purge all Rejected (X) photos from Catalog (stable identity)
  const handlePurgeRejectedPhotos = useCallback(() => {
    const allPhotos = photosRef.current;
    const rejectedIds = allPhotos.filter((p) => p.rejected).map((p) => p.id);
    if (rejectedIds.length === 0) return;

    const { remainingPhotos, deletedPhotos, nextFocusedId } = deletePhotosFromCatalog(
      allPhotos,
      filteredPhotosRef.current,
      rejectedIds
    );
    if (deletedPhotos.length === 0) return;

    recordCullingCommand({
      type: 'delete',
      snapshots: deletedPhotos.map(stripBlobsFromPhoto),
      timestamp: Date.now(),
    });
    setDeletedBatches((prev) => [...prev, deletedPhotos]);
    setPhotos(remainingPhotos);
    setFocusedPhotoId(nextFocusedId);
    setSelectedPhotoIds(nextFocusedId ? new Set([nextFocusedId]) : new Set());
    notifyStatus(`Removed ${deletedPhotos.length} rejected photo(s) from catalog.`);
  }, [notifyStatus, recordCullingCommand]);

  // Unified Undo (Ctrl+Z) for Culling Operations (Reject, Rating, Rotate, Tag, Delete)
  const handleUndoCulling = useCallback(() => {
    const pid = activeProjectId || 'default';
    const { nextMap, command } = popUndoCommand(cullingHistoryRef.current, pid);
    if (!command) return;
    cullingHistoryRef.current = nextMap;
    setCullingHistoryTick((t) => t + 1);

    const { updatedPhotos, affectedIds, cannotRestoreOsDeleted } = applyHistoryCommand(
      photosRef.current,
      command,
      'undo'
    );
    if (!cannotRestoreOsDeleted && updatedPhotos !== photosRef.current) {
      setPhotos(updatedPhotos);
      if (command.type === 'delete') {
        setDeletedBatches((prev) => prev.slice(0, -1));
      }
      if (affectedIds.length > 0 && (command.type === 'delete' || command.type === 'reject')) {
        setFocusedPhotoId(affectedIds[0]);
        setSelectedPhotoIds(new Set(affectedIds));
      }
    }
    notifyStatus(formatHistoryFeedback(command, 'undo'));
  }, [activeProjectId, notifyStatus]);

  // Unified Redo (Ctrl+Y / Ctrl+Shift+Z) for Culling Operations
  const handleRedoCulling = useCallback(() => {
    const pid = activeProjectId || 'default';
    const { nextMap, command } = popRedoCommand(cullingHistoryRef.current, pid);
    if (!command) return;
    cullingHistoryRef.current = nextMap;
    setCullingHistoryTick((t) => t + 1);

    const { updatedPhotos } = applyHistoryCommand(photosRef.current, command, 'redo');
    if (updatedPhotos !== photosRef.current) {
      setPhotos(updatedPhotos);
    }
    notifyStatus(formatHistoryFeedback(command, 'redo'));
  }, [activeProjectId, notifyStatus]);

  // Undo last catalog deletion (delegates cleanly to unified culling undo stack)
  const handleUndoLastDelete = useCallback(() => {
    const pid = activeProjectId || 'default';
    if (cullingHistoryRef.current[pid]?.undoStack?.length) {
      handleUndoCulling();
      return;
    }
    if (deletedBatches.length === 0) return;
    const lastBatch = deletedBatches[deletedBatches.length - 1];
    setDeletedBatches((prev) => prev.slice(0, -1));
    setPhotos((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const restored = [...prev, ...lastBatch.filter((p) => !existingIds.has(p.id))];
      return restored.sort((a, b) =>
        a.basename.localeCompare(b.basename, undefined, { numeric: true, sensitivity: 'base' })
      );
    });
    if (lastBatch[0]) {
      setFocusedPhotoId(lastBatch[0].id);
      setSelectedPhotoIds(new Set(lastBatch.map((p) => p.id)));
    }
    notifyStatus(`Restored ${lastBatch.length} deleted photo(s) to catalog.`);
  }, [activeProjectId, handleUndoCulling, deletedBatches, notifyStatus]);

  // Snapshot target photo categories for Freeze mode staging
  const buildTargetCategorySnapshot = useCallback((): Record<string, string[]> => {
    const snap: Record<string, string[]> = {};
    for (const p of targetPhotosForTagging) {
      snap[p.id] = [...p.categoryIds];
    }
    return snap;
  }, [targetPhotosForTagging]);

  const enterHudFreezeMode = useCallback(() => {
    if (targetPhotosForTagging.length === 0) return;
    setStagedPhotoCategories((prev) => prev || buildTargetCategorySnapshot());
    setIsHudFrozen(true);
    setIsHoldingAlt(false);
    freezeArmedRef.current = false;
  }, [targetPhotosForTagging.length, buildTargetCategorySnapshot]);

  const handleToggleHudFreeze = useCallback(() => {
    if (isHudFrozen) {
      setIsHudFrozen(false);
      setIsHoldingAlt(false);
      setStagedPhotoCategories(null);
      freezeArmedRef.current = false;
    } else {
      enterHudFreezeMode();
    }
  }, [isHudFrozen, enterHudFreezeMode]);

  // Toggle a category inside Frozen HUD (mutates stagedPhotoCategories ONLY — does NOT apply until Space/Enter)
  const handleToggleStagedCategory = useCallback(
    (categoryId: string) => {
      const targetIds = targetPhotosForTagging.map((p) => p.id);
      if (targetIds.length === 0) return;

      setStagedPhotoCategories((prev) => {
        const base = prev ? { ...prev } : buildTargetCategorySnapshot();
        const allHave = targetIds.every((id) => (base[id] || []).includes(categoryId));
        for (const id of targetIds) {
          const curr = base[id] || [];
          base[id] = allHave
            ? curr.filter((c) => c !== categoryId)
            : curr.includes(categoryId)
            ? curr
            : [...curr, categoryId];
        }
        return base;
      });
      setModifiedDuringHold(true);
    },
    [targetPhotosForTagging, buildTargetCategorySnapshot]
  );

  // Commit staged tags from Freeze mode (Space = stay on selection; Enter = advance to next photo)
  const commitFrozenTags = useCallback(
    (advanceToNext: boolean) => {
      const newlyUsedIds = new Set<string>(pendingHoldUsageIdsRef.current);
      if (stagedPhotoCategories) {
        const preSnap = preHoldPhotoCategoriesRef.current;
        const stagedMap = stagedPhotoCategories;
        const stagedEntries: Array<{ photoId: string; before: string[]; after: string[] }> = [];
        for (const [pid, nextCatIds] of Object.entries(stagedMap)) {
          const beforeIds =
            preSnap?.[pid] ||
            photosRef.current.find((p) => p.id === pid)?.categoryIds ||
            [];
          if (!arraysEqualString(beforeIds, nextCatIds)) {
            stagedEntries.push({
              photoId: pid,
              before: [...beforeIds],
              after: [...nextCatIds],
            });
          }
          for (const cid of nextCatIds) {
            if (!beforeIds.includes(cid)) {
              newlyUsedIds.add(cid);
            }
          }
        }
        if (stagedEntries.length > 0) {
          const singleNewTag =
            newlyUsedIds.size === 1
              ? categories.find((c) => c.id === Array.from(newlyUsedIds)[0])?.name
              : undefined;
          recordCullingCommand({
            type: 'tag',
            entries: stagedEntries,
            tagName: singleNewTag,
            timestamp: Date.now(),
          });
        }
        setPhotos((prev) =>
          prev.map((p) =>
            stagedMap[p.id] ? { ...p, categoryIds: stagedMap[p.id] } : p
          )
        );
      }

      pendingHoldUsageIdsRef.current.clear();
      if (newlyUsedIds.size > 0) {
        recordCategoryUsage(Array.from(newlyUsedIds));
      }

      setIsHudFrozen(false);
      setIsHoldingAlt(false);
      setStagedPhotoCategories(null);
      setHudSearchQuery('');
      setModifiedDuringHold(false);
      freezeArmedRef.current = false;
      holdStartFocusedIdRef.current = null;
      preHoldPhotoCategoriesRef.current = null;

      if (advanceToNext) {
        const list = filteredPhotosRef.current;
        if (list.length > 0) {
          const nextIdx = computeNextIndexAfterBatchAdvance(
            list,
            selectedPhotoIdsRef.current,
            focusedPhotoIndexRef.current
          );
          const nextPhoto = list[nextIdx];
          if (nextPhoto) {
            setFocusedPhotoId(nextPhoto.id);
            setSelectedPhotoIds(new Set([nextPhoto.id]));
            setLastAnchorId(nextPhoto.id);
          }
        }
      }
    },
    [stagedPhotoCategories, recordCategoryUsage, categories, recordCullingCommand]
  );

  // Cancel Freeze mode WITHOUT applying staged tags (and revert any changes made during the same hold before freezing)
  const cancelFrozenHud = useCallback(() => {
    const preSnap = preHoldPhotoCategoriesRef.current;
    if (preSnap) {
      setPhotos((prev) =>
        prev.map((p) => (preSnap[p.id] ? { ...p, categoryIds: preSnap[p.id] } : p))
      );
    }
    pendingHoldUsageIdsRef.current.clear();
    setIsHudFrozen(false);
    setIsHoldingAlt(false);
    setStagedPhotoCategories(null);
    setHudSearchQuery('');
    setModifiedDuringHold(false);
    freezeArmedRef.current = false;
    holdStartFocusedIdRef.current = null;
    preHoldPhotoCategoriesRef.current = null;
  }, []);

  // Commit Hold-to-Tag session (Alt released without Freeze) and auto-advance if modified
  const commitHoldSessionAndMaybeAdvance = useCallback(() => {
    const focusAlreadyChangedByFilter =
      holdStartFocusedIdRef.current !== null &&
      focusedPhotoId !== holdStartFocusedIdRef.current;

    const shouldAdvance =
      modifiedDuringHold &&
      autoAdvance &&
      !focusAlreadyChangedByFilter &&
      (viewMode === 'loupe' || viewMode === 'split' || targetPhotosForTagging.length === 1);

    // Record a single lean Undo/Redo diff for the entire Alt-hold session
    const preSnap = preHoldPhotoCategoriesRef.current;
    if (preSnap && modifiedDuringHold) {
      const holdEntries: Array<{ photoId: string; before: string[]; after: string[] }> = [];
      for (const [pid, beforeIds] of Object.entries(preSnap)) {
        const cur = photosRef.current.find((p) => p.id === pid);
        if (cur && !arraysEqualString(beforeIds, cur.categoryIds)) {
          holdEntries.push({
            photoId: pid,
            before: [...beforeIds],
            after: [...cur.categoryIds],
          });
        }
      }
      if (holdEntries.length > 0) {
        const singleTag =
          pendingHoldUsageIdsRef.current.size === 1
            ? categories.find((c) => c.id === Array.from(pendingHoldUsageIdsRef.current)[0])?.name
            : undefined;
        recordCullingCommand({
          type: 'tag',
          entries: holdEntries,
          tagName: singleTag,
          timestamp: Date.now(),
        });
      }
    }

    if (pendingHoldUsageIdsRef.current.size > 0) {
      const usedIds = Array.from(pendingHoldUsageIdsRef.current);
      pendingHoldUsageIdsRef.current.clear();
      recordCategoryUsage(usedIds);
    }

    setIsHoldingAlt(false);
    setIsHudFrozen(false);
    setStagedPhotoCategories(null);
    setHudSearchQuery('');
    setModifiedDuringHold(false);
    freezeArmedRef.current = false;
    holdStartFocusedIdRef.current = null;
    preHoldPhotoCategoriesRef.current = null;

    if (shouldAdvance) {
      navigateRelative(1);
    }
  }, [
    modifiedDuringHold,
    autoAdvance,
    focusedPhotoId,
    viewMode,
    targetPhotosForTagging.length,
    navigateRelative,
    recordCategoryUsage,
    categories,
    recordCullingCommand,
  ]);

  // Open Quick-Create Tag Modal (Alt+Ctrl or "+ New Tag" button at bottom of HUD)
  const handleOpenQuickCreateTag = useCallback(() => {
    setQuickCreateInitialName(hudSearchQuery.trim());
    setIsHoldingAlt(false);
    freezeArmedRef.current = false;
    setQuickCreateTagOpen(true);
  }, [hudSearchQuery]);

  // Create new tag and immediately assign it to the currently selected photo(s)
  const handleQuickCreateAndAssignTag = useCallback(
    (name: string, color: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const existing = categories.find(
        (c) => c.name.trim().toLowerCase() === trimmed.toLowerCase()
      );
      const targetId =
        existing?.id || `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const selectedIdsList = targetPhotosForTagging.map((p) => p.id);
      const nowTs = Date.now();

      if (!existing) {
        const newCat: Category = {
          id: targetId,
          name: trimmed,
          color,
          createdAt: nowTs,
          viewCount: 0,
          usageCount: selectedIdsList.length > 0 ? 1 : 0,
          lastUsedAt: selectedIdsList.length > 0 ? nowTs : undefined,
        };
        setCategories((prev) => [...prev, newCat]);
      } else if (selectedIdsList.length > 0) {
        recordCategoryUsage([targetId]);
      }

      if (selectedIdsList.length > 0) {
        if (isHudFrozen) {
          // Stage onto frozen HUD so user sees it immediately ON
          setStagedPhotoCategories((prev) => {
            const base = prev ? { ...prev } : buildTargetCategorySnapshot();
            for (const pid of selectedIdsList) {
              const curr = base[pid] || [];
              if (!curr.includes(targetId)) {
                base[pid] = [...curr, targetId];
              }
            }
            return base;
          });
          setModifiedDuringHold(true);
        } else {
          setPhotos((prev) =>
            prev.map((p) =>
              selectedIdsList.includes(p.id) && !p.categoryIds.includes(targetId)
                ? { ...p, categoryIds: [...p.categoryIds, targetId] }
                : p
            )
          );
        }
        notifyStatus(
          `Created "${trimmed}" & assigned to ${selectedIdsList.length} photo${
            selectedIdsList.length === 1 ? '' : 's'
          }.`
        );
      } else {
        notifyStatus(`Created tag "${trimmed}".`);
      }
      holdCategoriesSnapshotRef.current = null;
      setHudSearchQuery('');
    },
    [
      categories,
      targetPhotosForTagging,
      isHudFrozen,
      buildTargetCategorySnapshot,
      notifyStatus,
      recordCategoryUsage,
    ]
  );

  // Global Keyboard Shortcuts, Rapid Hold (Alt), Live Prefix Search, Freeze (Alt+Shift), & Quick Create (Alt+Ctrl)
  // Uses a ref-backed handler so window listeners mount ONCE and never churn on arrow navigation or HUD typing
  const keyHandlersRef = useRef<{
    onKeyDown: (e: KeyboardEvent) => void;
    onKeyUp: (e: KeyboardEvent) => void;
  }>({ onKeyDown: () => {}, onKeyUp: () => {} });

  keyHandlersRef.current = (() => {
    const isInputFocused = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toUpperCase();
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      const inputFocused = isInputFocused(target);
      const isHudSearchInput =
        target instanceof HTMLElement &&
        target.getAttribute('data-testid') === 'hud-prefix-search-input';
      const isSidebarAddTagInput =
        target instanceof HTMLElement &&
        target.getAttribute('data-testid') === 'sidebar-add-tag-input';

      // Ignore all global shortcuts while Quick Create Tag modal is open
      if (quickCreateTagOpen) {
        if (e.key === 'Escape' || e.code === 'Escape') {
          e.preventDefault();
          setQuickCreateTagOpen(false);
        }
        return;
      }

      // If a regular text input (like filename search) is focused, stay out of its way
      if (inputFocused && !isHudSearchInput && !isSidebarAddTagInput) return;

      // When focused in the sidebar Add Tag input, keep typing normal characters/Persian/Backspace,
      // while STILL allowing modifier shortcuts (Alt, Alt+Shift, Alt+Ctrl, Ctrl+Shift+E/M, Esc), Frozen HUD keys, and Arrow navigation!
      if (isSidebarAddTagInput && !isHudFrozen) {
        const val = (target as HTMLInputElement).value || '';
        const isArrowNav =
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && val.length === 0);
        const isAllowedModifierShortcut =
          e.key === 'Alt' ||
          e.key === 'AltGraph' ||
          e.code === 'AltLeft' ||
          e.code === 'AltRight' ||
          e.altKey ||
          e.key === 'Escape' ||
          ((e.ctrlKey || e.metaKey) && e.shiftKey);
        if (!isArrowNav && !isAllowedModifierShortcut) {
          return;
        }
      }

      // Prevent OS Alt+Tab window switching from conflicting with Alt hold-to-tag
      if (e.altKey && (e.key === 'Tab' || e.code === 'Tab')) {
        setIsHoldingAlt(false);
        setModifiedDuringHold(false);
        freezeArmedRef.current = false;
        holdStartFocusedIdRef.current = null;
        return;
      }

      const { letter, digit, isHoldTrigger, isQuestionMark } = normalizeShortcutKey(e);

      // Ctrl + Tab / Ctrl + Shift + Tab: Cycle between projects
      if (
        (e.ctrlKey || e.metaKey) &&
        !altGraphHeldRef.current &&
        !e.altKey &&
        (e.key === 'Tab' || e.code === 'Tab')
      ) {
        if (syncedProjects.length > 1) {
          e.preventDefault();
          const curIdx = syncedProjects.findIndex((p) => p.id === activeProjectId);
          const dir = e.shiftKey ? -1 : 1;
          const nextIdx = (curIdx + dir + syncedProjects.length) % syncedProjects.length;
          handleSwitchProject(syncedProjects[nextIdx].id);
        }
        return;
      }

      // Workspace Switching Shortcuts: Ctrl+Shift+E / M / R
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && letter === 'E') {
        e.preventDefault();
        setContactSheetScopedPhotoIds(null);
        setActiveWorkspace('contact-sheet');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && letter === 'M') {
        e.preventDefault();
        setOrganizerScopedPhotoIds(null);
        setExportInitialFormat('originals');
        setActiveWorkspace('export-organize');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && letter === 'R') {
        e.preventDefault();
        setOrganizerScopedPhotoIds(null);
        setExportInitialFormat('jpeg');
        setActiveWorkspace('export-organize');
        return;
      }
      // Quick Export selected photo(s) to a single chosen folder: Ctrl/Cmd + E
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && letter === 'E') {
        e.preventDefault();
        handleQuickExportSelected();
        return;
      }
      // Copy selected photo(s) to clipboard: Ctrl/Cmd + C (skip if user has text selected)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && letter === 'C') {
        const activeSel = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
        if (!activeSel) {
          e.preventDefault();
          handleCopySelectedPhotos();
          return;
        }
      }
      // Save active .lumiraw project immediately: Ctrl/Cmd + S
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && letter === 'S') {
        e.preventDefault();
        void handleSaveProjectToDisk(activeProjectId);
        return;
      }
      // Focus Global Search: Ctrl/Cmd + K
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'K') {
        e.preventDefault();
        globalSearchInputRef.current?.focus();
        globalSearchInputRef.current?.select();
        return;
      }
      // Toggle Catalog & People Sidebar: Ctrl/Cmd + B
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'B') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
        return;
      }
      // Hidden Developer & Diagnostics Mode: Ctrl/Cmd + Shift + D
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && letter === 'D') {
        e.preventDefault();
        if (isDeveloperModeRef.current) {
          setSettingsInitialTab('developer');
          setSettingsOpen(true);
        } else {
          setDevPasscodeOpen(true);
        }
        return;
      }
      // Toggle Split Left Photo Panel: Ctrl/Cmd + \
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.code === 'Backslash' || e.key === '\\')) {
        e.preventDefault();
        setViewMode((vm) => (vm === 'split' ? 'loupe' : 'split'));
        return;
      }

      // Close open modals, context menu, frozen HUD (without applying), or stuck drag overlay on Escape
      if (e.key === 'Escape' || e.code === 'Escape') {
        setIsDraggingOver(false);
        setContextMenu(null);
        if (isHudFrozen) {
          e.preventDefault();
          cancelFrozenHud();
          return;
        }
        if (isHoldingAlt) {
          setIsHoldingAlt(false);
          setHudSearchQuery('');
          setModifiedDuringHold(false);
          freezeArmedRef.current = false;
          holdStartFocusedIdRef.current = null;
          preHoldPhotoCategoriesRef.current = null;
          return;
        }
        if (loupeFullscreen) {
          e.preventDefault();
          setLoupeFullscreen(false);
          const native = getLumiNative();
          if (native) {
            void native.window.setFullscreen(false).catch(() => {});
          }
          return;
        }
        const hasOverlayOpen =
          shortcutsOpen ||
          exeBuilderOpen ||
          settingsOpen ||
          projectSourcesOpen ||
          Boolean(subfolderPrompt);
        if (hasOverlayOpen) {
          setShortcutsOpen(false);
          setExeBuilderOpen(false);
          setSettingsOpen(false);
          setProjectSourcesOpen(false);
          setSubfolderPrompt(null);
          return;
        }
        if (activeWorkspace !== 'catalog') {
          setActiveWorkspace('catalog');
        }
        return;
      }

      // If an overlay dialog or secondary workspace is open, don't trigger background catalog shortcuts
      if (
        activeWorkspace !== 'catalog' ||
        shortcutsOpen ||
        exeBuilderOpen ||
        settingsOpen ||
        projectSourcesOpen ||
        Boolean(subfolderPrompt)
      ) {
        return;
      }

      // Alt + Ctrl (Left Alt + Left Ctrl, ignoring right-Alt AltGr for Persian typing): Quick Create New Tag Popup
      const isAltGraphEvent =
        (typeof e.getModifierState === 'function' && e.getModifierState('AltGraph')) ||
        e.key === 'AltGraph' ||
        e.code === 'AltRight';
      if (isAltGraphEvent) {
        altGraphHeldRef.current = true;
      }
      const isAltGraph = isAltGraphEvent || altGraphHeldRef.current;
      // On Windows international/Persian keyboards, Right Alt (AltGr) synthesizes ctrlKey=true; treat that as Alt, not Ctrl
      const hasGenuineCtrl = e.ctrlKey && !isAltGraph;

      const isLeftAltCtrlCombo =
        !isAltGraph &&
        !e.shiftKey &&
        ((e.code === 'ControlLeft' && e.altKey) ||
          (e.code === 'AltLeft' && e.ctrlKey));
      if (isLeftAltCtrlCombo) {
        e.preventDefault();
        handleOpenQuickCreateTag();
        return;
      }

      // Freeze Mode active (Alt + Shift released): Space = Apply & Stay, Enter = Apply & Next
      if (isHudFrozen) {
        if ((e.code === 'Space' || e.key === ' ') && !isHudSearchInput) {
          e.preventDefault();
          commitFrozenTags(false);
          return;
        }
        if (e.key === 'Enter' || e.code === 'Enter') {
          e.preventDefault();
          commitFrozenTags(true);
          return;
        }
      }

      // Tab or F while HUD is open (and not typing in search): Toggle Freeze/Pin Mode
      if (
        (isHoldingAlt || isHudFrozen) &&
        !isHudSearchInput &&
        !hasGenuineCtrl &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.code === 'Tab' || e.key === 'Tab' || e.code === 'KeyF' || e.key.toLowerCase() === 'f')
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleToggleHudFreeze();
        return;
      }

      // Hold-to-Tag Trigger: Alt only (including AltRight / AltGraph on Windows)
      if (!hasGenuineCtrl && !e.metaKey && isHoldTrigger) {
        e.preventDefault();
        if (!isHoldingAlt && !isHudFrozen) {
          holdStartFocusedIdRef.current = focusedPhotoId;
          preHoldPhotoCategoriesRef.current = buildTargetCategorySnapshot();
          holdCategoriesSnapshotRef.current = rankedRapidHoldCategories;
          setIsHoldingAlt(true);
          setModifiedDuringHold(false);
          setHudSearchQuery('');
        }
        return;
      }

      const hudVisible = isHoldingAlt || isHudFrozen;
      const isAltModifierActive = e.altKey || isHoldingAlt || isAltGraph;

      // While Rapid Hold HUD is visible (Alt held OR Frozen): Ctrl+N opens New Tag, '/' focuses search, typing filters
      if (hudVisible && hasGenuineCtrl && !e.altKey && !e.metaKey && (e.code === 'KeyN' || e.key.toLowerCase() === 'n')) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenQuickCreateTag();
        return;
      }

      if (hudVisible && !isHudSearchInput) {
        if (e.key === '/' && !hasGenuineCtrl && !e.metaKey) {
          e.preventDefault();
          const input = document.querySelector<HTMLInputElement>('[data-testid="hud-prefix-search-input"]');
          input?.focus();
          return;
        }
        if (e.key === 'Backspace' || e.code === 'Backspace') {
          e.preventDefault();
          setHudSearchQuery((q) => q.slice(0, -1));
          return;
        }
        // Printable non-digit, non-space character -> append to live prefix search
        if (!hasGenuineCtrl && !e.metaKey && digit === null && e.key !== ' ') {
          const isPersianChar = e.key.length === 1 && /[\u0600-\u06FF]/.test(e.key);
          const isBasicLetter = e.key.length === 1 && /^[a-zA-Z0-9_\-.]$/.test(e.key);
          const isAltMacLetter =
            isAltModifierActive && /^Key([A-Z])$/.test(e.code) && !isPersianChar;
          if (isPersianChar || isBasicLetter || isAltMacLetter) {
            e.preventDefault();
            const ch = isAltMacLetter ? e.code.slice(3).toLowerCase() : e.key;
            setHudSearchQuery((q) => q + ch);
            return;
          }
        }
      }

      // Ctrl + Number (1..9, 0): Toggle tag filters on/off; Ctrl+0 clears all tag filters.
      // First press resets to that tag (or clears it if it was already the sole active filter);
      // keeping Ctrl held while pressing numbers toggles each tag in/out of the active filter set.
      if (digit !== null && hasGenuineCtrl && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (digit === '0') {
          ctrlTagAccumulatedRef.current = false;
          setSelectedCategoryIds([]);
          setExcludedCategoryIds([]);
          notifyStatus('Cleared all tag filters');
          return;
        }
        const cat = resolveCategoryByQuickKey(digit, categories, activeBank);
        if (cat) {
          setFilterMode((fm) => (fm === 'untagged' || fm === 'rejected' ? 'all' : fm));
          setExcludedCategoryIds((prev) => prev.filter((id) => id !== cat.id));
          if (!ctrlTagAccumulatedRef.current) {
            ctrlTagAccumulatedRef.current = true;
            const prevSel = selectedCategoryIdsRef.current;
            if (prevSel.length === 1 && prevSel[0] === cat.id) {
              setSelectedCategoryIds([]);
              notifyStatus(`Cleared tag filter: ${cat.name}`);
            } else {
              setSelectedCategoryIds([cat.id]);
              notifyStatus(`Filter tag: ${cat.name} (Ctrl+${digit} again to off · Ctrl+0 clear all)`);
            }
          } else {
            const prevSel = selectedCategoryIdsRef.current;
            if (prevSel.includes(cat.id)) {
              setSelectedCategoryIds(prevSel.filter((id) => id !== cat.id));
              notifyStatus(`Removed tag filter: ${cat.name}`);
            } else {
              setSelectedCategoryIds([...prevSel, cat.id]);
              notifyStatus(`Combined tag filter: +${cat.name}`);
            }
          }
        }
        return;
      }

      // Shift + 1..5 / Shift + 0: Star Rating shortcut (repeat same rating clears to 0)
      if (
        digit !== null &&
        Number(digit) >= 0 &&
        Number(digit) <= 5 &&
        e.shiftKey &&
        !hasGenuineCtrl &&
        !e.altKey &&
        !e.metaKey &&
        !isHudSearchInput &&
        !hudVisible
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleSetRating(Number(digit));
        return;
      }

      // Number keys 1..9, 0 (Top row, Numpad, IME keyCode, or Persian numerals):
      // Even when HUD search input is focused, Alt+1..0 still tags immediately instead of being swallowed
      if (
        digit !== null &&
        !hasGenuineCtrl &&
        !e.metaKey &&
        (!isHudSearchInput || isAltModifierActive)
      ) {
        e.preventDefault();
        e.stopPropagation();
        const isSearchingInHud = hudVisible && hudSearchQuery.trim().length > 0;
        const baseOrder = hudVisible ? activeRapidHoldCategories : categories;
        const pool = isSearchingInHud
          ? filterCategoriesByPrefix(baseOrder, hudSearchQuery)
          : baseOrder;
        const cat = resolveCategoryByQuickKey(digit, pool, isSearchingInHud ? 0 : activeBank);
        if (cat) {
          if (isHudFrozen) {
            handleToggleStagedCategory(cat.id);
          } else {
            const inHoldMode = isAltModifierActive;
            if (inHoldMode && !isHoldingAlt) {
              holdStartFocusedIdRef.current = focusedPhotoId;
              preHoldPhotoCategoriesRef.current = buildTargetCategorySnapshot();
              holdCategoriesSnapshotRef.current = rankedRapidHoldCategories;
              setIsHoldingAlt(true);
            }
            handleToggleCategoryOnSelection(cat.id, inHoldMode);
            if (!inHoldMode) {
              notifyStatus(`Toggled [${digit}] ${cat.name}`);
            }
          }
        }
        return;
      }

      // If HUD search input is focused, let normal typing occur inside it
      if (isHudSearchInput) return;

      // Select All Visible: Ctrl/Cmd + A
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'A') {
        e.preventDefault();
        setSelectedPhotoIds(new Set(filteredPhotos.map((p) => p.id)));
        notifyStatus(`Selected all ${filteredPhotos.length} visible photos.`);
        return;
      }

      // Culling Undo: Ctrl/Cmd + Z
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'Z') {
        e.preventDefault();
        handleUndoCulling();
        return;
      }

      // Culling Redo: Ctrl/Cmd + Y or Ctrl/Cmd + Shift + Z
      if (
        (e.ctrlKey || e.metaKey) &&
        ((e.shiftKey && letter === 'Z') || (!e.shiftKey && letter === 'Y'))
      ) {
        e.preventDefault();
        handleRedoCulling();
        return;
      }

      // Delete / Backspace: Remove selected photo(s) from catalog (only when HUD is NOT open)
      if (
        !hudVisible &&
        (e.key === 'Delete' ||
          e.key === 'Backspace' ||
          e.code === 'Delete' ||
          e.code === 'Backspace')
      ) {
        e.preventDefault();
        handleDeletePhotosFromCatalog();
        return;
      }

      // Bank Switching: Tab (only when Alt is NOT pressed)
      if (!e.altKey && (e.key === 'Tab' || e.code === 'Tab')) {
        const totalBanks = Math.max(1, Math.ceil(categories.length / 10));
        if (totalBanks > 1) {
          e.preventDefault();
          setActiveBank((b) => (b + 1) % totalBanks);
        }
        return;
      }

      // Rotation (Q / E), View Mode Switching (G / L / S), Reject (X), & Arrow Navigation
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !isHudFrozen) {
        if (letter === 'Q') {
          e.preventDefault();
          handleRotatePhotos(-90);
          return;
        }
        if (letter === 'E') {
          e.preventDefault();
          handleRotatePhotos(90);
          return;
        }
        if (letter === 'G') {
          e.preventDefault();
          setViewMode('grid');
          return;
        }
        if (letter === 'L' || letter === 'V') {
          e.preventDefault();
          setViewMode('loupe');
          return;
        }
        if (letter === 'S') {
          e.preventDefault();
          setViewMode('split');
          return;
        }
        if (letter === 'C') {
          e.preventDefault();
          if (viewModeRef.current === 'compare') {
            setViewMode(prevViewModeBeforeCompareRef.current || 'loupe');
            return;
          }
          const visIds = filteredPhotosRef.current.map((p) => p.id);
          const selIds = Array.from(selectedPhotoIdsRef.current);
          const pair = resolveComparePair(visIds, selIds, focusedPhotoIdRef.current);
          prevViewModeBeforeCompareRef.current =
            viewModeRef.current === 'grid' || viewModeRef.current === 'split'
              ? viewModeRef.current
              : 'loupe';
          if (pair.leftId && pair.rightId) {
            setCompareLeftId(pair.leftId);
            setCompareRightId(pair.rightId);
          }
          setViewMode('compare');
          return;
        }
        if (letter === 'X') {
          e.preventDefault();
          handleToggleReject();
          return;
        }
        // Toggle Catalog & People Sidebar: [
        if (e.key === '[' || e.code === 'BracketLeft') {
          e.preventDefault();
          setSidebarCollapsed((c) => !c);
          return;
        }
        // Toggle Split Left Photo Panel: ]
        if (e.key === ']' || e.code === 'BracketRight') {
          e.preventDefault();
          setViewMode((vm) => (vm === 'split' ? 'loupe' : 'split'));
          return;
        }
        // Focus Global Search: /
        if (e.key === '/' && !e.shiftKey) {
          e.preventDefault();
          globalSearchInputRef.current?.focus();
          globalSearchInputRef.current?.select();
          return;
        }
        // Cycle Grid Display Mode (Standard -> Justified -> List): M
        if (letter === 'M') {
          e.preventDefault();
          setGridDisplayMode((prev) => {
            const next = prev === 'grid' ? 'justified' : prev === 'justified' ? 'list' : 'grid';
            notifyStatus(
              next === 'grid'
                ? 'Display mode: Standard Grid'
                : next === 'justified'
                ? 'Display mode: Lightroom Justified'
                : 'Display mode: Explorer List'
            );
            return next;
          });
          return;
        }
        // Cycle Grid Sort (O) / Reverse Direction (Shift+O)
        if (letter === 'O') {
          e.preventDefault();
          if (e.shiftKey) {
            setGridSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
          } else {
            const cycleOrder: GridSortBy[] = ['filename', 'date', 'tag', 'rating', 'camera'];
            setGridSortBy((prev) => {
              const idx = cycleOrder.indexOf(prev);
              const next = cycleOrder[(idx + 1) % cycleOrder.length];
              notifyStatus(`Sort: ${getGridSortLabel(next)}`);
              return next;
            });
          }
          return;
        }
        // Unified OS-Level Fullscreen Photo Viewer: Shift+F (same handler as F11 & context menu)
        if (letter === 'F' && e.shiftKey) {
          e.preventDefault();
          if (focusedPhotoId || filteredPhotos.length > 0 || loupeFullscreen) {
            handleToggleLoupeFullscreen();
          }
          return;
        }
        // Toggle Show Edited (Before / After) when photo has sidecar/rendered edit: \
        // (In Compare mode, \ is reserved for A/B Flip blink-comparison.)
        if (e.key === '\\' && !e.shiftKey) {
          if (viewModeRef.current === 'compare') return;
          e.preventDefault();
          if (focusedPhoto && isPhotoEdited(focusedPhoto)) {
            setLoupeShowEdited((v) => !v);
            setLoupeCompareMode(false);
          } else {
            notifyStatus('No .xmp sidecar or rendered edit on this photo.');
          }
          return;
        }
        // Toggle Before / After Compare slider: Y
        if (letter === 'Y' && !e.shiftKey) {
          e.preventDefault();
          if (focusedPhoto && isPhotoEdited(focusedPhoto)) {
            setLoupeCompareMode((v) => !v);
          } else {
            notifyStatus('No .xmp sidecar or rendered edit to compare on this photo.');
          }
          return;
        }
        // Toggle Auto-Advance: F
        if (letter === 'F') {
          e.preventDefault();
          setAutoAdvance((a) => {
            const next = !a;
            notifyStatus(`Auto-Advance: ${next ? 'ON' : 'OFF'}`);
            return next;
          });
          return;
        }
        // Preview Size Zoom Out (-) / Zoom In (+ or =) across 1..10 columns
        if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          setGridCols((c) => clampGridColumns(c + 1));
          return;
        }
        if (
          e.key === '+' ||
          e.key === '=' ||
          e.code === 'Equal' ||
          e.code === 'NumpadAdd'
        ) {
          e.preventDefault();
          setGridCols((c) => clampGridColumns(c - 1));
          return;
        }
        if (isQuestionMark && e.shiftKey) {
          e.preventDefault();
          setShortcutsOpen((o) => !o);
          return;
        }
        if (e.key === 'ArrowRight' || e.code === 'ArrowRight') {
          e.preventDefault();
          navigateRelative(1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.code === 'ArrowLeft') {
          e.preventDefault();
          navigateRelative(-1);
          return;
        }
        if (e.key === 'ArrowDown' || e.code === 'ArrowDown') {
          e.preventDefault();
          const step = viewMode === 'loupe' ? 1 : Math.max(1, gridColumns);
          navigateRelative(step);
          return;
        }
        if (e.key === 'ArrowUp' || e.code === 'ArrowUp') {
          e.preventDefault();
          const step = viewMode === 'loupe' ? 1 : Math.max(1, gridColumns);
          navigateRelative(-step);
          return;
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const { isHoldTrigger } = normalizeShortcutKey(e);
      if (e.key === 'Control' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
        ctrlTagAccumulatedRef.current = false;
      }
      if (e.key === 'AltGraph' || e.code === 'AltRight') {
        altGraphHeldRef.current = false;
      }
      if (isHoldTrigger && isHoldingAlt) {
        e.preventDefault();
        if (freezeArmedRef.current) {
          enterHudFreezeMode();
        } else {
          commitHoldSessionAndMaybeAdvance();
        }
      }
    };

    return { onKeyDown: handleKeyDown, onKeyUp: handleKeyUp };
  })();

  useEffect(() => {
    const down = (e: KeyboardEvent) => keyHandlersRef.current.onKeyDown(e);
    const up = (e: KeyboardEvent) => keyHandlersRef.current.onKeyUp(e);
    const resetCtrl = () => {
      ctrlTagAccumulatedRef.current = false;
    };
    window.addEventListener('keydown', down, { capture: true });
    window.addEventListener('keyup', up, { capture: true });
    window.addEventListener('blur', resetCtrl);
    return () => {
      window.removeEventListener('keydown', down, { capture: true });
      window.removeEventListener('keyup', up, { capture: true });
      window.removeEventListener('blur', resetCtrl);
    };
  }, []);

  const pendingProjectSourceDirRef = useRef<{ projectId: string; sourceDir: string } | null>(null);

  // Reusable non-blocking preview & EXIF extraction pipeline (used by BOTH regular & subfolder imports)
  const runPreviewExtractionPool = useCallback(
    (assetsToExtract: PhotoAsset[], savedSession: SessionPersistenceData | null) => {
      if (assetsToExtract.length === 0) return;

      // For Electron local JPEGs/rasters: attach lumi-media:// ONLY to fullResUrl (for Loupe),
      // NEVER to thumbnailUrl (Grid & Filmstrip always receive baked <=420px thumbnails).
      const jpgFullResMap = new Map<string, string>();
      for (const asset of assetsToExtract) {
        if (asset.format === 'JPG') {
          const mediaUrl = buildLumiMediaUrl(asset.jpgPath || asset.filePath);
          if (mediaUrl) {
            jpgFullResMap.set(asset.id, mediaUrl);
          }
        }
      }
      if (jpgFullResMap.size > 0) {
        setPhotos((prev) =>
          prev.map((p) => {
            const u = jpgFullResMap.get(p.id);
            return u && !p.fullResUrl ? { ...p, fullResUrl: u } : p;
          })
        );
      }

      const pool = workerPoolRef.current;
      if (!pool) {
        logWarn('preview', 'NefWorkerPool unavailable — falling back to on-demand preview resolution');
        return;
      }

      // Bind this extraction run to the current projectId + AbortController
      const runProjectId = activeProjectIdRef.current;
      const runId = ++extractionRunSeqRef.current;
      const runAbortController = new AbortController();
      const runSignal = runAbortController.signal;
      if (extractionRunRef.current) {
        extractionRunRef.current.abortController.abort();
        rawThumbQueueRef.current.cancelProject(extractionRunRef.current.projectId);
      }
      extractionRunRef.current = {
        projectId: runProjectId,
        runId,
        abortController: runAbortController,
      };
      const isRunStale = () =>
        runSignal.aborted ||
        activeProjectIdRef.current !== runProjectId ||
        extractionRunRef.current?.runId !== runId;

      const total = assetsToExtract.length;
      logInfo('preview', `Starting preview extraction batch (${total} photos)`);
      setImportProgress({
        processed: 0,
        total,
        activeFilename: assetsToExtract[0].displayFilename,
        projectId: runProjectId,
      });

      let completed = 0;
      let failed = 0;
      let progressCleared = false;
      const sourceCounts: Record<string, number> = {};
      let latestFilename = assetsToExtract[0].displayFilename;
      let flushTimer: number | null = null;
      const pendingUpdates = new Map<
        string,
        {
          thumbUrl: string;
          fullUrl: string;
          thumbBlob?: Blob;
          fullBlob?: Blob;
          extractedByteLength: number;
          dimensions: string;
          width?: number;
          height?: number;
          orientationDegrees: number;
          exifOrientation?: number;
          imageHasExifOrientation?: boolean;
          exif?: ExtractedExifFields;
        }
      >();

      const clearRunProgress = () => {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (progressCleared) return;
        progressCleared = true;
        if (extractionRunRef.current?.runId === runId) {
          extractionRunRef.current = null;
        }
        setImportProgress((prev) =>
          !prev || prev.projectId === runProjectId ? null : prev
        );
      };

      runSignal.addEventListener(
        'abort',
        () => {
          pendingUpdates.clear();
          clearRunProgress();
        },
        { once: true }
      );

      const flushBatch = (isFinal: boolean) => {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (isRunStale()) {
          pendingUpdates.clear();
          clearRunProgress();
          return;
        }
        if (isFinal || completed >= total) {
          clearRunProgress();
        } else {
          setImportProgress({
            processed: completed,
            total,
            activeFilename: latestFilename,
            projectId: runProjectId,
          });
        }

        if (pendingUpdates.size === 0) return;
        const batch = new Map(pendingUpdates);
        pendingUpdates.clear();

        React.startTransition(() => {
          if (isRunStale()) return;
          setPhotos((prev) =>
            prev.map((p) => {
              const upd = batch.get(p.id);
              if (!upd) return p;
              const hasSavedRot = Boolean(
                savedSession &&
                  (savedSession.assignments[p.basename] ||
                    savedSession.assignments[p.displayFilename])
              );
              const nextRotation = resolveSafePhotoRotation({
                existingRotation: p.rotation || 0,
                hasSavedUserRotation: hasSavedRot,
                exifOrientationDegrees: upd.orientationDegrees,
                imageHasExifOrientation: Boolean(upd.imageHasExifOrientation),
              });
              const nextWidth = upd.width && upd.width > 0 ? upd.width : p.width;
              const nextHeight = upd.height && upd.height > 0 ? upd.height : p.height;
              const nextAspectRatio =
                nextWidth && nextHeight ? nextWidth / nextHeight : p.aspectRatio;
              return {
                ...p,
                thumbnailUrl: upd.thumbUrl,
                fullResUrl: upd.fullUrl,
                thumbBlob: upd.thumbBlob ?? p.thumbBlob,
                fullBlob: upd.fullBlob ?? p.fullBlob,
                extractedJpegSize: upd.extractedByteLength,
                width: nextWidth,
                height: nextHeight,
                aspectRatio: nextAspectRatio,
                rotation: nextRotation,
                exifOrientation: upd.exifOrientation ?? p.exifOrientation ?? 1,
                orientationSchemaVersion: CURRENT_ORIENTATION_SCHEMA_VERSION,
                needsOrientationRefresh: false,
                exif: {
                  camera: upd.exif?.camera || p.exif.camera,
                  lens: upd.exif?.lens || p.exif.lens,
                  focalLength: upd.exif?.focalLength || p.exif.focalLength,
                  aperture: upd.exif?.aperture || p.exif.aperture,
                  shutterSpeed: upd.exif?.shutterSpeed || p.exif.shutterSpeed,
                  iso: upd.exif?.iso || p.exif.iso,
                  dimensions: upd.dimensions || p.exif.dimensions,
                },
              };
            })
          );
        });
      };

      const finishOne = (err?: unknown, filename?: string) => {
        if (isRunStale()) {
          clearRunProgress();
          return;
        }
        completed++;
        if (err) {
          const isAbort = err instanceof Error && err.name === 'AbortError';
          if (!isAbort) {
            failed++;
            logWarn('raw', `Thumbnail extraction failed for ${filename || 'photo'}`, err);
          }
        }
        if (completed >= total) {
          const sourceSummary = Object.entries(sourceCounts)
            .map(([k, v]) => `${k}=${v}`)
            .join(', ');
          logInfo(
            'preview',
            `Preview extraction batch complete (${completed - failed}/${total} ok, ${failed} failed)${sourceSummary ? ` [${sourceSummary}]` : ''}`
          );
          flushBatch(true);
        } else if (completed <= 6) {
          flushBatch(false);
        } else if (flushTimer === null) {
          flushTimer = window.setTimeout(() => {
            flushTimer = null;
            flushBatch(completed >= total);
          }, 160);
        }
      };

      const parseDimsPair = (dimStr?: string): { width?: number; height?: number } => {
        if (!dimStr) return {};
        const m = dimStr.match(/(\d+)\s*[×xX]\s*(\d+)/);
        if (!m) return {};
        const w = Number(m[1]);
        const h = Number(m[2]);
        return w > 0 && h > 0 ? { width: w, height: h } : {};
      };

      const queue = rawThumbQueueRef.current;

      for (const asset of assetsToExtract) {
        const native = getLumiNative();
        const diskPath = asset.nefPath || asset.jpgPath || asset.filePath;

        // Electron fast-path for local RAW files: extract ONLY embedded JPEG bytes in main process
        // through strict bounded concurrency queue (max 3), never transferring 30MB RAW over IPC.
        if (native?.raw?.extractThumb && diskPath && asset.format !== 'JPG') {
          void queue
            .enqueue({
              id: asset.id,
              projectId: runProjectId,
              signal: runSignal,
              run: async (signal) => {
                if (signal.aborted || isRunStale()) return;
                const extLabel = (asset.rawExtension || diskPath.split('.').pop() || 'RAW').toUpperCase();
                try {
                  const res = await native.raw!.extractThumb(diskPath);
                  if (signal.aborted || isRunStale()) return;
                  if (res.ok && res.jpegBytes && res.jpegBytes.byteLength > 0) {
                    const srcTag = res.source || 'ifd-offset';
                    sourceCounts[srcTag] = (sourceCounts[srcTag] || 0) + 1;
                    if (completed < 8 || completed % 100 === 0) {
                      logInfo('raw', `[${extLabel}] ${asset.displayFilename} extracted via ${srcTag}`);
                    }
                  const rawBytes = new Uint8Array(res.jpegBytes.byteLength);
                  rawBytes.set(res.jpegBytes);
                  const baked = await bakeUprightImageBlob(rawBytes, {
                    orientationDegrees: res.orientationDegrees || 0,
                    embeddedHasExifOrientation: Boolean(res.embeddedHasExifOrientation),
                    maxLongEdge: THUMB_MAX_LONG_EDGE,
                    quality: THUMB_JPEG_QUALITY,
                  });
                  if (signal.aborted || isRunStale()) return;
                  const thumbBlob = baked.blob;
                  const thumbUrl = URL.createObjectURL(thumbBlob);
                  objectUrlsRef.current.push(thumbUrl);
                  liveObjectUrlsSetRef.current.add(thumbUrl);
                  latestFilename = asset.displayFilename;
                  const swapAxes =
                    !res.embeddedHasExifOrientation &&
                    (res.orientationDegrees === 90 || res.orientationDegrees === 270);
                  const origW = res.width && res.width > 0 ? res.width : undefined;
                  const origH = res.height && res.height > 0 ? res.height : undefined;
                  const w = origW && origH ? (swapAxes ? origH : origW) : baked.width || origW;
                  const h = origW && origH ? (swapAxes ? origW : origH) : baked.height || origH;
                  pendingUpdates.set(asset.id, {
                    thumbUrl,
                    fullUrl: thumbUrl,
                    thumbBlob,
                    fullBlob: undefined,
                    extractedByteLength: thumbBlob.size,
                    dimensions: w && h ? `${w} × ${h}` : '',
                    width: w,
                    height: h,
                    orientationDegrees: baked.didBake ? 0 : res.orientationDegrees || 0,
                    exifOrientation: res.orientation || 1,
                    imageHasExifOrientation: baked.didBake
                      ? true
                      : Boolean(res.embeddedHasExifOrientation),
                    exif: res.exif
                      ? {
                          camera: res.exif.camera || res.exif.make,
                          lens: res.exif.lens,
                          focalLength: res.exif.focalLength,
                          aperture: res.exif.aperture,
                          shutterSpeed: res.exif.shutter,
                          iso: res.exif.iso,
                        }
                      : undefined,
                  });
                  finishOne();
                  return;
                }

                // Graceful fallback: no displayable embedded JPEG (SOF0/SOF2) found -> decode via libraw-wasm
                logWarn(
                  'raw',
                  `[${extLabel}] No displayable embedded JPEG for ${asset.displayFilename}; trying libraw-fallback`,
                  res.error
                );
                const ab = await native.fs.readFile(diskPath);
                if (signal.aborted || isRunStale()) return;
                const decoded = await decodeFullRawSensorToBlob(new Uint8Array(ab), 2, 0.9);
                if (signal.aborted || isRunStale()) return;
                const baked = await bakeUprightImageBlob(decoded.blob, {
                  orientationDegrees: res.orientationDegrees || 0,
                  embeddedHasExifOrientation: false,
                  maxLongEdge: THUMB_MAX_LONG_EDGE,
                  quality: THUMB_JPEG_QUALITY,
                });
                if (signal.aborted || isRunStale()) return;
                sourceCounts['libraw-fallback'] = (sourceCounts['libraw-fallback'] || 0) + 1;
                logInfo('raw', `[${extLabel}] ${asset.displayFilename} decoded via libraw-fallback (${decoded.width}×${decoded.height})`);
                const thumbUrl = URL.createObjectURL(baked.blob);
                objectUrlsRef.current.push(thumbUrl);
                liveObjectUrlsSetRef.current.add(thumbUrl);
                latestFilename = asset.displayFilename;
                pendingUpdates.set(asset.id, {
                  thumbUrl,
                  fullUrl: thumbUrl,
                  thumbBlob: baked.blob,
                  fullBlob: undefined,
                  extractedByteLength: baked.blob.size,
                  dimensions: decoded.width && decoded.height ? `${decoded.width} × ${decoded.height}` : '',
                  width: baked.width || decoded.width || undefined,
                  height: baked.height || decoded.height || undefined,
                  orientationDegrees: baked.didBake ? 0 : res.orientationDegrees || 0,
                  exifOrientation: res.orientation || 1,
                  imageHasExifOrientation: true,
                  exif: res.exif
                    ? {
                        camera: res.exif.camera || res.exif.make,
                        lens: res.exif.lens,
                        focalLength: res.exif.focalLength,
                        aperture: res.exif.aperture,
                        shutterSpeed: res.exif.shutter,
                        iso: res.exif.iso,
                      }
                    : undefined,
                });
                finishOne();
              } catch (err) {
                finishOne(err, `[${extLabel}] ${asset.displayFilename}`);
              }
            },
            })
            .catch((err) => {
              if (!isRunStale()) {
                finishOne(err, asset.displayFilename);
              }
            });
          continue;
        }

        if (asset.format === 'JPG' && (jpgFullResMap.has(asset.id) || asset.jpgFile)) {
          const mediaFullUrl = jpgFullResMap.get(asset.id) || '';
          void queue
            .enqueue({
              id: asset.id,
              projectId: runProjectId,
              signal: runSignal,
              run: async (signal) => {
                if (signal.aborted || isRunStale()) return;
              try {
                let sourceBlob: Blob | null = asset.jpgFile || null;
                let headBytes: Uint8Array | null = null;
                if (native?.fs?.readFile && diskPath) {
                  const ab = await native.fs.readFile(diskPath);
                  if (signal.aborted) return;
                  const u8 = new Uint8Array(ab);
                  headBytes = u8.subarray(0, Math.min(u8.byteLength, 262144));
                  sourceBlob = new Blob([u8], { type: 'image/jpeg' });
                } else if (asset.jpgFile) {
                  const buf = await asset.jpgFile.slice(0, 262144).arrayBuffer();
                  if (signal.aborted) return;
                  headBytes = new Uint8Array(buf);
                } else if (mediaFullUrl) {
                  const resp = await fetch(mediaFullUrl, { signal });
                  if (!resp.ok || signal.aborted) {
                    finishOne();
                    return;
                  }
                  const ab = await resp.arrayBuffer();
                  if (signal.aborted) return;
                  const u8 = new Uint8Array(ab);
                  headBytes = u8.subarray(0, Math.min(u8.byteLength, 262144));
                  sourceBlob = new Blob([u8], { type: 'image/jpeg' });
                }
                if (signal.aborted) return;
                const exifTag = headBytes ? readJpegExifOrientationTag(headBytes) : 1;
                const exifDeg = orientationTagToDegrees(exifTag);
                const parsedExif = headBytes && headBytes.byteLength > 16 ? readBinaryExifSummary(headBytes) : undefined;
                const dims = headBytes && headBytes.byteLength > 16 ? readJpegDimensionsFromBytes(headBytes) : null;
                let thumbUrl = mediaFullUrl;
                let thumbBlob: Blob | undefined;
                let bakedW = dims?.width;
                let bakedH = dims?.height;
                let didBake = false;
                if (sourceBlob && sourceBlob.size > 0) {
                  const baked = await bakeUprightImageBlob(sourceBlob, {
                    orientationDegrees: exifDeg,
                    embeddedHasExifOrientation: exifTag > 1 && exifTag <= 8,
                    maxLongEdge: THUMB_MAX_LONG_EDGE,
                    quality: THUMB_JPEG_QUALITY,
                  });
                  if (signal.aborted) return;
                  if (baked.didBake) {
                    didBake = true;
                    thumbBlob = baked.blob;
                    thumbUrl = URL.createObjectURL(baked.blob);
                    objectUrlsRef.current.push(thumbUrl);
                    liveObjectUrlsSetRef.current.add(thumbUrl);
                    if (!dims && baked.width > 0 && baked.height > 0) {
                      bakedW = baked.width;
                      bakedH = baked.height;
                    }
                  }
                }
                const swapAxes = exifTag >= 5 && exifTag <= 8;
                const outW = dims ? (swapAxes ? dims.height : dims.width) : bakedW;
                const outH = dims ? (swapAxes ? dims.width : dims.height) : bakedH;
                latestFilename = asset.displayFilename;
                pendingUpdates.set(asset.id, {
                  thumbUrl,
                  fullUrl: mediaFullUrl || thumbUrl,
                  thumbBlob,
                  extractedByteLength: thumbBlob?.size || headBytes?.byteLength || 0,
                  dimensions: outW && outH ? `${outW} × ${outH}` : '',
                  width: outW,
                  height: outH,
                  orientationDegrees: didBake ? 0 : exifDeg,
                  exifOrientation: exifTag,
                  imageHasExifOrientation: true,
                  exif: parsedExif,
                });
                finishOne();
              } catch (err) {
                finishOne(err, asset.displayFilename);
              }
            },
            })
            .catch((err) => {
              if (!isRunStale()) {
                finishOne(err, asset.displayFilename);
              }
            });
          continue;
        }

        const sourceFile = asset.nefFile || asset.jpgFile;
        if (!sourceFile) {
          finishOne();
          continue;
        }

        void queue
          .enqueue({
            id: asset.id,
            projectId: runProjectId,
            signal: runSignal,
            run: async (signal) => {
              if (signal.aborted || isRunStale()) return;
              try {
                const {
                  thumbBlob: rawThumbBlob,
                  fullBlob,
                  extractedByteLength,
                  dimensions,
                  orientationDegrees,
                  exif,
                } = await pool.processFile(asset.id, sourceFile, THUMB_MAX_LONG_EDGE, true, signal);
              if (signal.aborted) return;
              const baked = await bakeUprightImageBlob(rawThumbBlob, {
                orientationDegrees: orientationDegrees || 0,
                maxLongEdge: THUMB_MAX_LONG_EDGE,
                quality: THUMB_JPEG_QUALITY,
              });
              if (signal.aborted) return;
              const thumbBlob = baked.blob;
              const thumbUrl = URL.createObjectURL(thumbBlob);
              const fullUrl =
                fullBlob && fullBlob !== rawThumbBlob
                  ? URL.createObjectURL(fullBlob)
                  : thumbUrl;
              objectUrlsRef.current.push(thumbUrl);
              liveObjectUrlsSetRef.current.add(thumbUrl);
              if (fullUrl !== thumbUrl) {
                objectUrlsRef.current.push(fullUrl);
                liveObjectUrlsSetRef.current.add(fullUrl);
              }
              const parsedDims = parseDimsPair(dimensions);
              latestFilename = asset.displayFilename;
              pendingUpdates.set(asset.id, {
                thumbUrl,
                fullUrl,
                thumbBlob,
                fullBlob: fullBlob || undefined,
                extractedByteLength,
                dimensions,
                width: baked.width || parsedDims.width,
                height: baked.height || parsedDims.height,
                orientationDegrees: baked.didBake ? 0 : orientationDegrees || 0,
                exifOrientation:
                  orientationDegrees === 90
                    ? 6
                    : orientationDegrees === 180
                      ? 3
                      : orientationDegrees === 270
                        ? 8
                        : 1,
                imageHasExifOrientation: true,
                exif,
              });
              finishOne();
            } catch (err) {
              finishOne(err, asset.displayFilename);
            }
          },
          })
          .catch((err) => {
            if (!isRunStale()) {
              finishOne(err, asset.displayFilename);
            }
          });
      }
    },
    []
  );

  // Auto-heal missing or revoked/stale blob: thumbnail URLs (e.g. restored .NEF/RAW photos stuck on RAW placeholder)
  const healedAttemptIdsRef = useRef<Set<string>>(new Set());
  const autoHealMissingThumbnails = useCallback(
    (targetPhotos: PhotoAsset[], forceRetry = false) => {
      if (targetPhotos.length === 0) return;
      if (extractionRunRef.current?.projectId === activeProjectIdRef.current) return;
      const liveUrls = liveObjectUrlsSetRef.current;
      const instantBlobUrlUpdates = new Map<string, string>();
      const instantMediaUrlUpdates = new Map<string, string>();
      const needsExtract: PhotoAsset[] = [];

      for (const p of targetPhotos) {
        const thumb = p.thumbnailUrl || '';
        const isDeadBlob = thumb.startsWith('blob:') && !liveUrls.has(thumb);
        const isMissing = !thumb || isDeadBlob;
        const needsOrientationReverify = Boolean(p.needsOrientationRefresh && !p.isSample);
        if (!isMissing && !needsOrientationReverify) continue;

        const diskPath = p.nefPath || p.jpgPath || p.filePath;
        // Legacy pre-v2 orientation migration: invalidate stale cached thumbnail & re-read EXIF
        if (needsOrientationReverify && (diskPath || p.nefFile || p.jpgFile)) {
          if (forceRetry || !healedAttemptIdsRef.current.has(p.id)) {
            healedAttemptIdsRef.current.add(p.id);
            needsExtract.push(p);
            continue;
          }
        }

        if (!isMissing) continue;

        if (p.thumbBlob && p.thumbBlob.size > 0) {
          const freshUrl = URL.createObjectURL(p.thumbBlob);
          objectUrlsRef.current.push(freshUrl);
          liveUrls.add(freshUrl);
          instantBlobUrlUpdates.set(p.id, freshUrl);
          continue;
        }

        // For JPGs without a baked <=420px thumbnail, keep fullResUrl pointed at lumi-media://
        // and queue thumbnail baking through runPreviewExtractionPool (never put full-res in Grid).
        if (p.format === 'JPG' && diskPath) {
          const mediaUrl = buildLumiMediaUrl(diskPath);
          if (mediaUrl && !p.fullResUrl) {
            instantMediaUrlUpdates.set(p.id, mediaUrl);
          }
        }

        if (!forceRetry && healedAttemptIdsRef.current.has(p.id)) continue;
        if (diskPath || p.nefFile || p.jpgFile) {
          healedAttemptIdsRef.current.add(p.id);
          needsExtract.push(p);
        }
      }

      if (instantBlobUrlUpdates.size > 0 || instantMediaUrlUpdates.size > 0) {
        setPhotos((prev) =>
          prev.map((p) => {
            const bUrl = instantBlobUrlUpdates.get(p.id);
            if (bUrl) return { ...p, thumbnailUrl: bUrl, fullResUrl: p.fullBlob ? bUrl : p.fullResUrl || bUrl };
            const mUrl = instantMediaUrlUpdates.get(p.id);
            if (mUrl) return { ...p, fullResUrl: mUrl };
            return p;
          })
        );
      }

      if (needsExtract.length > 0) {
        runPreviewExtractionPool(needsExtract, null);
      }
    },
    [runPreviewExtractionPool]
  );

  // Guard to prevent automatic post-commit auto-heal effect from firing a redundant second extraction batch during Resync/import
  const suppressAutoHealRef = useRef(false);

  // Trigger thumbnail auto-heal once after restoring a saved session or switching projects
  useEffect(() => {
    if (!isSessionRestored || photos.length === 0) return;
    if (suppressAutoHealRef.current) return;
    const t = window.setTimeout(() => {
      if (suppressAutoHealRef.current) return;
      autoHealMissingThumbnails(photosRef.current, false);
    }, 180);
    return () => window.clearTimeout(t);
  }, [isSessionRestored, activeProjectId, photos.length, autoHealMissingThumbnails]);

  // Process raw File entries through our pairing, multi-source manager & Web Worker extraction pipeline
  const ingestRawFileEntries = useCallback(
    async (
      entries: RawFileEntry[],
      sourceFolderName: string,
      handle: any | null = null,
      options?: {
        mode?: 'auto' | 'append' | 'replace' | 'resync';
        sourceKind?: ProjectSource['kind'];
        resyncSourceId?: string;
        parentSourceId?: string;
        relativePath?: string;
        explicitSourceId?: string;
        sourceDiskPath?: string;
      }
    ) => {
      // Partition incoming files so .xmp sidecars & companion rendered edits (e.g. DSC_1234-Edit.jpg)
      // attach to their parent photo instead of creating duplicate catalog entries.
      const { mediaEntries, xmpByStem, renderedEditByStem } = partitionMediaAndSidecars(entries);
      const pairedAssets = pairFilesIntoAssets(mediaEntries);
      if (pairedAssets.length === 0) {
        notifyStatus('No supported RAW or .JPG files found in the selected source.');
        return;
      }

      const normalizedSrcDiskRoot = options?.sourceDiskPath
        ? normalizeDiskPath(options.sourceDiskPath)
        : '';

      // Synchronously attach companion flags, relativePath & rendered edit preview URLs
      const sidecarEnrichedAssets: PhotoAsset[] = pairedAssets.map((asset) => {
        const stem = asset.basename.toLowerCase();
        const xmpEntry = xmpByStem.get(stem);
        const renderedEntry = renderedEditByStem.get(stem);
        const relPath =
          asset.relativePath ||
          (normalizedSrcDiskRoot && asset.filePath
            ? computeRelativePathFromRoot(normalizedSrcDiskRoot, asset.filePath)
            : '') ||
          asset.displayFilename;
        if (!xmpEntry && !renderedEntry && relPath === asset.relativePath) return asset;
        const editedPreviewUrl = renderedEntry?.file
          ? URL.createObjectURL(renderedEntry.file)
          : undefined;
        return {
          ...asset,
          ...(relPath ? { relativePath: relPath } : {}),
          ...(xmpEntry
            ? {
                hasXmpSidecar: true,
                xmpFileName: xmpEntry.name,
                xmpModifiedAt: xmpEntry.lastModified,
              }
            : {}),
          ...(renderedEntry
            ? {
                hasRenderedEdit: true,
                editedFileName: renderedEntry.name,
                editedFile: renderedEntry.file,
                editedPreviewUrl,
              }
            : {}),
          ...(xmpEntry || renderedEntry ? { isEdited: true } : {}),
        };
      });

      const mode = options?.mode || 'auto';
      const sourceKind: ProjectSource['kind'] =
        options?.sourceKind || (handle ? 'folder' : 'files');

      const currentPhotos = photosRef.current;
      const onlySamplesOrEmpty =
        currentPhotos.length === 0 || currentPhotos.every((p) => Boolean(p.isSample));

      const shouldResync = mode === 'resync' && Boolean(options?.resyncSourceId);
      const shouldAppend =
        !shouldResync &&
        (mode === 'append' || (mode === 'auto' && !onlySamplesOrEmpty));

      logInfo('import', `Ingesting ${sidecarEnrichedAssets.length} paired asset(s) from "${sourceFolderName}"`, {
        mode,
        shouldResync,
        shouldAppend,
        existingCount: currentPhotos.length,
      });

      // Apply any saved session tags/rotations for this folder name when replacing
      const savedSession = !shouldAppend && !shouldResync ? loadSessionFromLocal(sourceFolderName) : null;
      const hydratedAssets = savedSession
        ? applySessionToAssets(sidecarEnrichedAssets, savedSession)
        : sidecarEnrichedAssets;

      // Asynchronously parse .xmp XML payloads so crop/rotation/filter metadata lands without blocking import
      if (xmpByStem.size > 0) {
        const parseTargets = Array.from(xmpByStem.entries()).filter(
          ([, entry]) => Boolean(entry.file)
        );
        if (parseTargets.length > 0) {
          void Promise.all(
            parseTargets.map(async ([stem, entry]) => {
              try {
                if (!entry.file) return null;
                const xml = await entry.file.text();
                return { stem, parsed: parseXmpSidecarText(xml), entry };
              } catch {
                return null;
              }
            })
          ).then((results) => {
            const byStem = new Map<string, { parsed: ReturnType<typeof parseXmpSidecarText>; entry: RawFileEntry }>();
            for (const r of results) {
              if (r) byStem.set(r.stem, { parsed: r.parsed, entry: r.entry });
            }
            if (byStem.size === 0) return;
            setPhotos((prev) =>
              prev.map((p) => {
                const match = byStem.get(p.basename.toLowerCase());
                if (!match) return p;
                return {
                  ...p,
                  hasXmpSidecar: true,
                  xmpFileName: match.entry.name,
                  xmpModifiedAt: match.entry.lastModified,
                  xmpCrop: match.parsed.crop,
                  xmpAdjustments: match.parsed.adjustments,
                  xmpCssFilter: match.parsed.cssFilter,
                  isEdited: Boolean(p.hasRenderedEdit || match.parsed.hasAnyEdit || true),
                };
              })
            );
          });
        }
      }

      let assetsToExtract: PhotoAsset[] = [];

      if (shouldResync && options?.resyncSourceId) {
        const resyncId = options.resyncSourceId;
        const targetSource = projectSources.find((s) => s.id === resyncId);
        const label = targetSource?.name || sourceFolderName;
        const diff = computeIncrementalResyncDiff(
          currentPhotos,
          hydratedAssets,
          resyncId,
          label,
          {
            rootDiskPath: normalizedSrcDiskRoot || options?.sourceDiskPath,
            pruneMissingInSource: Boolean(options?.sourceDiskPath),
            rejectedSubfolders,
            rejectedPhotoKeys,
            tagBindings: liveTagBindings,
          }
        );

        // Revoke Blob URLs cleanly for removed/missing photos
        if (diff.removedPhotos.length > 0) {
          for (const rem of diff.removedPhotos) {
            for (const u of [rem.thumbnailUrl, rem.fullResUrl]) {
              if (u && u.startsWith('blob:') && liveObjectUrlsSetRef.current.has(u)) {
                try {
                  URL.revokeObjectURL(u);
                } catch {
                  // Ignore already revoked
                }
                liveObjectUrlsSetRef.current.delete(u);
              }
            }
          }
        }

        // Normalize nested folder hierarchy strictly from relative/disk paths
        const updatedSourcesDraft = projectSources.map((s) =>
          s.id === resyncId
            ? {
                ...s,
                dirHandle: handle || s.dirHandle,
                ...(normalizedSrcDiskRoot
                  ? { diskPath: normalizedSrcDiskRoot, rootPath: normalizedSrcDiskRoot }
                  : {}),
                lastSyncedAt: Date.now(),
              }
            : s
        );
        const hierarchy = normalizeSourceHierarchyFromPaths(updatedSourcesDraft, diff.nextPhotos);

        // Determine truly missing/dead thumbnails inside the resynced tree (single dedup pass)
        const liveUrls = liveObjectUrlsSetRef.current;
        const missingThumbPhotos: PhotoAsset[] = [];
        const queuedIdSet = new Set<string>();
        const pushUniqueExtract = (p: PhotoAsset) => {
          if (queuedIdSet.has(p.id)) return;
          queuedIdSet.add(p.id);
          missingThumbPhotos.push(p);
        };
        for (const p of diff.newlyAdded) pushUniqueExtract(p);
        for (const p of diff.modifiedPhotos) pushUniqueExtract(p);
        const normRootPrefix = normalizedSrcDiskRoot
          ? `${normalizeCanonicalDiskPath(normalizedSrcDiskRoot).replace(/\/+$/, '')}/`
          : '';
        for (const p of hierarchy.photos) {
          if (p.isSample || queuedIdSet.has(p.id)) continue;
          const inTree = normRootPrefix
            ? [p.filePath, p.nefPath, p.jpgPath].some((fp) =>
                normalizeCanonicalDiskPath(fp).startsWith(normRootPrefix)
              )
            : p.sourceId === resyncId;
          if (!inTree) continue;
          const thumb = p.thumbnailUrl || '';
          const isDeadBlob = thumb.startsWith('blob:') && !liveUrls.has(thumb);
          if (!thumb || isDeadBlob) {
            pushUniqueExtract(p);
          }
        }

        const didDataChange = !diff.isNoOp || hierarchy.changed;
        if (didDataChange) {
          suppressAutoHealRef.current = true;
          photosRef.current = hierarchy.photos;
          setPhotos(hierarchy.photos);
          setProjectSources(hierarchy.sources);
          window.setTimeout(() => {
            suppressAutoHealRef.current = false;
          }, 400);
        }

        assetsToExtract = missingThumbPhotos;
        if (diff.reboundPathCount > 0) {
          logInfo('import', `Resync re-bound ${diff.reboundPathCount} disk path(s) in "${label}"`);
        }

        if (diff.isNoOp && missingThumbPhotos.length === 0) {
          notifyStatus(
            diff.excludedByRejection.length > 0
              ? `Up to date — ${diff.excludedByRejection.length} excluded item${diff.excludedByRejection.length === 1 ? '' : 's'} stayed hidden`
              : `Already up to date — 0 new, 0 missing`
          );
        } else {
          notifyStatus(
            `Resynced "${label}": +${diff.newlyAdded.length} new, ${diff.modifiedPhotos.length} modified, ${diff.unchangedCount} unchanged${
              diff.relinkedByFingerprintCount > 0
                ? `, ${diff.relinkedByFingerprintCount} tag-linked`
                : ''
            }${diff.prunedCount > 0 ? `, -${diff.prunedCount} missing` : ''}${
              diff.excludedByRejection.length > 0
                ? `, ${diff.excludedByRejection.length} excluded`
                : ''
            }`
          );
        }
      } else if (shouldAppend) {
        const newSource = createProjectSource({
          id: options?.explicitSourceId,
          name: sourceFolderName,
          kind: sourceKind,
          dirHandle: handle,
          photoCount: hydratedAssets.length,
          parentSourceId: options?.parentSourceId,
          relativePath: options?.relativePath,
          diskPath: normalizedSrcDiskRoot || options?.sourceDiskPath,
          ...(normalizedSrcDiskRoot ? { rootPath: normalizedSrcDiskRoot } : {}),
        });
        const merged = mergeIncomingSourcePhotos(
          currentPhotos,
          hydratedAssets,
          newSource.id,
          newSource.name
        );
        if (merged.addedAssets.length === 0) {
          notifyStatus(`All files from "${sourceFolderName}" are already in this project.`);
          return;
        }
        newSource.photoCount = merged.addedAssets.length;
        const nextDeduped = deduplicatePhotos(merged.nextPhotos).photos;
        suppressAutoHealRef.current = true;
        photosRef.current = nextDeduped;
        setPhotos(nextDeduped);
        setProjectSources((prev) => [...prev, newSource]);
        window.setTimeout(() => {
          suppressAutoHealRef.current = false;
        }, 400);
        if (!dirHandle && handle) {
          setDirHandle(handle);
        }
        if (currentPhotos.length === 0) {
          setFocusedPhotoId(merged.addedAssets[0].id);
          setSelectedPhotoIds(new Set([merged.addedAssets[0].id]));
        }
        assetsToExtract = merged.addedAssets;
        notifyStatus(
          `Added source "${newSource.name}" (+${merged.addedAssets.length} photo${merged.addedAssets.length === 1 ? '' : 's'})`
        );
      } else {
        const newSource = createProjectSource({
          id: options?.explicitSourceId,
          name: sourceFolderName,
          kind: sourceKind,
          dirHandle: handle,
          photoCount: hydratedAssets.length,
          parentSourceId: options?.parentSourceId,
          relativePath: options?.relativePath,
          diskPath: normalizedSrcDiskRoot || options?.sourceDiskPath,
          ...(normalizedSrcDiskRoot ? { rootPath: normalizedSrcDiskRoot } : {}),
        });
        const taggedAssets = hydratedAssets.map((a) => ({
          ...a,
          sourceId: newSource.id,
          sourceLabel: newSource.name,
        }));

        setFolderName(sourceFolderName);
        setDirHandle(handle);
        setProjectSources([newSource]);

        // Update active project tab title to reflect imported folder if still default
        setProjects((prev) =>
          prev.map((p) =>
            p.id === activeProjectId
              ? {
                  ...p,
                  folderName: sourceFolderName,
                  name: p.name.startsWith('Project ') ? sourceFolderName : p.name,
                }
              : p
          )
        );

        suppressAutoHealRef.current = true;
        photosRef.current = taggedAssets;
        setPhotos(taggedAssets);
        setFocusedPhotoId(taggedAssets[0]?.id || null);
        setSelectedPhotoIds(
          taggedAssets[0] ? new Set([taggedAssets[0].id]) : new Set()
        );
        window.setTimeout(() => {
          suppressAutoHealRef.current = false;
        }, 400);
        assetsToExtract = taggedAssets;
      }

      if (assetsToExtract.length > 0) {
        runPreviewExtractionPool(assetsToExtract, savedSession);
      }
    },
    [activeProjectId, dirHandle, notifyStatus, projectSources, runPreviewExtractionPool]
  );

  // Loading Method 1: Native File System Access API (`window.showDirectoryPicker`)
  const handlePickNativeDirectory = useCallback(async (defaultPath?: string): Promise<any | null> => {
    const win = window as any;
    const intent = pendingImportIntentRef.current;
    pendingImportIntentRef.current = { mode: 'auto' };

    // Electron native directory dialog with real on-disk paths & subfolder tree detection
    const native = getLumiNative();
    if (native?.fs?.pickDirectory && native?.fs?.scanDirectory) {
      const explicitDefault = typeof defaultPath === 'string' && defaultPath.trim() ? defaultPath.trim() : undefined;
      const lastKnownFolderDir =
        explicitDefault ||
        [...projectSources].reverse().find((s) => s.kind === 'folder' && s.diskPath)?.diskPath ||
        (studioSettings.defaultProjectsDir?.trim() || undefined);
      const pickedDir = await native.fs.pickDirectory(lastKnownFolderDir);
      if (!pickedDir) return null;
      try {
        const scanned = await native.fs.scanDirectory(pickedDir, true);
        const grouped = groupScannedEntriesBySubfolder(
          pickedDir,
          scanned || [],
          (ext) => isSupportedPhotoExtension(ext) || (ext || '').toUpperCase() === 'XMP'
        );
        if (
          studioSettings.promptSubfolderDiscovery &&
          intent.mode !== 'resync' &&
          grouped.subfolders.length > 0
        ) {
          setSubfolderPrompt({
            rootFolderName: grouped.rootFolderName,
            rootEntries: grouped.rootEntries,
            rootDirHandle: null,
            rootDiskPath: pickedDir,
            subfolders: grouped.subfolders,
            intent,
          });
          return null;
        }
        const allEntries: RawFileEntry[] = (scanned || []).map((entry) => ({
          name: entry.name,
          size: entry.size,
          lastModified: entry.lastModified,
          diskPath: entry.path,
        }));
        await ingestRawFileEntries(allEntries, grouped.rootFolderName, null, {
          mode: intent.mode,
          sourceKind: 'folder',
          resyncSourceId: intent.resyncSourceId,
          sourceDiskPath: pickedDir,
        });
      } catch (err) {
        logError('import', `Failed to scan picked directory: ${pickedDir}`, err);
        notifyStatus('Could not read the selected folder.');
      }
      return null;
    }

    if (typeof win.showDirectoryPicker !== 'function') {
      pendingImportIntentRef.current = intent;
      folderInputRef.current?.click();
      return null;
    }

    try {
      const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
      const folderLabel = handle.name || 'Local_RAW_Folder';
      const { rootEntries, subfolders } = await discoverSubfoldersFromDirHandle(
        handle,
        (ext) => isSupportedPhotoExtension(ext) || (ext || '').toUpperCase() === 'XMP',
        4
      );

      if (
        studioSettings.promptSubfolderDiscovery &&
        intent.mode !== 'resync' &&
        subfolders.length > 0
      ) {
        setSubfolderPrompt({
          rootFolderName: folderLabel,
          rootEntries: rootEntries as RawFileEntry[],
          rootDirHandle: handle,
          subfolders,
          intent,
        });
        return handle;
      }

      // Auto-link as child source if manually added folder sits inside an existing folder source
      const parentMatch =
        intent.mode !== 'replace' && intent.mode !== 'resync'
          ? await findParentSourceForFolder(projectSources, folderLabel, handle)
          : null;

      await ingestRawFileEntries(rootEntries as RawFileEntry[], folderLabel, handle, {
        mode: intent.mode,
        sourceKind: 'folder',
        resyncSourceId: intent.resyncSourceId,
        parentSourceId: parentMatch?.parentSourceId,
        relativePath: parentMatch?.relativePath,
      });
      return handle;
    } catch {
      pendingImportIntentRef.current = intent;
      folderInputRef.current?.click();
      return null;
    }
  }, [ingestRawFileEntries, notifyStatus, projectSources, studioSettings.promptSubfolderDiscovery]);

  // Loading Method 2 & 3: Direct File Input / webkitdirectory / Drag & Drop
  const handleFileListSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const intent = pendingImportIntentRef.current;
      pendingImportIntentRef.current = { mode: 'auto' };

      const firstRelPath = (files[0] as any).webkitRelativePath as string | undefined;
      const hasRelFolder = Boolean(firstRelPath && firstRelPath.includes('/'));

      if (hasRelFolder && studioSettings.promptSubfolderDiscovery && intent.mode !== 'resync') {
        const { rootFolderName, rootFiles, subfolders } = discoverSubfoldersFromFileList(
          files,
          (ext) => isSupportedPhotoExtension(ext) || (ext || '').toUpperCase() === 'XMP'
        );
        if (subfolders.length > 0) {
          setSubfolderPrompt({
            rootFolderName: rootFolderName || 'Selected Folder',
            rootEntries: rootFiles.map((file) => ({
              name: file.name,
              size: file.size,
              lastModified: file.lastModified,
              file,
            })),
            rootDirHandle: null,
            subfolders,
            intent,
          });
          return;
        }
      }

      const entries: RawFileEntry[] = files.map((file) => ({
        name: file.name,
        size: file.size,
        lastModified: file.lastModified,
        file,
      }));

      const inferredFolder = hasRelFolder
        ? firstRelPath!.split('/')[0]
        : `Imported_Batch_${files.length}_Files`;

      const parentMatch =
        hasRelFolder && intent.mode !== 'replace' && intent.mode !== 'resync'
          ? await findParentSourceForFolder(projectSources, inferredFolder, null, firstRelPath)
          : null;

      await ingestRawFileEntries(entries, inferredFolder, null, {
        mode: intent.mode,
        sourceKind: hasRelFolder ? 'folder' : 'files',
        resyncSourceId: intent.resyncSourceId,
        parentSourceId: parentMatch?.parentSourceId,
        relativePath: parentMatch?.relativePath,
      });
    },
    [ingestRawFileEntries, projectSources, studioSettings.promptSubfolderDiscovery]
  );

  // Confirm handler for Subfolder Discovery modal: creates parent source + linked child subfolder sources
  const handleConfirmSubfolderImport = useCallback(
    async (selectedPaths: string[]) => {
      if (!subfolderPrompt) return;
      const prompt = subfolderPrompt;
      setSubfolderPrompt(null);

      const selectedSet = new Set(selectedPaths);
      const chosenSubs = prompt.subfolders.filter((s) => selectedSet.has(s.relativePath));
      const checkedKeys = chosenSubs
        .map((s) => normalizeRelativeSubfolderKey(s.relativePath))
        .filter(Boolean);
      const uncheckedSubs = prompt.subfolders
        .filter((s) => !selectedSet.has(s.relativePath))
        .map((s) => normalizeRelativeSubfolderKey(s.relativePath))
        .filter(Boolean);
      if (uncheckedSubs.length > 0 || checkedKeys.length > 0) {
        const checkedSet = new Set(checkedKeys);
        setRejectedSubfolders((prev) => {
          const filtered = prev.filter((k) => !checkedSet.has(normalizeRelativeSubfolderKey(k)));
          return Array.from(new Set([...filtered, ...uncheckedSubs]));
        });
      }

      const isResyncMode = prompt.intent.mode === 'resync' && Boolean(prompt.intent.resyncSourceId);
      const parentId = isResyncMode
        ? prompt.intent.resyncSourceId!
        : `src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const parentMatch =
        !isResyncMode && prompt.intent.mode !== 'replace'
          ? await findParentSourceForFolder(projectSources, prompt.rootFolderName, prompt.rootDirHandle)
          : null;

      const rootAssets = pairFilesIntoAssets(prompt.rootEntries).map((a) => ({
        ...a,
        id: `${parentId}::${a.id}`,
        sourceId: parentId,
        sourceLabel: prompt.rootFolderName,
      }));

      const newSources: ProjectSource[] = isResyncMode
        ? []
        : [
            createProjectSource({
              id: parentId,
              name: prompt.rootFolderName,
              kind: 'folder',
              dirHandle: prompt.rootDirHandle,
              photoCount: rootAssets.length,
              parentSourceId: parentMatch?.parentSourceId,
              relativePath: parentMatch?.relativePath,
              diskPath: prompt.rootDiskPath,
            }),
          ];

      let allIncoming: PhotoAsset[] = [...rootAssets];
      for (const sub of chosenSubs) {
        const subId = `src_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const subEntries: RawFileEntry[] = sub.nativeEntries
          ? sub.nativeEntries
          : sub.entries
            ? (sub.entries as RawFileEntry[])
            : (sub.files || []).map((file) => ({
                name: file.name,
                size: file.size,
                lastModified: file.lastModified,
                file,
              }));
        const paired = pairFilesIntoAssets(subEntries).map((a) => ({
          ...a,
          id: `${subId}::${a.id}`,
          sourceId: subId,
          sourceLabel: `${prompt.rootFolderName} / ${sub.name}`,
        }));
        newSources.push(
          createProjectSource({
            id: subId,
            name: sub.name,
            kind: 'folder',
            dirHandle: sub.dirHandle ?? null,
            photoCount: paired.length,
            parentSourceId: parentId,
            relativePath: sub.relativePath,
            diskPath: sub.diskPath,
          })
        );
        allIncoming = allIncoming.concat(paired);
      }

      const dedupedIncoming = deduplicatePhotos(allIncoming).photos;
      const currentPhotos = photosRef.current;
      const shouldReplace =
        prompt.intent.mode === 'replace' ||
        (prompt.intent.mode === 'auto' &&
          (currentPhotos.length === 0 || currentPhotos.every((p) => Boolean(p.isSample))));

      let assetsToExtract: PhotoAsset[] = [];
      if (shouldReplace) {
        const normalized = normalizeSourceHierarchyFromPaths(newSources, dedupedIncoming);
        suppressAutoHealRef.current = true;
        setFolderName(prompt.rootFolderName);
        setDirHandle(prompt.rootDirHandle);
        setProjectSources(normalized.sources);
        setPhotos(normalized.photos);
        window.setTimeout(() => {
          suppressAutoHealRef.current = false;
        }, 400);
        if (normalized.photos[0]) {
          setFocusedPhotoId(normalized.photos[0].id);
          setSelectedPhotoIds(new Set([normalized.photos[0].id]));
        } else {
          setFocusedPhotoId(null);
          setSelectedPhotoIds(new Set());
        }
        assetsToExtract = normalized.photos;
      } else {
        const merged = mergeIncomingSourcePhotos(
          currentPhotos,
          dedupedIncoming,
          parentId,
          prompt.rootFolderName
        );
        // Preserve per-subfolder sourceId/sourceLabel assigned above
        const metaById = new Map(dedupedIncoming.map((a) => [a.id, { sourceId: a.sourceId, sourceLabel: a.sourceLabel }]));
        const restoredSourcePhotos = merged.addedAssets.map((a) => {
          const origMeta = metaById.get(a.id);
          return origMeta ? { ...a, sourceId: origMeta.sourceId, sourceLabel: origMeta.sourceLabel } : a;
        });
        const mergedMap = new Map(restoredSourcePhotos.map((a) => [a.id, a]));
        const finalList = merged.nextPhotos.map((p) => mergedMap.get(p.id) || p);
        const normalized = normalizeSourceHierarchyFromPaths([...projectSources, ...newSources], finalList);
        suppressAutoHealRef.current = true;
        setProjectSources(normalized.sources);
        setPhotos(normalized.photos);
        window.setTimeout(() => {
          suppressAutoHealRef.current = false;
        }, 400);
        if (!dirHandle && prompt.rootDirHandle) setDirHandle(prompt.rootDirHandle);
        assetsToExtract = restoredSourcePhotos;
      }

      logInfo('import', `Subfolder import added ${assetsToExtract.length} photo(s) from "${prompt.rootFolderName}"`, {
        subfolders: chosenSubs.length,
        replace: shouldReplace,
      });

      if (assetsToExtract.length > 0) {
        runPreviewExtractionPool(assetsToExtract, null);
      }

      notifyStatus(
        `Imported "${prompt.rootFolderName}" + ${chosenSubs.length} subfolder${chosenSubs.length === 1 ? '' : 's'} (${assetsToExtract.length} photos).`
      );
    },
    [subfolderPrompt, projectSources, dirHandle, notifyStatus, runPreviewExtractionPool]
  );

  // Copy selected photos to system clipboard (Ctrl+C & Context Menu)
  const handleCopySelectedPhotos = useCallback(
    async (explicitIds?: string[]) => {
      const targetIds = explicitIds && explicitIds.length > 0
        ? explicitIds
        : Array.from(selectedPhotoIdsRef.current);
      const targetPhotos = photos.filter((p) => targetIds.includes(p.id));
      const res = await copyPhotosToClipboard(
        targetPhotos.length > 0 ? targetPhotos : focusedPhoto ? [focusedPhoto] : [],
        studioSettings.copyIncludesFilenamesText,
        projectSources
      );
      logInfo('clipboard', `Copy photos action: ${res.message}`, {
        count: targetPhotos.length,
      });
      notifyStatus(res.message);
    },
    [photos, focusedPhoto, studioSettings.copyIncludesFilenamesText, projectSources, notifyStatus]
  );

  // Quick Export selected photos directly to ONE chosen folder (Ctrl+E & Context Menu)
  const handleQuickExportSelected = useCallback(
    async (explicitIds?: string[]) => {
      const targetIds = explicitIds && explicitIds.length > 0
        ? explicitIds
        : Array.from(selectedPhotoIdsRef.current);
      const targetPhotos =
        targetIds.length > 0
          ? photos.filter((p) => targetIds.includes(p.id))
          : focusedPhoto
            ? [focusedPhoto]
            : [];
      if (targetPhotos.length === 0) {
        notifyStatus('Select one or more photos first to export.');
        return;
      }

      const remembered = studioSettings.rememberExportDirectories ? lastExportDirHandle : null;
      const hasFsApi = typeof (window as any).showDirectoryPicker === 'function';
      let chosenHandle: any | null = null;
      let fellBackFromIframe = false;
      if (hasFsApi) {
        const pickRes = await pickDirectorySafe(remembered, 'luminance-quick-export');
        if (pickRes.status === 'cancelled') {
          notifyStatus('Quick export cancelled.');
          return;
        }
        if (pickRes.status === 'picked' && pickRes.handle) {
          chosenHandle = pickRes.handle;
          if (studioSettings.rememberExportDirectories) {
            setLastExportDirHandle(chosenHandle);
          }
        } else {
          // Cross-origin iframe or picker error -> gracefully fall back to browser Downloads
          fellBackFromIframe = pickRes.status === 'blocked_iframe';
        }
      }

      const res = await exportPhotosToDirectory(
        targetPhotos,
        chosenHandle,
        studioSettings.quickExportRawPairMode
      );
      notifyStatus(
        res.method === 'disk'
          ? `Exported ${res.exportedCount} file(s) directly to "${res.folderName}".`
          : fellBackFromIframe
            ? `Folder picker unavailable inside embedded preview — downloaded ${res.exportedCount} file(s) instead.`
            : `Downloaded ${res.exportedCount} file(s) to your browser Downloads folder.`
      );
    },
    [
      photos,
      focusedPhoto,
      lastExportDirHandle,
      studioSettings.rememberExportDirectories,
      studioSettings.quickExportRawPairMode,
      notifyStatus,
    ]
  );

  // Multi-Source Project Management Handlers
  const handleOpenProjectSources = useCallback(() => setProjectSourcesOpen(true), []);
  const handleCloseProjectSources = useCallback(() => setProjectSourcesOpen(false), []);

  const handleAddFolderSource = useCallback(() => {
    pendingImportIntentRef.current = { mode: 'append' };
    handlePickNativeDirectory();
  }, [handlePickNativeDirectory]);

  const handleAddFilesSource = useCallback(() => {
    pendingImportIntentRef.current = { mode: 'append' };
    fileInputRef.current?.click();
  }, []);

  const handleReplaceWithFolderSource = useCallback(() => {
    pendingImportIntentRef.current = { mode: 'replace' };
    handlePickNativeDirectory();
  }, [handlePickNativeDirectory]);

  const handleToggleProjectSource = useCallback((sourceId: string) => {
    setProjectSources((prev) => toggleProjectSourceEnabled(prev, sourceId));
  }, []);

  const handleCreateVirtualFolder = useCallback(
    (name: string, parentSourceId?: string) => {
      const vf = createVirtualFolder(name, parentSourceId, projectSources);
      setProjectSources((prev) => [...prev, vf]);
      setSelectedFolderIds([vf.id]);
      setUnseenSourceIds((prev) => {
        const next = new Set(prev);
        next.add(vf.id);
        return next;
      });
      notifyStatus(`Created virtual folder "${vf.name}" (metadata only — nothing created on disk yet).`);
    },
    [projectSources, notifyStatus]
  );

  const handleRenameProjectSource = useCallback(
    async (sourceId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const target = projectSources.find((s) => s.id === sourceId);
      if (!target || target.name === trimmed) return;

      if (target.kind === 'virtual') {
        const res = applyDiskFolderRenameUpdates(projectSources, photos, sourceId, trimmed);
        setProjectSources(res.nextSources);
        setPhotos(res.nextPhotos);
        notifyStatus(`Renamed virtual folder to "${trimmed}".`);
        return;
      }

      const oldDiskPath = resolveSourceDiskPath(target, projectSources);
      const native = getLumiNative();
      if (native?.fs?.renameDirectory && oldDiskPath) {
        try {
          const result = await native.fs.renameDirectory(oldDiskPath, trimmed);
          if (!result.ok) {
            notifyStatus(result.error || `Could not rename "${target.name}" on disk.`);
            return;
          }
          const finalName = result.name || trimmed;
          const res = applyDiskFolderRenameUpdates(
            projectSources,
            photos,
            sourceId,
            finalName,
            result.newPath
          );
          setProjectSources(res.nextSources);
          setPhotos(res.nextPhotos);
          notifyStatus(`Renamed folder on disk to "${finalName}".`);
        } catch (err) {
          logError('app', 'Failed to rename disk folder', err);
          notifyStatus(`Could not rename "${target.name}" on disk.`);
        }
        return;
      }

      const res = applyDiskFolderRenameUpdates(projectSources, photos, sourceId, trimmed);
      setProjectSources(res.nextSources);
      setPhotos(res.nextPhotos);
      notifyStatus(`Renamed folder to "${trimmed}".`);
    },
    [projectSources, photos, notifyStatus]
  );

  const handleMoveFolder = useCallback(
    async (draggedId: string, targetParentId: string | null) => {
      const check = canMoveFolderIntoTarget(projectSources, draggedId, targetParentId);
      if (!check.allowed) {
        if (check.reason === 'incompatible') {
          notifyStatus('Cannot mix Disk Folders and Virtual Folders.');
        } else if (check.reason === 'cycle') {
          notifyStatus('Cannot move a folder into one of its own subfolders.');
        }
        return;
      }

      const dragged = projectSources.find((s) => s.id === draggedId);
      if (!dragged) return;

      if (dragged.kind === 'virtual') {
        const nextSources = moveVirtualFolderInTree(projectSources, draggedId, targetParentId);
        setProjectSources(nextSources);
        const destName = targetParentId
          ? projectSources.find((s) => s.id === targetParentId)?.name || 'folder'
          : 'root level';
        notifyStatus(`Moved "${dragged.name}" to ${destName}.`);
        return;
      }

      // Disk folder move
      const srcDiskPath = resolveSourceDiskPath(dragged, projectSources);
      const targetParent = targetParentId
        ? projectSources.find((s) => s.id === targetParentId)
        : undefined;
      const targetParentDiskPath = targetParent
        ? resolveSourceDiskPath(targetParent, projectSources)
        : '';

      const native = getLumiNative();
      if (native?.fs?.moveDirectory && srcDiskPath) {
        // Moving to root level in the tree detaches parentSourceId without guessing an OS root directory
        if (!targetParentId) {
          const res = applyDiskFolderMoveUpdates(projectSources, photos, draggedId, null, srcDiskPath);
          setProjectSources(res.nextSources);
          setPhotos(res.nextPhotos);
          notifyStatus(`Moved "${dragged.name}" to root level in project.`);
          return;
        }
        if (!targetParentDiskPath) {
          notifyStatus('Destination folder path is unavailable on disk.');
          return;
        }
        try {
          const result = await native.fs.moveDirectory(srcDiskPath, targetParentDiskPath);
          if (!result.ok || !result.newPath) {
            notifyStatus(result.error || `Could not move "${dragged.name}" on disk.`);
            return;
          }
          const res = applyDiskFolderMoveUpdates(
            projectSources,
            photos,
            draggedId,
            targetParentId,
            result.newPath
          );
          setProjectSources(res.nextSources);
          setPhotos(res.nextPhotos);
          notifyStatus(`Moved "${dragged.name}" into "${targetParent?.name || 'folder'}".`);
        } catch (err) {
          logError('app', 'Failed to move disk folder', err);
          notifyStatus(`Could not move "${dragged.name}" on disk.`);
        }
        return;
      }

      // Browser/preview fallback: update catalog hierarchy cleanly without disk I/O
      const res = applyDiskFolderMoveUpdates(
        projectSources,
        photos,
        draggedId,
        targetParentId,
        srcDiskPath
      );
      setProjectSources(res.nextSources);
      setPhotos(res.nextPhotos);
      notifyStatus(
        targetParentId
          ? `Moved "${dragged.name}" into "${targetParent?.name || 'folder'}".`
          : `Moved "${dragged.name}" to root level.`
      );
    },
    [projectSources, photos, notifyStatus]
  );

  const handleSelectPhotoFromTree = useCallback(
    (
      photoId: string,
      modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
    ) => {
      if (activeWorkspace !== 'catalog') {
        setActiveWorkspace('catalog');
      }
      if (viewMode === 'loupe' || viewMode === 'compare') {
        setFocusedPhotoId(photoId);
        setSelectedPhotoIds(new Set([photoId]));
        return;
      }
      const isToggle = modifiers.ctrlKey || modifiers.metaKey;
      const isShift = modifiers.shiftKey;
      if (isToggle) {
        setSelectedPhotoIds((prev) => {
          const next = new Set(prev);
          if (next.has(photoId) && next.size > 1) next.delete(photoId);
          else next.add(photoId);
          return next;
        });
        setFocusedPhotoId(photoId);
      } else if (isShift && focusedPhotoId) {
        const order = filteredPhotos.map((p) => p.id);
        const a = order.indexOf(focusedPhotoId);
        const b = order.indexOf(photoId);
        if (a >= 0 && b >= 0) {
          const [start, end] = a < b ? [a, b] : [b, a];
          setSelectedPhotoIds(new Set(order.slice(start, end + 1)));
          setFocusedPhotoId(photoId);
        } else {
          setSelectedPhotoIds(new Set([photoId]));
          setFocusedPhotoId(photoId);
        }
      } else {
        setSelectedPhotoIds(new Set([photoId]));
        setFocusedPhotoId(photoId);
      }
    },
    [activeWorkspace, viewMode, focusedPhotoId, filteredPhotos]
  );

  // Handle Windows Explorer "Open in LumiRAW" CLI folder launches (cold start + second-instance)
  const openFolderFromCliRef = useRef<(folderPath: string) => Promise<void>>(async () => {});
  openFolderFromCliRef.current = async (folderPath: string) => {
    const clean = (folderPath || '').trim();
    if (!clean) return;
    const native = getLumiNative();
    if (!native?.fs?.scanDirectory) return;
    try {
      const scanned = await native.fs.scanDirectory(clean, true);
      const grouped = groupScannedEntriesBySubfolder(
        clean,
        scanned || [],
        (ext) => isSupportedPhotoExtension(ext) || (ext || '').toUpperCase() === 'XMP'
      );
      const allEntries: RawFileEntry[] = (scanned || []).map((entry) => ({
        name: entry.name,
        size: entry.size,
        lastModified: entry.lastModified,
        diskPath: entry.path,
      }));
      setSidebarTopTab('folders');
      await ingestRawFileEntries(allEntries, grouped.rootFolderName, null, {
        mode: 'auto',
        sourceKind: 'folder',
        sourceDiskPath: clean,
      });
      notifyStatus(`Opened folder "${grouped.rootFolderName}" from Explorer.`);
    } catch (err) {
      logError('import', `Failed to open folder from CLI: ${clean}`, err);
      notifyStatus(`Could not open folder "${clean}".`);
    }
  };

  useEffect(() => {
    const native = getLumiNative();
    if (!native?.cli) return;
    let active = true;
    void native.cli
      .consumeInitialPaths()
      .then(async (paths) => {
        if (!active || !Array.isArray(paths) || paths.length === 0) return;
        for (const p of paths) {
          await openFolderFromCliRef.current(p);
        }
      })
      .catch(() => {});
    const unsub = native.cli.onOpenPath((folderPath) => {
      if (active && folderPath) {
        void openFolderFromCliRef.current(folderPath);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleRemoveProjectSource = useCallback(
    (sourceId: string) => {
      const target = projectSources.find((s) => s.id === sourceId);
      const res = removeProjectSource(projectSources, photos, sourceId);
      setProjectSources(res.nextSources);
      setPhotos(res.nextPhotos);
      setSelectedFolderIds((prev) => prev.filter((id) => !res.removedSourceIds.includes(id)));
      if (target?.kind === 'virtual') {
        notifyStatus(`Deleted virtual folder "${target.name}" (no files were deleted from disk).`);
      } else {
        notifyStatus(`Removed folder from project (${res.removedCount} photo${res.removedCount === 1 ? '' : 's'} cleared from catalog).`);
      }
    },
    [projectSources, photos, notifyStatus]
  );

  const handleResyncProjectSource = useCallback(
    async (sourceId: string) => {
      const src = projectSources.find((s) => s.id === sourceId);
      if (!src) return;

      const resolvedDiskPath = resolveSourceDiskPath(src, projectSources);
      const native = getLumiNative();
      if (native?.fs?.scanDirectory && resolvedDiskPath) {
        try {
          const scanned = await native.fs.scanDirectory(resolvedDiskPath, false);
          const entries: RawFileEntry[] = (scanned || []).map((entry) => ({
            name: entry.name,
            size: entry.size,
            lastModified: entry.lastModified,
            diskPath: entry.path,
          }));
          await ingestRawFileEntries(entries, src.name, null, {
            mode: 'resync',
            sourceKind: 'folder',
            resyncSourceId: sourceId,
            sourceDiskPath: resolvedDiskPath,
          });
          return;
        } catch {
          notifyStatus(`Could not reach "${src.name}" on disk. Use Relocate to pick a new path.`);
          return;
        }
      }

      if (src.dirHandle && typeof src.dirHandle.values === 'function') {
        try {
          const perm =
            typeof src.dirHandle.queryPermission === 'function'
              ? await src.dirHandle.queryPermission({ mode: 'read' })
              : 'granted';
          if (perm !== 'granted' && typeof src.dirHandle.requestPermission === 'function') {
            const req = await src.dirHandle.requestPermission({ mode: 'read' });
            if (req !== 'granted') throw new Error('Permission denied');
          }
          const entries: RawFileEntry[] = [];
          for await (const entry of src.dirHandle.values()) {
            if (entry.kind === 'file') {
              const ext = entry.name.split('.').pop()?.toUpperCase();
              if (isSupportedPhotoExtension(ext)) {
                const file: File = await entry.getFile();
                entries.push({
                  name: entry.name,
                  size: file.size,
                  lastModified: file.lastModified,
                  file,
                  handle: entry,
                });
              }
            }
          }
          await ingestRawFileEntries(entries, src.name, src.dirHandle, {
            mode: 'resync',
            sourceKind: 'folder',
            resyncSourceId: sourceId,
          });
          return;
        } catch {
          // Fall back to re-picking folder for resync
        }
      }

      pendingImportIntentRef.current = { mode: 'resync', resyncSourceId: sourceId };
      handlePickNativeDirectory(resolvedDiskPath || undefined);
    },
    [projectSources, ingestRawFileEntries, handlePickNativeDirectory, notifyStatus]
  );

  const handleResyncAllSources = useCallback(async () => {
    const native = getLumiNative();
    const topLevelRoots = getTopLevelResyncRoots(projectSources);
    const folderSources = projectSources.filter((s) => s.kind === 'folder');

    if (folderSources.length === 0) {
      notifyStatus('No folder sources to resync.');
      return;
    }

    // First clean up any pre-existing canonical duplicates in the active catalog (keeping richest metadata)
    const initialClean = deduplicatePhotos(photosRef.current);
    if (initialClean.removedCount > 0) {
      photosRef.current = initialClean.photos;
      setPhotos(initialClean.photos);
      logInfo('import', `Cleaned ${initialClean.removedCount} duplicate photo(s) before Resync`);
    }

    // Electron fast-path: SINGLE recursive pass per top-level root source only (never re-scan nested child sources!)
    if (native?.fs?.scanDirectory && topLevelRoots.some((s) => Boolean(resolveSourceDiskPath(s, projectSources)))) {
      const rejectedKeySet = new Set(
        rejectedSubfolders.map((k) => normalizeRelativeSubfolderKey(k)).filter(Boolean)
      );

      for (const rootSrc of topLevelRoots) {
        const rootDisk = resolveSourceDiskPath(rootSrc, projectSources);
        if (!rootDisk) {
          await handleResyncProjectSource(rootSrc.id);
          continue;
        }
        try {
          const allEntries = await native.fs.scanDirectory(rootDisk, true);
          const knownEntries: RawFileEntry[] = [];
          const grouped = new Map<
            string,
            Array<{ name: string; size: number; lastModified: number; diskPath: string }>
          >();

          // Collect relative subfolder keys already known in this project (sources OR existing photos)
          const knownSubKeys = new Set<string>();
          const normRootDisk = normalizeCanonicalDiskPath(rootDisk).replace(/\/+$/, '');
          for (const src of projectSources) {
            if (src.relativePath) {
              knownSubKeys.add(normalizeRelativeSubfolderKey(src.relativePath));
            }
            const srcDisk = resolveSourceDiskPath(src, projectSources);
            if (srcDisk) {
              const ns = normalizeCanonicalDiskPath(srcDisk).replace(/\/+$/, '');
              if (normRootDisk && ns.startsWith(`${normRootDisk}/`)) {
                knownSubKeys.add(normalizeRelativeSubfolderKey(ns.slice(normRootDisk.length + 1)));
              }
            }
          }
          for (const p of photosRef.current) {
            const rel = (p.relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
            const idx = rel.lastIndexOf('/');
            if (idx > 0) {
              knownSubKeys.add(normalizeRelativeSubfolderKey(rel.slice(0, idx)));
            }
          }

          for (const entry of allEntries || []) {
            const relNorm = (entry.relativePath || '').replace(/\\/g, '/');
            const slashIdx = relNorm.lastIndexOf('/');
            if (slashIdx > 0) {
              const folderRel = relNorm.slice(0, slashIdx);
              const list = grouped.get(folderRel) || [];
              list.push({
                name: entry.name,
                size: entry.size,
                lastModified: entry.lastModified,
                diskPath: entry.path,
              });
              grouped.set(folderRel, list);

              const folderKey = normalizeRelativeSubfolderKey(folderRel);
              if (knownSubKeys.has(folderKey)) {
                knownEntries.push({
                  name: entry.name,
                  size: entry.size,
                  lastModified: entry.lastModified,
                  diskPath: entry.path,
                });
              }
            } else {
              knownEntries.push({
                name: entry.name,
                size: entry.size,
                lastModified: entry.lastModified,
                diskPath: entry.path,
              });
            }
          }

          // Reconcile existing/modified/missing/relocated photos in ONE incremental pass
          // (never duplicates, never silently ingests rejected or unconfirmed new subfolders)
          await ingestRawFileEntries(knownEntries, rootSrc.name, null, {
            mode: 'resync',
            sourceKind: 'folder',
            resyncSourceId: rootSrc.id,
            sourceDiskPath: rootDisk,
          });

          // Detect brand-new vs previously rejected subfolders with media
          const discoveredSubs: DiscoveredSubfolder[] = [];
          let hasBrandNewSubfolder = false;
          for (const [folderRel, nativeEntries] of grouped.entries()) {
            const key = normalizeRelativeSubfolderKey(folderRel);
            if (!key || knownSubKeys.has(key)) continue;
            const mediaCount = nativeEntries.filter((e) =>
              isSupportedPhotoExtension(e.name)
            ).length;
            if (mediaCount === 0) continue;

            const isRejected =
              rejectedKeySet.has(key) ||
              Array.from(rejectedKeySet).some((rk) => key.startsWith(`${rk}/`));
            if (!isRejected) hasBrandNewSubfolder = true;

            const parts = folderRel.split('/').filter(Boolean);
            discoveredSubs.push({
              relativePath: folderRel,
              name: parts[parts.length - 1] || folderRel,
              depth: Math.max(1, parts.length),
              photoCount: mediaCount,
              diskPath: `${rootDisk.replace(/[\\/]+$/, '')}/${folderRel}`,
              nativeEntries,
              isPreviouslyRejected: isRejected,
            });
          }

          if (hasBrandNewSubfolder && discoveredSubs.length > 0) {
            discoveredSubs.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
            setSubfolderPrompt({
              rootFolderName: rootSrc.name,
              rootEntries: [],
              rootDirHandle: rootSrc.dirHandle || null,
              rootDiskPath: rootDisk,
              subfolders: discoveredSubs,
              intent: { mode: 'resync', resyncSourceId: rootSrc.id },
            });
            return;
          }
        } catch {
          notifyStatus(`Could not reach "${rootSrc.name}" on disk.`);
        }
      }

      return;
    }

    // Browser DirectoryHandle fallback: resync top-level root sources cleanly
    for (const src of topLevelRoots) {
      await handleResyncProjectSource(src.id);
    }
  }, [projectSources, rejectedSubfolders, handleResyncProjectSource, ingestRawFileEntries, notifyStatus]);

  const handleRelocateProjectSource = useCallback(
    async (sourceId: string) => {
      const src = projectSources.find((s) => s.id === sourceId);
      if (!src) return;
      const native = getLumiNative();
      if (native?.fs?.pickDirectory) {
        const picked = await native.fs.pickDirectory(src.diskPath || undefined);
        if (!picked) return;
        const folderLabel = picked.split(/[\\/]/).filter(Boolean).pop() || src.name;
        setProjectSources((prev) =>
          prev.map((s) =>
            s.id === sourceId ? { ...s, diskPath: picked, name: folderLabel } : s
          )
        );
        setOfflineSourceIds((prev) => {
          const next = new Set(prev);
          next.delete(sourceId);
          return next;
        });
        notifyStatus(`Relocated "${folderLabel}". Resyncing files…`);
        if (native.fs.scanDirectory) {
          try {
            const scanned = await native.fs.scanDirectory(picked, false);
            const entries: RawFileEntry[] = (scanned || []).map((entry) => ({
              name: entry.name,
              size: entry.size,
              lastModified: entry.lastModified,
              diskPath: entry.path,
            }));
            await ingestRawFileEntries(entries, folderLabel, null, {
              mode: 'resync',
              sourceKind: 'folder',
              resyncSourceId: sourceId,
              sourceDiskPath: picked,
            });
          } catch {
            // Leave relocated path attached
          }
        }
        return;
      }
      pendingImportIntentRef.current = { mode: 'resync', resyncSourceId: sourceId };
      handlePickNativeDirectory();
    },
    [projectSources, ingestRawFileEntries, handlePickNativeDirectory, notifyStatus]
  );

  const handleRevealPhotoInExplorer = useCallback(
    async (photo: PhotoAsset) => {
      const diskPath = resolvePhotoDiskPath(photo, 'any', projectSources);
      const native = getLumiNative();
      if (!native) {
        notifyStatus('Open in Explorer is available in the LumiRaw desktop app.');
        return;
      }
      if (!diskPath) {
        logDiskPathFailure('Open in Explorer', photo, projectSources, diskPath, 'empty or missing disk path');
        notifyStatus('No on-disk file path is attached to this photo. Try Resync on its folder.');
        return;
      }
      const reveal = native.revealInExplorer || native.fs?.revealInExplorer;
      const ok = reveal
        ? await reveal(diskPath)
        : await native.openFolderInExplorer(diskPath);
      if (!ok) {
        logDiskPathFailure('Open in Explorer', photo, projectSources, diskPath, 'file not found on disk');
        notifyStatus('Could not locate this file in Windows Explorer.');
      }
    },
    [projectSources, notifyStatus]
  );

  const handleOpenFolderSourceInExplorer = useCallback(
    async (source: ProjectSource) => {
      const native = getLumiNative();
      if (!native) {
        notifyStatus('Open in Explorer is available in the LumiRaw desktop app.');
        return;
      }
      const targetPath = resolveSourceDiskPath(source, projectSources);
      if (!targetPath) {
        notifyStatus(`No on-disk path stored for "${source.name}".`);
        return;
      }
      const ok = await native.openFolderInExplorer(targetPath);
      if (!ok) {
        notifyStatus(`Could not open "${source.name}" in Windows Explorer.`);
      }
    },
    [projectSources, notifyStatus]
  );

  // Reset workspace (clears IndexedDB auto-save and returns to a clean empty catalog)
  const handleResetDemoCatalog = useCallback(async () => {
    await clearSavedStudioSessionFromIndexedDB();
    setFolderName('Catalog_1');
    setDirHandle(null);
    setProjectSources([]);
    setPhotos([]);
    setContactSheetCrops({});
    setFocusedPhotoId(null);
    setSelectedPhotoIds(new Set());
    notifyStatus('Cleared saved session and reset to an empty workspace.');
  }, [notifyStatus]);

  // Track user view/visit count on a category for Quick Views smart ranking
  const trackCategoryView = useCallback((catId: string) => {
    const now = Date.now();
    setCategories((prev) =>
      prev.map((c) =>
        c.id === catId
          ? { ...c, viewCount: (c.viewCount || 0) + 1, lastViewedAt: now }
          : c
      )
    );
  }, []);

  const handleSelectQuickViewTag = useCallback(
    (catId: string) => {
      const sel = selectedCategoryIdsRef.current;
      const isAlreadySole = sel.length === 1 && sel[0] === catId;
      if (isAlreadySole) {
        setSelectedCategoryIds([]);
      } else {
        setFilterMode((fm) => (fm === 'untagged' || fm === 'rejected' ? 'all' : fm));
        setSelectedCategoryIds([catId]);
        setExcludedCategoryIds((prev) => prev.filter((id) => id !== catId));
        trackCategoryView(catId);
      }
    },
    [trackCategoryView]
  );

  // Stable Sidebar, Resize, Modal & Loupe Callbacks (so React.memo bails out cleanly!)
  const handleToggleSidebarCollapse = useCallback(() => setSidebarCollapsed((c) => !c), []);
  const handleResizeQuickViews = useCallback(
    (dy: number) =>
      setPanelSizes((s) => ({
        ...s,
        quickViewsHeight: Math.max(110, Math.min(460, s.quickViewsHeight + dy)),
      })),
    []
  );
  const handleResetQuickViewsHeight = useCallback(
    () =>
      setPanelSizes((s) => ({
        ...s,
        quickViewsHeight: DEFAULT_PANEL_LAYOUT_SIZES.quickViewsHeight,
      })),
    []
  );
  const handleResizeSidebar = useCallback(
    (dx: number, clientX?: number) => {
      if (typeof clientX === 'number' && clientX < 120) {
        setSidebarCollapsed(true);
        setPanelSizes((s) => ({
          ...s,
          sidebarWidth: Math.max(210, DEFAULT_PANEL_LAYOUT_SIZES.sidebarWidth),
        }));
        notifyStatus('Sidebar collapsed — press [ or Ctrl+B to reopen.');
        return;
      }
      setPanelSizes((s) => ({
        ...s,
        sidebarWidth: Math.max(160, Math.min(520, s.sidebarWidth + dx)),
      }));
    },
    [notifyStatus]
  );
  const handleResetSidebar = useCallback(
    () =>
      setPanelSizes((s) => ({
        ...s,
        sidebarWidth: DEFAULT_PANEL_LAYOUT_SIZES.sidebarWidth,
      })),
    []
  );
  const handleResizeSplit = useCallback(
    (dx: number, clientX?: number) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      const totalW = rect?.width || 1000;
      if (rect && typeof clientX === 'number') {
        const pointerPct = ((clientX - rect.left) / Math.max(300, totalW)) * 100;
        if (pointerPct < 13) {
          setViewMode('loupe');
          setPanelSizes((s) => ({
            ...s,
            splitLeftPercent: DEFAULT_PANEL_LAYOUT_SIZES.splitLeftPercent,
          }));
          notifyStatus('Photo grid collapsed — press ] or Ctrl+\\ to reopen Split View.');
          return;
        }
        if (pointerPct > 88) {
          setViewMode('grid');
          setPanelSizes((s) => ({
            ...s,
            splitLeftPercent: DEFAULT_PANEL_LAYOUT_SIZES.splitLeftPercent,
          }));
          notifyStatus('Loupe collapsed — press S or ] to reopen Split View.');
          return;
        }
      }
      const deltaPct = (dx / Math.max(300, totalW)) * 100;
      setPanelSizes((s) => ({
        ...s,
        splitLeftPercent: Math.max(18, Math.min(82, s.splitLeftPercent + deltaPct)),
      }));
    },
    [notifyStatus]
  );
  const handleResetSplit = useCallback(
    () =>
      setPanelSizes((s) => ({
        ...s,
        splitLeftPercent: DEFAULT_PANEL_LAYOUT_SIZES.splitLeftPercent,
      })),
    []
  );
  const handleResizeFilmstrip = useCallback(
    (delta: number) =>
      setPanelSizes((s) => ({
        ...s,
        filmstripHeight: Math.max(52, Math.min(200, s.filmstripHeight + delta)),
      })),
    []
  );
  const handleResetFilmstripHeight = useCallback(
    () =>
      setPanelSizes((s) => ({
        ...s,
        filmstripHeight: DEFAULT_PANEL_LAYOUT_SIZES.filmstripHeight,
      })),
    []
  );
  const handleToggleSelectCategoryFilter = useCallback(
    (catId: string) => {
      const turningOn = !selectedCategoryIdsRef.current.includes(catId);
      setSelectedCategoryIds((prev) =>
        prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
      );
      setExcludedCategoryIds((prev) => prev.filter((id) => id !== catId));
      if (turningOn) {
        trackCategoryView(catId);
      }
    },
    [trackCategoryView]
  );
  const handleToggleExcludeCategoryFilter = useCallback((catId: string) => {
    setExcludedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
    setSelectedCategoryIds((prev) => prev.filter((id) => id !== catId));
  }, []);
  const handleClearCategoryFilter = useCallback(() => {
    setSelectedCategoryIds([]);
    setExcludedCategoryIds([]);
  }, []);
  const handleClearAllFilters = useCallback(() => {
    setFilterMode('all');
    setSelectedFolderIds([]);
    setSelectedCategoryIds([]);
    setExcludedCategoryIds([]);
    setRatingFilter(null);
    setExifFacetFilter(null);
    setFileTypeFilter({ kind: 'all' });
    setFormatFilter('ALL');
    setSearchQuery('');
  }, []);

  const handleSelectFoldersWithClearUnseen = useCallback((sourceIds: string[]) => {
    setSelectedFolderIds(sourceIds);
    if (sourceIds.length > 0) {
      setUnseenSourceIds((prev) => {
        if (sourceIds.every((id) => !prev.has(id))) return prev;
        const next = new Set(prev);
        for (const id of sourceIds) next.delete(id);
        return next;
      });
    }
  }, []);

  const handleSelectFolderWithClearUnseen = useCallback(
    (sourceId: string | null) => {
      handleSelectFoldersWithClearUnseen(sourceId ? [sourceId] : []);
    },
    [handleSelectFoldersWithClearUnseen]
  );

  const handleCreateTagFromFolder = useCallback(
    (source: ProjectSource) => {
      const name = (source.name || '').trim();
      if (!name) return;
      const exists = categoriesRef.current.some(
        (c) => c.name.trim().toLowerCase() === name.toLowerCase()
      );
      if (exists) {
        notifyStatus(`Tag "${name}" already exists.`);
        return;
      }
      const palette = ['#A3E635', '#38BDF8', '#F59E0B', '#F472B6', '#34D399', '#A78BFA'];
      const color = palette[categoriesRef.current.length % palette.length];
      const now = Date.now();
      const newCat: Category = {
        id: `cat_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        color,
        createdAt: now,
      };
      setCategories((prev) => [...prev, newCat]);
      notifyStatus(`Created tag "${name}" from folder.`);
    },
    [notifyStatus]
  );

  const handleCreateTagsFromFolders = useCallback(() => {
    const missing = computeMissingFolderTagNames(projectSources, categoriesRef.current);
    if (missing.length === 0) {
      notifyStatus('All detected folder names already have matching tags.');
      return;
    }
    const palette = ['#A3E635', '#38BDF8', '#F59E0B', '#F472B6', '#34D399', '#A78BFA'];
    const startIdx = categoriesRef.current.length;
    const now = Date.now();
    const newCats: Category[] = missing.map((name, i) => ({
      id: `cat_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      color: palette[(startIdx + i) % palette.length],
      createdAt: now + i,
    }));
    setCategories((prev) => [...prev, ...newCats]);
    notifyStatus(`Created ${newCats.length} tag${newCats.length === 1 ? '' : 's'} from folders.`);
  }, [projectSources, notifyStatus]);

  const handleTransferPhotosToFolder = useCallback(
    async (photoIds: string[], targetSourceId: string, mode: 'move' | 'copy') => {
      const targetSource = projectSources.find(
        (s) => s.id === targetSourceId && (s.kind === 'folder' || s.kind === 'virtual')
      );
      if (!targetSource) return;

      // Virtual folders are pure metadata groupings: zero disk I/O, keep real filePath/sourceId intact.
      if (targetSource.kind === 'virtual') {
        const res = assignPhotosToVirtualFolder(photos, photoIds, targetSource.id);
        if (res.addedCount > 0) {
          setPhotos(res.nextPhotos);
          notifyStatus(
            `Added ${res.addedCount} photo${res.addedCount === 1 ? '' : 's'} to virtual folder "${targetSource.name}".`
          );
        } else {
          notifyStatus(`Selected photo${photoIds.length === 1 ? ' is' : 's are'} already in "${targetSource.name}".`);
        }
        return;
      }

      const targetPhotos = photos.filter((p) => photoIds.includes(p.id));
      if (targetPhotos.length === 0) return;

      const native = getLumiNative();
      if (native?.fs && targetSource.diskPath) {
        let succeeded = 0;
        let failed = 0;
        const updatedMap = new Map<string, PhotoAsset>();
        for (const p of targetPhotos) {
          const newPaths: { filePath?: string; nefPath?: string; jpgPath?: string } = {};
          const transfers: Array<{ key: 'filePath' | 'nefPath' | 'jpgPath'; src: string; name: string }> = [];
          if (p.nefPath) {
            transfers.push({ key: 'nefPath', src: p.nefPath, name: p.nefFilename || p.displayFilename });
          }
          if (p.jpgPath) {
            transfers.push({ key: 'jpgPath', src: p.jpgPath, name: p.jpgFilename || p.displayFilename });
          }
          if (transfers.length === 0 && p.filePath) {
            transfers.push({ key: 'filePath', src: p.filePath, name: p.displayFilename });
          }
          if (transfers.length === 0) {
            failed++;
            continue;
          }
          try {
            for (const tr of transfers) {
              const dest = joinTargetFilePath(targetSource.diskPath, tr.name);
              if (dest.toLowerCase() === tr.src.toLowerCase()) continue;
              if (mode === 'move') {
                await native.fs.moveFile(tr.src, dest);
              } else {
                await native.fs.copyFile(tr.src, dest);
              }
              newPaths[tr.key] = dest;
            }
            if (newPaths.nefPath) newPaths.filePath = newPaths.nefPath;
            else if (newPaths.jpgPath) newPaths.filePath = newPaths.jpgPath;
            if (mode === 'move') {
              updatedMap.set(p.id, updatePhotoPathsAfterTransfer(p, targetSource, newPaths));
            }
            succeeded++;
          } catch {
            failed++;
          }
        }
        if (updatedMap.size > 0) {
          setPhotos((prev) => prev.map((p) => updatedMap.get(p.id) || p));
        }
        notifyStatus(
          `${mode === 'move' ? 'Moved' : 'Copied'} ${succeeded} photo${succeeded === 1 ? '' : 's'} to "${targetSource.name}"${failed > 0 ? ` (${failed} failed)` : ''}.`
        );
      } else {
        // Web preview fallback: update virtual folder association for Move, notify for Copy
        if (mode === 'move') {
          setPhotos((prev) =>
            prev.map((p) =>
              photoIds.includes(p.id)
                ? { ...p, sourceId: targetSource.id, sourceLabel: targetSource.name }
                : p
            )
          );
          notifyStatus(
            `Moved ${targetPhotos.length} photo${targetPhotos.length === 1 ? '' : 's'} to "${targetSource.name}" (catalog updated; disk move requires desktop app).`
          );
        } else {
          notifyStatus(
            `Disk copy to "${targetSource.name}" requires the compiled desktop app.`
          );
        }
      }
    },
    [projectSources, photos, notifyStatus]
  );

  const handleAcceptAllNewSubfolders = useCallback(async () => {
    if (pendingNewSubfolders.length === 0) return;
    const batch = pendingNewSubfolders;
    setPendingNewSubfolders([]);
    const now = Date.now();
    const addedSources: ProjectSource[] = [];
    const incomingPhotos: PhotoAsset[] = [];
    const newIds: string[] = [];

    for (let i = 0; i < batch.length; i++) {
      const sub = batch[i];
      const subId = `src_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`;
      const assets = pairFilesIntoAssets(sub.nativeEntries || []).map((a) => ({
        ...a,
        id: `${subId}::${a.id}`,
        sourceId: subId,
        sourceLabel: sub.name,
      }));
      addedSources.push(
        createProjectSource({
          id: subId,
          name: sub.name,
          kind: 'folder',
          dirHandle: null,
          photoCount: assets.length,
          parentSourceId: sub.parentSource.id,
          relativePath: sub.relativePath,
          diskPath: sub.diskPath,
        })
      );
      newIds.push(subId);
      incomingPhotos.push(...assets);
    }

    const combinedPhotos = deduplicatePhotos([...photosRef.current, ...incomingPhotos]).photos;
    const normalized = normalizeSourceHierarchyFromPaths(
      [...projectSources, ...addedSources],
      combinedPhotos
    );
    suppressAutoHealRef.current = true;
    setProjectSources(normalized.sources);
    setUnseenSourceIds((prev) => {
      const next = new Set(prev);
      for (const id of newIds) next.add(id);
      return next;
    });
    if (incomingPhotos.length > 0) {
      photosRef.current = normalized.photos;
      setPhotos(normalized.photos);
      runPreviewExtractionPool(incomingPhotos, null);
    }
    window.setTimeout(() => {
      suppressAutoHealRef.current = false;
    }, 400);
    notifyStatus(`Added ${addedSources.length} new subfolder${addedSources.length === 1 ? '' : 's'}.`);
  }, [pendingNewSubfolders, projectSources, notifyStatus, runPreviewExtractionPool]);

  const handleChooseNewSubfolders = useCallback(() => {
    if (pendingNewSubfolders.length === 0) return;
    const firstParent = pendingNewSubfolders[0].parentSource;
    const subs: DiscoveredSubfolder[] = pendingNewSubfolders.map((s) => ({
      relativePath: s.relativePath,
      name: s.name,
      depth: s.relativePath.split('/').length,
      photoCount: (s.nativeEntries || []).length,
      diskPath: s.diskPath,
      nativeEntries: s.nativeEntries,
    }));
    setPendingNewSubfolders([]);
    setSubfolderPrompt({
      rootFolderName: firstParent.name,
      rootEntries: [],
      rootDirHandle: firstParent.dirHandle || null,
      rootDiskPath: firstParent.diskPath,
      subfolders: subs,
      intent: { mode: 'append' },
    });
  }, [pendingNewSubfolders]);

  const handleIgnoreNewSubfolders = useCallback(() => {
    if (pendingNewSubfolders.length === 0) return;
    const keys = pendingNewSubfolders.map((s) => normalizeRelativeSubfolderKey(s.relativePath)).filter(Boolean);
    setRejectedSubfolders((prev) => Array.from(new Set([...prev, ...keys])));
    setPendingNewSubfolders([]);
    notifyStatus(`Ignored ${keys.length} subfolder${keys.length === 1 ? '' : 's'}.`);
  }, [pendingNewSubfolders, notifyStatus]);

  const handleOrganizerCompleted = useCallback(
    async (info: {
      createdFolderNames: string[];
      writtenCount: number;
      removedOriginalsCount: number;
      targetFolderLabel: string;
    }) => {
      if (info.createdFolderNames.length === 0) return;
      const rootFolder = projectSources.find((s) => s.kind === 'folder' && !s.parentSourceId);
      const now = Date.now();
      const addedSources: ProjectSource[] = [];
      const newIds: string[] = [];
      const existingNames = new Set(
        projectSources.map((s) => s.name.trim().toLowerCase())
      );
      info.createdFolderNames.forEach((folderNameCreated, i) => {
        if (existingNames.has(folderNameCreated.trim().toLowerCase())) return;
        const sid = `src_org_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`;
        addedSources.push(
          createProjectSource({
            id: sid,
            name: folderNameCreated,
            kind: 'folder',
            dirHandle: null,
            photoCount: 0,
            parentSourceId: rootFolder?.id,
            relativePath: folderNameCreated,
            diskPath: rootFolder?.diskPath
              ? joinTargetFilePath(rootFolder.diskPath, folderNameCreated)
              : undefined,
          })
        );
        newIds.push(sid);
      });
      if (addedSources.length > 0) {
        setProjectSources((prev) => [...prev, ...addedSources]);
        setUnseenSourceIds((prev) => {
          const next = new Set(prev);
          for (const id of newIds) next.add(id);
          return next;
        });
      }
      // Also trigger silent resync in Electron to catch newly organized photos inside project roots
      if (rootFolder?.diskPath) {
        await handleResyncAllSources();
      }
    },
    [projectSources, handleResyncAllSources]
  );
  const handleCycleBank = useCallback(() => {
    const totalBanks = Math.max(1, Math.ceil(categoriesRef.current.length / 10));
    setActiveBank((b) => (b + 1) % totalBanks);
  }, []);
  const handleOpenContactSheet = useCallback(() => {
    setContactSheetScopedPhotoIds(null);
    setActiveWorkspace('contact-sheet');
  }, []);
  const handleCloseContactSheet = useCallback(() => {
    setActiveWorkspace('catalog');
    setContactSheetScopedPhotoIds(null);
  }, []);
  const handleOpenSelectionInContactSheet = useCallback(
    (explicitIds?: string[]) => {
      const ids =
        explicitIds && explicitIds.length > 0
          ? explicitIds
          : targetPhotosForTaggingRef.current.map((p) => p.id);
      if (ids.length === 0) {
        setContactSheetScopedPhotoIds(null);
        setActiveWorkspace('contact-sheet');
        return;
      }
      setContactSheetScopedPhotoIds(Array.from(new Set(ids)));
      setActiveWorkspace('contact-sheet');
    },
    []
  );
  const handleMovePathsUpdated = useCallback((updates: MovedPhotoPathUpdate[]) => {
    if (updates.length === 0) return;
    setPhotos((prev) => applyMovedPhotoPathUpdates(prev, updates));
  }, []);
  const handleExportOrganizeCompleted = useCallback(
    async (info: ExportOrganizeCompletionInfo) => {
      // Fast-path: directly index exported folders & files into catalog state so opening the folder is instant (no manual Resync needed)
      if (info.insideProjectSource && info.exportedRecords && info.exportedRecords.length > 0) {
        const rootSrc = info.insideProjectSource;
        const rootDisk = resolveSourceDiskPath(rootSrc, projectSources);
        const now = Date.now();
        const existingSources = projectSources;
        const nextSourcesToAdd: ProjectSource[] = [];
        const newSourceIds: string[] = [];
        const sourceByDiskKey = new Map<string, ProjectSource>();
        for (const s of existingSources) {
          const dp = resolveSourceDiskPath(s, existingSources);
          if (dp) sourceByDiskKey.set(normalizeCanonicalDiskPath(dp), s);
        }

        const ensureFolderForAbsDir = (absDir: string): ProjectSource => {
          const key = normalizeCanonicalDiskPath(absDir);
          const found = sourceByDiskKey.get(key);
          if (found) return found;

          const relFromRoot = rootDisk
            ? absDir
                .replace(/\\/g, '/')
                .replace(new RegExp(`^${rootDisk.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?`, 'i'), '')
            : '';
          const parts = relFromRoot.split('/').filter(Boolean);
          let parent = rootSrc;
          let accPath = rootDisk || '';
          for (let i = 0; i < parts.length; i++) {
            const seg = parts[i];
            accPath = accPath ? joinTargetFilePath(accPath, seg) : seg;
            const segKey = normalizeCanonicalDiskPath(accPath);
            const existingSeg = sourceByDiskKey.get(segKey);
            if (existingSeg) {
              parent = existingSeg;
              continue;
            }
            const sid = `src_exp_${now}_${nextSourcesToAdd.length}_${Math.random().toString(36).slice(2, 6)}`;
            const created: ProjectSource = {
              ...createProjectSource({
                id: sid,
                name: seg,
                kind: 'folder',
                dirHandle: null,
                photoCount: 0,
                parentSourceId: parent.id,
                relativePath: parts.slice(0, i + 1).join('/'),
                diskPath: accPath,
              }),
              rootPath: accPath,
            };
            sourceByDiskKey.set(segKey, created);
            nextSourcesToAdd.push(created);
            newSourceIds.push(sid);
            parent = created;
          }
          return parent;
        };

        const indexedAssets: PhotoAsset[] = [];
        for (let i = 0; i < info.exportedRecords.length; i++) {
          const rec = info.exportedRecords[i];
          if (rec.kind === 'move_original') continue; // moved records updated via handleMovePathsUpdated
          const normalizedFile = rec.absPath.replace(/\\/g, '/');
          const lastSlash = normalizedFile.lastIndexOf('/');
          const parentDir = lastSlash > 0 ? rec.absPath.slice(0, lastSlash) : rootDisk || '';
          const targetSource = parentDir ? ensureFolderForAbsDir(parentDir) : rootSrc;
          const relToTarget = rec.outputFilename;
          const isJpg = rec.format === 'JPG';
          const mediaUrl = isJpg ? buildLumiMediaUrl(rec.absPath) : '';
          const dotIdx = rec.outputFilename.lastIndexOf('.');
          const stem = dotIdx > 0 ? rec.outputFilename.slice(0, dotIdx) : rec.outputFilename;
          const ext = dotIdx > 0 ? rec.outputFilename.slice(dotIdx + 1).toUpperCase() : isJpg ? 'JPG' : 'RAW';

          indexedAssets.push({
            ...rec.sourcePhoto,
            id: `exp_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`,
            basename: stem,
            displayFilename: rec.outputFilename,
            format: isJpg ? 'JPG' : 'RAW',
            rawExtension: isJpg ? undefined : ext,
            nefFilename: isJpg ? undefined : rec.outputFilename,
            jpgFilename: isJpg ? rec.outputFilename : undefined,
            nefFile: undefined,
            jpgFile: undefined,
            filePath: rec.absPath,
            nefPath: isJpg ? undefined : rec.absPath,
            jpgPath: isJpg ? rec.absPath : undefined,
            relativePath: relToTarget,
            sourceId: targetSource.id,
            sourceLabel: targetSource.name,
            fileSize: rec.size,
            lastModified: rec.lastModified,
            thumbnailUrl: '',
            fullResUrl: mediaUrl || '',
            thumbBlob: undefined,
            fullBlob: undefined,
          });
        }

        if (nextSourcesToAdd.length > 0) {
          setProjectSources((prev) => [...prev, ...nextSourcesToAdd]);
          setUnseenSourceIds((prev) => {
            const next = new Set(prev);
            for (const id of newSourceIds) next.add(id);
            return next;
          });
        }

        if (indexedAssets.length > 0) {
          setPhotos((prev) => {
            const existingKeys = new Set<string>();
            for (const p of prev) {
              const k = normalizeCanonicalDiskPath(p.filePath || p.nefPath || p.jpgPath);
              if (k) existingKeys.add(k);
            }
            const fresh = indexedAssets.filter((a) => {
              const k = normalizeCanonicalDiskPath(a.filePath || a.nefPath || a.jpgPath);
              return !k || !existingKeys.has(k);
            });
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
          autoHealMissingThumbnails(
            indexedAssets.filter((a) => !a.thumbnailUrl),
            true
          );
        }
        return;
      }

      if (info.createdFolderNames.length === 0) return;
      if (info.insideProjectSource || !getLumiNative()) {
        await handleOrganizerCompleted({
          createdFolderNames: info.createdFolderNames,
          writtenCount: info.writtenCount,
          removedOriginalsCount: info.movedCount,
          targetFolderLabel: info.destinationDir,
        });
      }
    },
    [projectSources, autoHealMissingThumbnails, handleOrganizerCompleted]
  );
  const handleOpenOrganizer = useCallback(() => {
    setOrganizerScopedPhotoIds(null);
    setExportInitialFormat('originals');
    setExportInitialScope('all');
    setExportInitialFolderId(undefined);
    setActiveWorkspace('export-organize');
  }, []);
  const handleCloseOrganizer = useCallback(() => {
    setActiveWorkspace('catalog');
    setOrganizerScopedPhotoIds(null);
    setExportInitialFolderId(undefined);
    setExportInitialScope(undefined);
  }, []);
  const handleExportVirtualFolder = useCallback((source: ProjectSource) => {
    setOrganizerScopedPhotoIds(null);
    setExportInitialFormat(undefined);
    setExportInitialScope('folder');
    setExportInitialFolderId(source.id);
    setActiveWorkspace('export-organize');
  }, []);
  const handleOpenSelectionInOrganizer = useCallback((explicitIds?: string[]) => {
    const ids =
      explicitIds && explicitIds.length > 0
        ? explicitIds
        : targetPhotosForTaggingRef.current.map((p) => p.id);
    setOrganizerScopedPhotoIds(ids.length > 0 ? Array.from(new Set(ids)) : null);
    setExportInitialFormat('originals');
    setExportInitialScope(ids.length > 0 ? 'selected' : 'all');
    setExportInitialFolderId(undefined);
    setActiveWorkspace('export-organize');
  }, []);
  const handleOpenRawConverter = useCallback(() => {
    setOrganizerScopedPhotoIds(null);
    setExportInitialFormat('jpeg');
    setExportInitialScope('all');
    setExportInitialFolderId(undefined);
    setActiveWorkspace('export-organize');
  }, []);
  const handleCloseRawConverter = useCallback(() => {
    setActiveWorkspace('catalog');
    setOrganizerScopedPhotoIds(null);
    setExportInitialFolderId(undefined);
    setExportInitialScope(undefined);
  }, []);
  const handleOpenExeBuilder = useCallback(() => {
    if (!isDesktopApp) setExeBuilderOpen(true);
  }, [isDesktopApp]);
  const handleCloseExeBuilder = useCallback(() => setExeBuilderOpen(false), []);
  const handleCloseShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const handleCloseContextMenu = useCallback(() => setContextMenu(null), []);
  const handleRememberExportDirHandle = useCallback((handle: any) => {
    if (handle) {
      setLastExportDirHandle(handle);
    }
  }, []);

  const handleOpenContextMenuAt = useCallback(
    (e: React.MouseEvent, items: ContextMenuItem[]) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    []
  );

  const activeProjectName = useMemo(
    () => syncedProjects.find((p) => p.id === activeProjectId)?.name || folderName || 'Current Project',
    [syncedProjects, activeProjectId, folderName]
  );

  const otherProjectsForRawConverter = useMemo(
    () =>
      syncedProjects
        .filter((p) => p.id !== activeProjectId)
        .map((p) => ({ id: p.id, name: p.name, photos: p.photos })),
    [syncedProjects, activeProjectId]
  );

  const handleAddPhotosToRawQueue = useCallback(
    (targetList: PhotoAsset[]) => {
      if (targetList.length === 0) return;
      const incoming = targetList.map((p) =>
        photoAssetToRawQueueItem(p, activeProjectId, activeProjectName, 'catalog')
      );
      setRawQueue((prev) => {
        const { nextQueue, addedCount, skippedDuplicates } = addItemsToRawQueue(prev, incoming);
        if (addedCount > 0) {
          notifyStatus(
            `Added ${addedCount} photo${addedCount === 1 ? '' : 's'} to RAW Queue${
              skippedDuplicates > 0 ? ` (${skippedDuplicates} already queued)` : ''
            }`
          );
        } else {
          notifyStatus('Selected photo(s) are already in the RAW Queue.');
        }
        return nextQueue;
      });
    },
    [activeProjectId, activeProjectName, notifyStatus]
  );

  const handleAssignPhotosToCategory = useCallback(
    (photoIds: string[], categoryId: string) => {
      if (photoIds.length === 0) return;
      const cat = categoriesRef.current.find((c) => c.id === categoryId);
      if (!cat) return;

      const { updatedPhotos, addedCount } = addCategoryToPhotos(
        photosRef.current,
        photoIds,
        categoryId
      );
      if (addedCount > 0) {
        setPhotos(updatedPhotos);
        recordCategoryUsage([categoryId]);
        notifyStatus(
          `Tagged ${addedCount} photo${addedCount === 1 ? '' : 's'} as "${cat.name}".`
        );
      } else {
        notifyStatus(
          `Selected photo${photoIds.length === 1 ? ' already has' : 's already have'} "${cat.name}".`
        );
      }
    },
    [recordCategoryUsage, notifyStatus]
  );

  // Auto-scan & import Source Folder when a new project is created with one in Electron
  useEffect(() => {
    const pending = pendingProjectSourceDirRef.current;
    if (!pending || pending.projectId !== activeProjectId) return;
    pendingProjectSourceDirRef.current = null;
    const native = getLumiNative();
    if (!native) return;
    const dir = pending.sourceDir;
    const folderLabel = dir.split(/[\\/]/).filter(Boolean).pop() || 'Source Folder';
    logInfo('import', `Auto-scanning new project Source Folder: ${dir}`);
    native.fs
      .scanDirectory(dir, true)
      .then((scanned) => {
        if (!scanned || scanned.length === 0) {
          notifyStatus(`No supported photos found in "${folderLabel}".`);
          return;
        }
        const rawEntries: RawFileEntry[] = scanned.map((entry) => ({
          name: entry.name,
          size: entry.size,
          lastModified: entry.lastModified,
          diskPath: entry.path,
        }));
        void ingestRawFileEntries(rawEntries, folderLabel, null, {
          mode: 'replace',
          sourceKind: 'folder',
        });
      })
      .catch((err) => {
        logError('import', `Failed to scan new project Source Folder: ${dir}`, err);
        notifyStatus(`Could not scan "${folderLabel}".`);
      });
  }, [activeProjectId, ingestRawFileEntries, notifyStatus]);

  const handleSendFolderToProject = useCallback(
    (folderId: string, targetProjectId: string, mode: 'copy' | 'move') => {
      if (!folderId || targetProjectId === activeProjectId) return;
      const targetProj = projectsRef.current.find((p) => p.id === targetProjectId);
      if (!targetProj) return;

      const transfer = transferFolderIntoTargetProject({
        sourceProjectSources: projectSources,
        sourceProjectPhotos: photosRef.current,
        sourceProjectCategories: categories,
        targetProject: targetProj,
        folderId,
      });
      if (!transfer.rootFolderName || transfer.transferredSourceIds.length === 0) return;

      setProjects((prev) =>
        prev.map((proj) => (proj.id === targetProjectId ? transfer.nextTargetProject : proj))
      );

      if (mode === 'move') {
        const removeSet = new Set(transfer.transferredSourceIds);
        const targetRoot = projectSources.find((s) => s.id === folderId);
        const isVirtual = targetRoot?.kind === 'virtual';
        setProjectSources((prev) => prev.filter((s) => !removeSet.has(s.id)));
        setSelectedFolderIds((prev) => prev.filter((id) => !removeSet.has(id)));
        if (isVirtual) {
          setPhotos((prev) =>
            prev.map((p) => {
              if (!p.virtualFolderIds || p.virtualFolderIds.length === 0) return p;
              const nextV = p.virtualFolderIds.filter((vid) => !removeSet.has(vid));
              return nextV.length === p.virtualFolderIds.length ? p : { ...p, virtualFolderIds: nextV };
            })
          );
        } else {
          setPhotos((prev) => prev.filter((p) => !p.sourceId || !removeSet.has(p.sourceId)));
        }
      }

      notifyStatus(
        `${mode === 'move' ? 'Moved' : 'Copied'} folder "${transfer.rootFolderName}" (${transfer.addedPhotosCount} new photo${
          transfer.addedPhotosCount === 1 ? '' : 's'
        }${
          transfer.mergedTagsCount > 0 ? `, ${transfer.mergedTagsCount} tag-merged` : ''
        }${
          transfer.skippedDuplicates > 0 ? `, ${transfer.skippedDuplicates} already present` : ''
        }) to "${targetProj.name}".`
      );
    },
    [activeProjectId, projectSources, categories, notifyStatus]
  );

  const handleDropPhotosToProject = useCallback(
    (photoIds: string[], targetProjectId: string) => {
      if (photoIds.length === 0 || targetProjectId === activeProjectId) return;
      const idSet = new Set(photoIds);
      const incomingPhotos = photosRef.current.filter((p) => idSet.has(p.id));
      if (incomingPhotos.length === 0) return;

      const targetProj = projectsRef.current.find((p) => p.id === targetProjectId);
      if (!targetProj) return;

      const result = copyPhotosIntoTargetProject(
        targetProj,
        incomingPhotos,
        activeProjectId,
        activeProjectName
      );

      if (result.addedCount > 0) {
        setProjects((prev) =>
          prev.map((proj) => (proj.id === targetProjectId ? result.nextProject : proj))
        );
        notifyStatus(
          `Copied ${result.addedCount} photo${result.addedCount === 1 ? '' : 's'} to "${targetProj.name}"${
            result.skippedDuplicates > 0 ? ` (${result.skippedDuplicates} already in project)` : ''
          }.`
        );
      } else {
        notifyStatus(`Selected photo(s) are already in "${targetProj.name}".`);
      }
    },
    [activeProjectId, activeProjectName, notifyStatus]
  );

  const handleDropPhotosToRawQueue = useCallback(
    (photoIds: string[]) => {
      if (photoIds.length === 0) return;
      const idSet = new Set(photoIds);
      const targetList = photosRef.current.filter((p) => idSet.has(p.id));
      handleAddPhotosToRawQueue(targetList);
    },
    [handleAddPhotosToRawQueue]
  );

  useEffect(() => {
    const onHover = (ev: Event) => {
      const detail = (ev as CustomEvent<{ targetType: string; targetId: string; count: number } | null>).detail;
      if (!detail) {
        setNavDropTarget(null);
        return;
      }
      if (detail.targetType === 'nav') {
        setNavDropTarget(detail.targetId);
      } else if (detail.targetType === 'project') {
        setNavDropTarget(`proj:${detail.targetId}`);
      } else {
        setNavDropTarget(null);
      }
    };
    const onDrop = (ev: Event) => {
      const detail = (ev as CustomEvent<{ targetType: 'tag' | 'project' | 'nav'; targetId: string; photoIds: string[] } | null>).detail;
      setNavDropTarget(null);
      if (!detail || !Array.isArray(detail.photoIds) || detail.photoIds.length === 0) return;
      if (detail.targetType === 'tag') {
        handleAssignPhotosToCategory(detail.photoIds, detail.targetId);
      } else if (detail.targetType === 'project') {
        handleDropPhotosToProject(detail.photoIds, detail.targetId);
      } else if (detail.targetType === 'nav') {
        if (detail.targetId === 'sheet') handleOpenSelectionInContactSheet(detail.photoIds);
        else if (detail.targetId === 'raw') {
          setOrganizerScopedPhotoIds(Array.from(new Set(detail.photoIds)));
          setExportInitialFormat('jpeg');
          setActiveWorkspace('export-organize');
        } else if (detail.targetId === 'org' || detail.targetId === 'export') {
          handleOpenSelectionInOrganizer(detail.photoIds);
        }
      }
    };
    window.addEventListener('lumiraw:internal-drag-hover', onHover);
    window.addEventListener('lumiraw:internal-photo-drop', onDrop);
    return () => {
      window.removeEventListener('lumiraw:internal-drag-hover', onHover);
      window.removeEventListener('lumiraw:internal-photo-drop', onDrop);
    };
  }, [
    handleAssignPhotosToCategory,
    handleDropPhotosToProject,
    handleDropPhotosToRawQueue,
    handleOpenSelectionInContactSheet,
    handleOpenSelectionInOrganizer,
  ]);

  const handleSendSelectionToRaw = useCallback(() => {
    handleAddPhotosToRawQueue(targetPhotosForTaggingRef.current);
  }, [handleAddPhotosToRawQueue]);

  const handleOpenGridSelectionInContactSheet = useCallback(() => {
    handleOpenSelectionInContactSheet();
  }, [handleOpenSelectionInContactSheet]);

  const handleOpenGridSelectionInOrganizer = useCallback(() => {
    handleOpenSelectionInOrganizer();
  }, [handleOpenSelectionInOrganizer]);

  const handleChangeGridSort = useCallback((nextBy: GridSortBy, nextDir: GridSortDir) => {
    setGridSortBy(nextBy);
    setGridSortDir(nextDir);
  }, []);

  const handleGlobalSearchSelectProject = useCallback(
    (projectId: string) => {
      if (projectId !== activeProjectId) {
        handleSwitchProject(projectId);
      }
    },
    [activeProjectId, handleSwitchProject]
  );

  const handleGlobalSearchSelectPhoto = useCallback(
    (projectId: string, photoId: string) => {
      if (projectId !== activeProjectId) {
        handleSwitchProject(projectId);
      }
      window.setTimeout(() => {
        setFilterMode('all');
        setSelectedCategoryIds([]);
        setExcludedCategoryIds([]);
        setRatingFilter(null);
        setExifFacetFilter(null);
        setSearchQuery('');
        setFocusedPhotoId(photoId);
        setSelectedPhotoIds(new Set([photoId]));
        setLastAnchorId(photoId);
      }, projectId !== activeProjectId ? 80 : 0);
    },
    [activeProjectId, handleSwitchProject]
  );

  const handleGlobalSearchSelectTag = useCallback(
    (projectId: string, categoryId: string) => {
      if (projectId !== activeProjectId) {
        handleSwitchProject(projectId);
      }
      window.setTimeout(() => {
        setFilterMode('all');
        setSelectedCategoryIds([categoryId]);
        setExcludedCategoryIds([]);
        setRatingFilter(null);
        setExifFacetFilter(null);
      }, projectId !== activeProjectId ? 80 : 0);
    },
    [activeProjectId, handleSwitchProject]
  );

  const handleRejectSelection = useCallback(() => {
    handleToggleReject();
  }, [handleToggleReject]);

  const handleRotateSelection = useCallback(() => {
    handleRotatePhotos(90);
  }, [handleRotatePhotos]);

  const handleDeleteSelection = useCallback(() => {
    handleDeletePhotosFromCatalog();
  }, [handleDeletePhotosFromCatalog]);

  const handleToggleLoupeFullscreen = useCallback(() => {
    setLoupeFullscreen((prev) => {
      const next = !prev;
      if (next && viewMode === 'grid') {
        setViewMode('loupe');
      }
      const native = getLumiNative();
      if (native) {
        void native.window.setFullscreen(next).catch(() => {});
      }
      return next;
    });
  }, [viewMode]);

  // Sync OS-level fullscreen changes & intercepted quit close confirmation in Electron
  useEffect(() => {
    const native = getLumiNative();
    if (!native) return;
    const offFs = native.window.onFullscreenChanged((isFull) => {
      setLoupeFullscreen(isFull);
    });
    const offClose = native.window.onCloseRequested(() => {
      cancelActiveExtraction();
      const dirtyProjects = projectsRef.current.filter((p) => p.isDirty);
      if (dirtyProjects.length === 0) {
        logInfo('window', 'Clean quit (no dirty projects) — flushing session then confirming close');
        void flushSessionWithTimeout(flushSessionNow(), 1000, false).then(() => {
          void native.window.confirmClose();
        });
        return;
      }
      const names = dirtyProjects.slice(0, 3).map((p) => `"${p.name}"`).join(', ');
      setUnsavedDialog({
        open: true,
        kind: 'quit-app',
        projectId: dirtyProjects[0].id,
        title: 'Save unsaved projects before quitting?',
        description: `${dirtyProjects.length === 1 ? `${names} has` : `${dirtyProjects.length} projects (${names}) have`} unsaved changes.`,
      });
    });
    return () => {
      offFs();
      offClose();
    };
  }, [cancelActiveExtraction, flushSessionNow]);

  // Browser beforeunload guard: always flush lightweight session snapshot & warn when dirty
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      cancelActiveExtraction();
      void flushSessionNow();
      if (projectsRef.current.some((p) => p.isDirty)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [cancelActiveExtraction, flushSessionNow]);

  // Mark active project dirty when catalog data changes after initial hydration
  const dirtyHydratedRef = useRef(false);
  useEffect(() => {
    if (!dirtyHydratedRef.current) {
      dirtyHydratedRef.current = true;
      return;
    }
    if (!photos.length && !categories.length) return;
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProjectId && !p.isDirty ? { ...p, isDirty: true } : p
      )
    );
  }, [photos, categories, contactSheetCrops, slideOverrides, activeProjectId]);

  const handleToggleLoupeShowEdited = useCallback(() => {
    setLoupeShowEdited((v) => !v);
    setLoupeCompareMode(false);
  }, []);

  const handleToggleLoupeCompare = useCallback(() => {
    setLoupeCompareMode((v) => !v);
  }, []);

  const handleLaunchInExternalEditor = useCallback(
    async (
      editorId: ExternalEditorId,
      targetPhotos: PhotoAsset[],
      options?: { cameraRawFilter?: boolean }
    ) => {
      const editors = normalizeExternalEditors(studioSettings.externalEditors);
      const config = editors[editorId];
      const result = await launchExternalEditor(editorId, config, targetPhotos, {
        ...options,
        sources: projectSources,
      });
      notifyStatus(result.message);
    },
    [studioSettings.externalEditors, projectSources, notifyStatus]
  );

  const openPhotoContextMenu = useCallback(
    (
      e: React.MouseEvent,
      clickedPhoto: PhotoAsset,
      loupeActions?: LoupeContextMenuActions,
      options?: { preserveFocus?: boolean }
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const isAlreadySelected = selectedPhotoIdsRef.current.has(clickedPhoto.id);
      const effectiveIds = isAlreadySelected
        ? Array.from(selectedPhotoIdsRef.current)
        : [clickedPhoto.id];
      if (!isAlreadySelected && !options?.preserveFocus) {
        setSelectedPhotoIds(new Set([clickedPhoto.id]));
        setFocusedPhotoId(clickedPhoto.id);
        setLastAnchorId(clickedPhoto.id);
      }
      const effectivePhotos = photos.filter((p) => effectiveIds.includes(p.id));
      const count = effectivePhotos.length || 1;
      const idSet = new Set(effectiveIds);

      const allTagItems: ContextMenuItem[] = rankedRapidHoldCategories.map((cat) => {
        const allHave = effectivePhotos.every((p) => p.categoryIds.includes(cat.id));
        return {
          id: `tag-${cat.id}`,
          label: cat.name,
          swatchColor: cat.color,
          checked: allHave,
          keepOpen: true,
          onSelect: () => {
            const currentPhotos = photosRef.current;
            const { updatedPhotos } = toggleCategoryOnPhotos(currentPhotos, idSet, cat.id);
            if (updatedPhotos !== currentPhotos) {
              const entries: Array<{ photoId: string; before: string[]; after: string[] }> = [];
              for (let i = 0; i < currentPhotos.length; i++) {
                const bp = currentPhotos[i];
                if (!idSet.has(bp.id)) continue;
                const ap = updatedPhotos[i];
                if (ap && !arraysEqualString(bp.categoryIds, ap.categoryIds)) {
                  entries.push({
                    photoId: bp.id,
                    before: [...bp.categoryIds],
                    after: [...ap.categoryIds],
                  });
                }
              }
              if (entries.length > 0) {
                recordCullingCommand({
                  type: 'tag',
                  entries,
                  tagName: cat.name,
                  timestamp: Date.now(),
                });
              }
              setPhotos(updatedPhotos);
            }
            recordCategoryUsage([cat.id]);
          },
        };
      });

      const psBrandIcon = (
        <span className="inline-flex items-center justify-center w-4 h-4 rounded-[3px] bg-[#001E36] border border-[#31A8FF]/70 text-[#31A8FF] text-[8.5px] font-bold leading-none font-sans shrink-0">
          Ps
        </span>
      );
      const lrBrandIcon = (
        <span className="inline-flex items-center justify-center w-4 h-4 rounded-[3px] bg-[#001E36] border border-[#31A8FF]/70 text-[#31A8FF] text-[8.5px] font-bold leading-none font-sans shrink-0">
          Lr
        </span>
      );

      const zoomPresetsSubmenu: ContextMenuItem[] = loupeActions
        ? [
            {
              id: 'zoom-in',
              label: 'Zoom In',
              icon: <ZoomIn className="w-3.5 h-3.5" />,
              onSelect: () => loupeActions.onZoomIn(),
            },
            {
              id: 'zoom-out',
              label: 'Zoom Out',
              disabled: loupeActions.fitMode === 'fit' && loupeActions.zoom <= 1,
              icon: <ZoomOut className="w-3.5 h-3.5" />,
              onSelect: () => loupeActions.onZoomOut(),
            },
            { id: 'sep-zoom-pct', type: 'separator' },
            ...[
              { id: 'zoom-200', label: '200%', value: 2 },
              { id: 'zoom-400', label: '400%', value: 4 },
              { id: 'zoom-800', label: '800%', value: 8 },
            ].map((preset) => ({
              id: preset.id,
              label: preset.label,
              checked:
                loupeActions.fitMode === 'fit' &&
                Math.abs(loupeActions.zoom - preset.value) < 0.05,
              onSelect: () => loupeActions.onSetZoom(preset.value),
            })),
            ...(loupeActions.canToggleFilmstrip && !loupeActions.isFullscreen
              ? [
                  { id: 'sep-zoom-fs', type: 'separator' as const },
                  {
                    id: 'toggle-filmstrip',
                    label: 'Show Bottom Filmstrip',
                    checked: loupeActions.showFilmstrip,
                    icon: <Film className="w-3.5 h-3.5" />,
                    onSelect: () => loupeActions.onToggleFilmstrip(),
                  },
                ]
              : []),
            {
              id: 'toggle-fullscreen',
              label: loupeActions.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen',
              shortcut: 'Shift+F',
              icon: loupeActions.isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5 text-neutral-300" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5 text-neutral-300" />
              ),
              onSelect: () => loupeActions.onToggleFullscreen(),
            },
          ]
        : [];

      const commonRating =
        effectivePhotos.length > 0 &&
        effectivePhotos.every((p) => (p.rating || 0) === (effectivePhotos[0].rating || 0))
          ? effectivePhotos[0].rating || 0
          : 0;

      const items: ContextMenuItem[] = [
        {
          id: 'hdr-photo',
          type: 'header',
          label: count > 1 ? `${count} Selected Photos` : clickedPhoto.displayFilename,
        },
        {
          id: 'rating-bar',
          customRender: () => (
            <div className="flex items-center justify-between gap-1 px-1 py-0.5 rounded bg-neutral-900/90 border border-neutral-800">
              <span className="text-[10px] font-medium text-neutral-400 pl-0.5">Rate</span>
              <div className="flex items-center gap-0.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    data-testid={`ctx-rate-${star}`}
                    onClick={() => {
                      setContextMenu(null);
                      handleSetRating(star, effectiveIds);
                    }}
                    title={`Rate ${star} star${star > 1 ? 's' : ''} (Shift+${star})`}
                    className="p-0.5 rounded hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    <Star
                      className={`w-3.5 h-3.5 ${
                        star <= commonRating
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-neutral-500 hover:text-amber-300'
                      }`}
                    />
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="ctx-rate-0"
                  onClick={() => {
                    setContextMenu(null);
                    handleSetRating(0, effectiveIds);
                  }}
                  title="Clear rating (Shift+0)"
                  className="ml-0.5 px-1 py-0.5 text-[10px] font-mono text-neutral-400 hover:text-rose-300 hover:bg-neutral-800 rounded cursor-pointer"
                >
                  ×
                </button>
              </div>
            </div>
          ),
        },
        {
          id: 'copy-photos',
          label: count > 1 ? `Copy ${count} Photos` : 'Copy',
          shortcut: 'Ctrl+C',
          icon: <Copy className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => handleCopySelectedPhotos(effectiveIds),
        },
        {
          id: 'quick-export-photos',
          label: count > 1 ? `Export ${count} Photos...` : 'Export...',
          shortcut: 'Ctrl+E',
          icon: <Download className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => handleQuickExportSelected(effectiveIds),
        },
        { id: 'sep-primary-exp', type: 'separator' },
        {
          id: 'add-raw-queue',
          label: count > 1 ? `Add ${count} to RAW Queue` : 'Add to RAW Queue',
          icon: <Cpu className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => handleAddPhotosToRawQueue(effectivePhotos),
        },
        {
          id: 'open-in-contact-sheet',
          label: count > 1 ? `Open ${count} in Contact Sheet` : 'Open in Contact Sheet',
          icon: <Grid className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => handleOpenSelectionInContactSheet(effectiveIds),
        },
        {
          id: 'open-in-organizer',
          label: count > 1 ? `Organize ${count} Files` : 'Organize',
          icon: <FolderCog className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => handleOpenSelectionInOrganizer(effectiveIds),
        },
        ...syncedProjects
          .filter((p) => p.id !== activeProjectId)
          .slice(0, 5)
          .map((proj) => ({
            id: `copy-to-proj-${proj.id}`,
            label: `Copy to "${proj.name}"`,
            icon: <FolderPlus className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => handleDropPhotosToProject(effectiveIds, proj.id),
          })),
        { id: 'sep-submenus', type: 'separator' },
        ...(allTagItems.length > 0
          ? [
              {
                id: 'tags-submenu',
                label: 'Tags',
                icon: <Tag className="w-3.5 h-3.5 text-neutral-300" />,
                submenu: allTagItems,
              },
            ]
          : []),
        {
          id: 'open-compare-side',
          label: 'Compare Side-by-Side',
          shortcut: 'C',
          icon: <Columns2 className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => {
            if (viewModeRef.current !== 'compare') {
              prevViewModeBeforeCompareRef.current = viewModeRef.current;
            }
            const visIds = filteredPhotosRef.current.map((p) => p.id);
            const pair = resolveComparePair(visIds, effectiveIds, clickedPhoto.id);
            if (pair.leftId && pair.rightId) {
              setCompareLeftId(pair.leftId);
              setCompareRightId(pair.rightId);
              setViewMode('compare');
            }
          },
        },
        {
          id: 'open-photoshop',
          label: 'Open in Photoshop',
          icon: psBrandIcon,
          onSelect: () => {
            void handleLaunchInExternalEditor('photoshop', effectivePhotos);
          },
        },
        {
          id: 'open-camera-raw',
          label: 'Open in Camera Raw Filter',
          icon: psBrandIcon,
          onSelect: () => {
            void handleLaunchInExternalEditor('photoshop', effectivePhotos, {
              cameraRawFilter: true,
            });
          },
        },
        {
          id: 'open-lightroom',
          label: 'Open in Lightroom',
          icon: lrBrandIcon,
          onSelect: () => {
            void handleLaunchInExternalEditor('lightroom', effectivePhotos);
          },
        },
        {
          id: 'reveal-in-explorer',
          label: 'Open in Explorer',
          icon: <FolderOpen className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => {
            void handleRevealPhotoInExplorer(clickedPhoto);
          },
        },
        ...(projectSources.filter((s) => s.kind === 'folder').length > 0
          ? [
              {
                id: 'move-to-project-folder',
                label: 'Move to Project Folder…',
                icon: <FolderOpen className="w-3.5 h-3.5 text-neutral-300" />,
                submenu: projectSources
                  .filter((s) => s.kind === 'folder')
                  .map((src) => ({
                    id: `move-to-${src.id}`,
                    label: src.name,
                    onSelect: () => {
                      void handleTransferPhotosToFolder(
                        effectivePhotos.map((p) => p.id),
                        src.id,
                        'move'
                      );
                    },
                  })),
              },
              {
                id: 'copy-to-project-folder',
                label: 'Copy to Project Folder…',
                icon: <Copy className="w-3.5 h-3.5 text-neutral-300" />,
                submenu: projectSources
                  .filter((s) => s.kind === 'folder')
                  .map((src) => ({
                    id: `copy-to-${src.id}`,
                    label: src.name,
                    onSelect: () => {
                      void handleTransferPhotosToFolder(
                        effectivePhotos.map((p) => p.id),
                        src.id,
                        'copy'
                      );
                    },
                  })),
              },
            ]
          : []),
        ...(projectSources.filter((s) => s.kind === 'virtual').length > 0
          ? [
              {
                id: 'add-to-virtual-folder',
                label: 'Add to Virtual Folder…',
                icon: <FolderPlus className="w-3.5 h-3.5 text-[var(--st-accent)]" />,
                submenu: projectSources
                  .filter((s) => s.kind === 'virtual')
                  .map((src) => ({
                    id: `vfolder-add-${src.id}`,
                    label: src.relativePath || src.name,
                    onSelect: () => {
                      void handleTransferPhotosToFolder(
                        effectivePhotos.map((p) => p.id),
                        src.id,
                        'copy'
                      );
                    },
                  })),
              },
            ]
          : []),
        ...(loupeActions && loupeActions.canToggleEdited
          ? [
              {
                id: 'toggle-edited',
                label: 'Toggle Edited',
                shortcut: '\\',
                checked: loupeActions.showEdited,
                icon: <Sliders className="w-3.5 h-3.5 text-neutral-300" />,
                onSelect: () => loupeActions.onToggleEdited(),
              },
              {
                id: 'compare-edited',
                label: 'Compare Edited',
                shortcut: 'Y',
                checked: loupeActions.compareMode,
                icon: <Columns2 className="w-3.5 h-3.5 text-neutral-300" />,
                onSelect: () => loupeActions.onToggleCompare(),
              },
            ]
          : []),
        ...(loupeActions
          ? [
              { id: 'sep-fit-modes', type: 'separator' as const },
              {
                id: 'fit-mode-fit',
                label: 'Fit',
                checked: loupeActions.fitMode === 'fit' && loupeActions.zoom <= 1.01,
                onSelect: () => loupeActions.onSetFitMode('fit'),
              },
              {
                id: 'fit-mode-fill',
                label: 'Fill',
                checked: loupeActions.fitMode === 'fill',
                onSelect: () => loupeActions.onSetFitMode('fill'),
              },
              {
                id: 'fit-mode-actual',
                label: 'Actual Size',
                checked: loupeActions.fitMode === 'actual',
                onSelect: () => loupeActions.onSetFitMode('actual'),
              },
              {
                id: 'zoom-submenu',
                label: 'Zoom',
                icon: <ZoomIn className="w-3.5 h-3.5 text-neutral-300" />,
                submenu: zoomPresetsSubmenu,
              },
            ]
          : []),
        { id: 'sep-ops', type: 'separator' },
        {
          id: 'rotate-ccw',
          label: 'Rotate Left 90°',
          shortcut: 'Q',
          icon: <RotateCcw className="w-3.5 h-3.5" />,
          onSelect: () => {
            const entries = effectivePhotos.map((p) => ({
              photoId: p.id,
              before: p.rotation || 0,
              after: (((p.rotation || 0) - 90) % 360 + 360) % 360,
            }));
            if (entries.length > 0) {
              recordCullingCommand({ type: 'rotate', entries, deltaDegrees: -90, timestamp: Date.now() });
            }
            setPhotos((prev) => rotatePhotos(prev, idSet, -90));
          },
        },
        {
          id: 'rotate-cw',
          label: 'Rotate Right 90°',
          shortcut: 'E',
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => {
            const entries = effectivePhotos.map((p) => ({
              photoId: p.id,
              before: p.rotation || 0,
              after: (((p.rotation || 0) + 90) % 360 + 360) % 360,
            }));
            if (entries.length > 0) {
              recordCullingCommand({ type: 'rotate', entries, deltaDegrees: 90, timestamp: Date.now() });
            }
            setPhotos((prev) => rotatePhotos(prev, idSet, 90));
          },
        },
        {
          id: 'toggle-reject',
          label: clickedPhoto.rejected ? 'Unreject' : 'Reject',
          shortcut: 'X',
          icon: <X className="w-3.5 h-3.5" />,
          onSelect: () => handleToggleReject(clickedPhoto.id),
        },
        { id: 'sep-del', type: 'separator' },
        {
          id: 'delete-photo',
          label: count > 1 ? `Delete ${count} from Catalog` : 'Delete',
          shortcut: 'Del',
          danger: true,
          icon: <Trash2 className="w-3.5 h-3.5" />,
          onSelect: () => handleDeletePhotosFromCatalog(clickedPhoto.id),
        },
      ];
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [
      photos,
      rankedRapidHoldCategories,
      handleAddPhotosToRawQueue,
      handleOpenSelectionInContactSheet,
      handleOpenSelectionInOrganizer,
      handleDropPhotosToProject,
      syncedProjects,
      activeProjectId,
      handleToggleReject,
      handleSetRating,
      handleDeletePhotosFromCatalog,
      handleLaunchInExternalEditor,
      handleRevealPhotoInExplorer,
      projectSources,
      handleTransferPhotosToFolder,
      recordCategoryUsage,
      recordCullingCommand,
    ]
  );

  const handleCopyFolders = useCallback(
    async (targetSources: ProjectSource[]) => {
      const paths = targetSources
        .map((s) => resolveSourceDiskPath(s, projectSources))
        .filter((p): p is string => Boolean(p));
      if (paths.length === 0) {
        notifyStatus('No on-disk folder path available to copy.');
        return;
      }
      const native = getLumiNative();
      if (native?.clipboard?.copyFiles) {
        const res = await native.clipboard.copyFiles(paths);
        if (res.ok) {
          notifyStatus(
            `Copied ${paths.length} folder${paths.length === 1 ? '' : 's'} to clipboard.`
          );
          return;
        }
      }
      try {
        await navigator.clipboard.writeText(paths.join('\n'));
        notifyStatus(
          `Copied ${paths.length} folder path${paths.length === 1 ? '' : 's'} to clipboard.`
        );
      } catch {
        notifyStatus('Clipboard copy unavailable in this environment.');
      }
    },
    [projectSources, notifyStatus]
  );

  const handleLaunchFoldersInEditor = useCallback(
    async (
      editor: { name: string; executablePath: string; cameraRawFilter?: boolean },
      targetSources: ProjectSource[]
    ) => {
      const targetIds = targetSources.map((s) => s.id);
      const scoped = filterPhotosByFolderIds(photos, projectSources, targetIds, includeSubfolders);
      const photoDiskPaths = scoped
        .map((p) => {
          const resolved = resolvePhotoDiskPath(p, 'any', projectSources);
          if (!resolved) {
            logDiskPathFailure(
              `Open folder in ${editor.name}`,
              p,
              projectSources,
              resolved,
              'empty or missing disk path'
            );
          }
          return resolved;
        })
        .filter((p): p is string => typeof p === 'string' && p.length > 0);
      const folderDiskPaths = targetSources
        .map((s) => resolveSourceDiskPath(s, projectSources))
        .filter((p): p is string => Boolean(p));
      const filesToOpen = photoDiskPaths.length > 0 ? photoDiskPaths : folderDiskPaths;
      const result = await launchExternalEditorByPath(
        editor.name,
        editor.executablePath,
        filesToOpen,
        { cameraRawFilter: editor.cameraRawFilter }
      );
      notifyStatus(result.message);
    },
    [photos, projectSources, includeSubfolders, notifyStatus]
  );

  const openFolderContextMenu = useCallback(
    (e: React.MouseEvent, source: ProjectSource, selectedSources?: ProjectSource[]) => {
      e.preventDefault();
      e.stopPropagation();
      const targetSources =
        selectedSources && selectedSources.length > 0 ? selectedSources : [source];
      const count = targetSources.length;
      const headerLabel = count > 1 ? `${count} folders selected` : source.name;
      const editors = normalizeExternalEditors(studioSettings.externalEditors);
      const customEditors = (studioSettings.customEditors || []).filter(
        (ed) => ed.executablePath && ed.executablePath.trim().length > 0
      );

      const editorItems: ContextMenuItem[] = [
        {
          id: 'folder-edit-ps',
          label: 'Open in Photoshop',
          icon: <ExternalLink className="w-3.5 h-3.5 text-sky-300" />,
          onSelect: () => {
            void handleLaunchFoldersInEditor(editors.photoshop, targetSources);
          },
        },
        {
          id: 'folder-edit-lr',
          label: 'Open in Lightroom',
          icon: <ExternalLink className="w-3.5 h-3.5 text-cyan-300" />,
          onSelect: () => {
            void handleLaunchFoldersInEditor(editors.lightroom, targetSources);
          },
        },
        ...customEditors.map((ed) => ({
          id: `folder-edit-custom-${ed.id}`,
          label: `Open in ${ed.name}`,
          icon: <Edit3 className="w-3.5 h-3.5 text-neutral-300" />,
          onSelect: () => {
            void handleLaunchFoldersInEditor(ed, targetSources);
          },
        })),
      ];

      const otherProjects = projectsRef.current.filter((p) => p.id !== activeProjectId);
      const sendToProjectItems: ContextMenuItem[] =
        otherProjects.length > 0
          ? [
              {
                id: 'folder-send-to-project',
                label: 'Send / Move to Project',
                icon: <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)]" />,
                submenu: otherProjects.flatMap((proj) => [
                  {
                    id: `folder-copy-proj-${proj.id}`,
                    label: `Copy to ${proj.name}`,
                    onSelect: () => {
                      for (const s of targetSources) {
                        handleSendFolderToProject(s.id, proj.id, 'copy');
                      }
                    },
                  },
                  {
                    id: `folder-move-proj-${proj.id}`,
                    label: `Move to ${proj.name}`,
                    onSelect: () => {
                      for (const s of targetSources) {
                        handleSendFolderToProject(s.id, proj.id, 'move');
                      }
                    },
                  },
                ]),
              },
            ]
          : [];

      const isVirtual = source.kind === 'virtual';
      const allSelectedVirtual = targetSources.every((s) => s.kind === 'virtual');

      if (isVirtual) {
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            { id: 'hdr-folder', type: 'header', label: `${headerLabel} · Virtual` },
            {
              id: 'vfolder-export-disk',
              label: 'Export to Disk...',
              icon: <Download className="w-3.5 h-3.5 text-[var(--st-accent)]" />,
              onSelect: () => handleExportVirtualFolder(source),
            },
            {
              id: 'vfolder-new-nested',
              label: 'New Nested Virtual Folder',
              icon: <FolderPlus className="w-3.5 h-3.5 text-neutral-300" />,
              onSelect: () => setCreatingNestedVirtualParentId(source.id),
            },
            {
              id: 'vfolder-rename',
              label: 'Rename',
              shortcut: 'F2',
              icon: <Edit3 className="w-3.5 h-3.5 text-neutral-300" />,
              onSelect: () => setRenamingFolderId(source.id),
            },
            ...(source.parentSourceId
              ? [
                  {
                    id: 'vfolder-move-root',
                    label: 'Move to Root',
                    icon: <FolderPlus className="w-3.5 h-3.5 text-neutral-300" />,
                    onSelect: () => {
                      void handleMoveFolder(source.id, null);
                    },
                  } satisfies ContextMenuItem,
                ]
              : []),
            ...sendToProjectItems,
            {
              id: 'folder-create-tag',
              label: 'Create Tag from Folder',
              icon: <Tag className="w-3.5 h-3.5 text-neutral-300" />,
              onSelect: () => handleCreateTagFromFolder(source),
            },
            { id: 'sep-folder-editors', type: 'separator' },
            ...editorItems,
            { id: 'sep-folder', type: 'separator' },
            {
              id: 'vfolder-delete',
              label:
                count > 1 && allSelectedVirtual
                  ? `Delete ${count} Virtual Folders`
                  : 'Delete Virtual Folder',
              danger: true,
              icon: <Trash2 className="w-3.5 h-3.5" />,
              onSelect: () => {
                for (const s of targetSources) {
                  handleRemoveProjectSource(s.id);
                }
              },
            },
          ],
        });
        return;
      }

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-folder', type: 'header', label: headerLabel },
          {
            id: 'folder-open-explorer',
            label: 'Open in Explorer',
            icon: <FolderOpen className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => {
              void handleOpenFolderSourceInExplorer(source);
            },
          },
          {
            id: 'folder-rename',
            label: 'Rename',
            shortcut: 'F2',
            icon: <Edit3 className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => setRenamingFolderId(source.id),
          },
          ...(source.parentSourceId
            ? [
                {
                  id: 'folder-move-root',
                  label: 'Move to Root',
                  icon: <FolderPlus className="w-3.5 h-3.5 text-neutral-300" />,
                  onSelect: () => {
                    void handleMoveFolder(source.id, null);
                  },
                } satisfies ContextMenuItem,
              ]
            : []),
          ...sendToProjectItems,
          {
            id: 'folder-copy',
            label: count > 1 ? `Copy ${count} Folders` : 'Copy',
            shortcut: 'Ctrl+C',
            icon: <Copy className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => {
              void handleCopyFolders(targetSources);
            },
          },
          {
            id: 'folder-resync',
            label: count > 1 ? 'Resync Selected Folders' : 'Resync Folder',
            icon: <RefreshCw className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => {
              for (const s of targetSources) {
                void handleResyncProjectSource(s.id);
              }
            },
          },
          {
            id: 'folder-create-tag',
            label: 'Create Tag from Folder',
            icon: <Tag className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => handleCreateTagFromFolder(source),
          },
          { id: 'sep-folder-editors', type: 'separator' },
          ...editorItems,
          { id: 'sep-folder', type: 'separator' },
          {
            id: 'folder-remove-project',
            label: count > 1 ? `Remove ${count} from Project` : 'Remove from Project',
            danger: true,
            icon: <Trash2 className="w-3.5 h-3.5" />,
            onSelect: () => {
              for (const s of targetSources) {
                handleRemoveProjectSource(s.id);
              }
            },
          },
        ],
      });
    },
    [
      activeProjectId,
      studioSettings.externalEditors,
      studioSettings.customEditors,
      handleOpenFolderSourceInExplorer,
      handleExportVirtualFolder,
      handleMoveFolder,
      handleSendFolderToProject,
      handleCopyFolders,
      handleLaunchFoldersInEditor,
      handleResyncProjectSource,
      handleCreateTagFromFolder,
      handleRemoveProjectSource,
    ]
  );

  const openFolderAreaContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-folders-area', type: 'header', label: 'Project Folders' },
          {
            id: 'folders-import-folder',
            label: 'Import Folder to Project...',
            icon: <FolderPlus className="w-3.5 h-3.5 text-[var(--st-accent)]" />,
            onSelect: () => handleAddFolderSource(),
          },
          {
            id: 'folders-new-virtual',
            label: 'New Virtual Folder',
            icon: <FolderOpen className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => {
              handleCreateVirtualFolder('New Virtual Folder');
            },
          },
          { id: 'sep-folders-area', type: 'separator' },
          {
            id: 'folders-resync-all',
            label: 'Resync All Folders',
            icon: <RefreshCw className="w-3.5 h-3.5 text-neutral-300" />,
            onSelect: () => {
              void handleResyncAllSources();
            },
          },
        ],
      });
    },
    [handleAddFolderSource, handleCreateVirtualFolder, handleResyncAllSources]
  );

  const openGridEmptyContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-grid', type: 'header', label: 'Catalog Workspace' },
          {
            id: 'grid-select-all',
            label: `Select All Visible (${filteredPhotos.length})`,
            disabled: filteredPhotos.length === 0,
            onSelect: () => setSelectedPhotoIds(new Set(filteredPhotos.map((p) => p.id))),
          },
          {
            id: 'grid-clear-sel',
            label: 'Clear Selection',
            disabled: selectedPhotoIds.size === 0,
            onSelect: () => {
              userClearedSelectionRef.current = true;
              setSelectedPhotoIds(new Set());
              setFocusedPhotoId(null);
            },
          },
          { id: 'sep-g1', type: 'separator' },
          {
            id: 'grid-open-cs',
            label: 'Open Contact Sheets',
            shortcut: 'Ctrl+Shift+E',
            icon: <Grid className="w-3.5 h-3.5 text-amber-400" />,
            onSelect: handleOpenContactSheet,
          },
          {
            id: 'grid-open-org',
            label: 'Open Export & Organize',
            shortcut: 'Ctrl+Shift+M',
            icon: <FolderOpen className="w-3.5 h-3.5 text-sky-400" />,
            onSelect: handleOpenOrganizer,
          },
          {
            id: 'grid-open-raw',
            label: 'Convert RAW to JPEG…',
            shortcut: 'Ctrl+Shift+R',
            icon: <Cpu className="w-3.5 h-3.5 text-sky-400" />,
            onSelect: handleOpenRawConverter,
          },
          {
            id: 'grid-import-folder',
            label: 'Open Shoot Folder...',
            icon: <FolderPlus className="w-3.5 h-3.5" />,
            onSelect: handlePickNativeDirectory,
          },
        ],
      });
    },
    [
      filteredPhotos,
      selectedPhotoIds.size,
      rawQueue.length,
      handleOpenRawConverter,
      handleOpenContactSheet,
      handleOpenOrganizer,
      handlePickNativeDirectory,
    ]
  );

  const openCategoryContextMenu = useCallback(
    (e: React.MouseEvent, cat: Category) => {
      e.preventDefault();
      e.stopPropagation();
      const matching = photos.filter((p) => !p.rejected && p.categoryIds.includes(cat.id));
      const isFiltered = selectedCategoryIds.includes(cat.id);
      const isExcluded = excludedCategoryIds.includes(cat.id);
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-cat', type: 'header', label: `${cat.name} (${matching.length})` },
          {
            id: 'cat-assign-sel',
            label: 'Toggle on Selected Photo(s)',
            onSelect: () => handleAssignCategoryFromSidebar(cat.id),
          },
          {
            id: 'cat-filter',
            label: isFiltered ? 'Remove from Filter' : 'Filter by This Tag',
            checked: isFiltered,
            onSelect: () => handleToggleSelectCategoryFilter(cat.id),
          },
          {
            id: 'cat-exclude',
            label: isExcluded ? 'Stop Excluding Tag' : 'Exclude This Tag',
            checked: isExcluded,
            onSelect: () => handleToggleExcludeCategoryFilter(cat.id),
          },
          {
            id: 'cat-crop-avatar',
            label: 'Set / Crop Face Thumbnail...',
            icon: <ScanFace className="w-3.5 h-3.5 text-amber-400" />,
            onSelect: () => setAvatarCropCategoryId(cat.id),
          },
          { id: 'sep-cat', type: 'separator' },
          {
            id: 'cat-add-raw',
            label: `Add ${matching.length} Tagged to RAW Queue`,
            disabled: matching.length === 0,
            icon: <Cpu className="w-3.5 h-3.5 text-sky-400" />,
            onSelect: () => handleAddPhotosToRawQueue(matching),
          },
          { id: 'sep-cat2', type: 'separator' },
          {
            id: 'cat-delete',
            label: `Delete Tag "${cat.name}"`,
            danger: true,
            icon: <Trash2 className="w-3.5 h-3.5" />,
            onSelect: () => handleDeleteCategory(cat.id),
          },
        ],
      });
    },
    [
      photos,
      selectedCategoryIds,
      excludedCategoryIds,
      handleAssignCategoryFromSidebar,
      handleToggleSelectCategoryFilter,
      handleToggleExcludeCategoryFilter,
      handleAddPhotosToRawQueue,
    ]
  );

  const openSidebarEmptyContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-sb', type: 'header', label: 'Tags & Filters' },
          {
            id: 'sb-new-tag',
            label: 'Create New Tag & Assign',
            shortcut: 'Alt+Ctrl',
            icon: <Plus className="w-3.5 h-3.5 text-amber-400" />,
            onSelect: handleOpenQuickCreateTag,
          },
          {
            id: 'sb-clear-filters',
            label: 'Clear Active Filters',
            disabled: selectedCategoryIds.length === 0 && excludedCategoryIds.length === 0,
            onSelect: handleClearCategoryFilter,
          },
        ],
      });
    },
    [
      handleOpenQuickCreateTag,
      selectedCategoryIds.length,
      excludedCategoryIds.length,
      handleClearCategoryFilter,
    ]
  );

  const openProjectTabContextMenu = useCallback(
    (e: React.MouseEvent, proj: StudioProject) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: 'hdr-proj', type: 'header', label: proj.name },
          {
            id: 'proj-settings',
            label: 'Project Settings...',
            icon: <Settings className="w-3.5 h-3.5" />,
            onSelect: () => handleOpenEditProjectModal(proj.id),
          },
          {
            id: 'proj-save-lumiraw',
            label: 'Save Project (.lumiraw)',
            icon: <Download className="w-3.5 h-3.5" />,
            onSelect: () => {
              void handleSaveProjectToDisk(proj.id);
            },
          },
          {
            id: 'proj-rename',
            label: 'Rename Project',
            icon: <Edit3 className="w-3.5 h-3.5" />,
            onSelect: () => {
              setEditingProjectId(proj.id);
              setEditingProjectName(proj.name);
            },
          },
          {
            id: 'proj-manage-sources',
            label: `Manage Input Sources (${(proj.id === activeProjectId ? liveProjectSources : proj.sources || []).length})...`,
            icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
            onSelect: () => {
              if (proj.id !== activeProjectId) {
                handleSwitchProject(proj.id);
              }
              setProjectSourcesOpen(true);
            },
          },
          {
            id: 'proj-add-raw',
            label: `Add All ${proj.photos.length} Photos to RAW Queue`,
            disabled: proj.photos.length === 0,
            icon: <Cpu className="w-3.5 h-3.5 text-sky-400" />,
            onSelect: () => {
              const incoming = proj.photos.map((p) =>
                photoAssetToRawQueueItem(
                  p,
                  proj.id,
                  proj.name,
                  proj.id === activeProjectId ? 'catalog' : 'other_project'
                )
              );
              setRawQueue((prev) => addItemsToRawQueue(prev, incoming).nextQueue);
              notifyStatus(`Queued ${proj.photos.length} photos from "${proj.name}"`);
            },
          },
          ...(syncedProjects.length > 1
            ? [
                { id: 'sep-proj', type: 'separator' as const },
                {
                  id: 'proj-close',
                  label: 'Close Project Tab',
                  danger: true,
                  icon: <X className="w-3.5 h-3.5" />,
                  onSelect: () => handleDeleteProject(proj.id),
                },
              ]
            : []),
        ],
      });
    },
    [
      activeProjectId,
      liveProjectSources,
      syncedProjects.length,
      notifyStatus,
      handleDeleteProject,
      handleSwitchProject,
    ]
  );

  const handleTriggerQuickTagHud = useCallback(() => {
    const snap: Record<string, string[]> = {};
    for (const p of targetPhotosForTaggingRef.current) {
      snap[p.id] = [...p.categoryIds];
    }
    preHoldPhotoCategoriesRef.current = snap;
    setStagedPhotoCategories((prev) => prev || snap);
    setIsHudFrozen(true);
    setIsHoldingAlt(false);
    freezeArmedRef.current = false;
  }, []);

  // Category CRUD Handlers (memoized so CategorySidebar never re-renders unnecessarily)
  const handleAddCategory = useCallback((name: string, color: string) => {
    const newCat: Category = {
      id: `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      color,
      createdAt: Date.now(),
      viewCount: 0,
    };
    setCategories((prev) => [...prev, newCat]);
  }, []);

  const handleRenameCategory = useCallback((id: string, newName: string, newColor: string) => {
    setCategories((prev) =>
      prev.map((c) => (c.id === id ? { ...c, name: newName, color: newColor } : c))
    );
  }, []);

  const handleDeleteCategory = useCallback((id: string) => {
    setCategories((prev) => prev.filter((c) => c.id !== id));
    setSelectedCategoryIds((prev) => prev.filter((cid) => cid !== id));
    setExcludedCategoryIds((prev) => prev.filter((cid) => cid !== id));
    setPhotos((prev) =>
      prev.map((p) => ({
        ...p,
        categoryIds: p.categoryIds.filter((cid) => cid !== id),
      }))
    );
  }, []);

  const handleReorderCategories = useCallback((fromIndex: number, toIndex: number) => {
    setCategories((prev) => reorderCategories(prev, fromIndex, toIndex));
    if (holdCategoriesSnapshotRef.current) {
      holdCategoriesSnapshotRef.current = reorderCategories(
        holdCategoriesSnapshotRef.current,
        fromIndex,
        toIndex
      );
    }
  }, []);

  const handleSaveCategoryAvatar = useCallback(
    (
      categoryId: string,
      payload: { avatarUrl?: string; avatarCrop?: CategoryAvatarCrop; avatarManual?: boolean }
    ) => {
      setCategories((prev) =>
        prev.map((c) => {
          if (c.id !== categoryId) return c;
          return {
            ...c,
            avatarUrl: payload.avatarUrl,
            avatarCrop: payload.avatarCrop,
            avatarManual: payload.avatarManual,
          };
        })
      );
      if (!payload.avatarUrl) {
        // User cleared to color badge — prevent immediate auto-regeneration
        for (const k of Array.from(avatarAttemptedRef.current)) {
          if (k.startsWith(`${categoryId}:`)) avatarAttemptedRef.current.delete(k);
        }
      }
      setAvatarCropCategoryId(null);
    },
    []
  );

  // Lightweight background auto face thumbnail generator for tags without a manual or cached avatar
  useEffect(() => {
    if (categories.length === 0 || photos.length === 0) return;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      const pending = categories
        .filter((cat) => !cat.avatarUrl && !cat.avatarManual)
        .map((cat) => {
          const candidate = pickDefaultTagAvatarPhoto(cat.id, photos);
          if (!candidate) return null;
          const attemptKey = `${cat.id}:${candidate.id}`;
          if (
            avatarAttemptedRef.current.has(attemptKey) ||
            avatarInFlightRef.current.has(attemptKey)
          ) {
            return null;
          }
          return { catId: cat.id, photo: candidate, attemptKey };
        })
        .filter((item): item is { catId: string; photo: PhotoAsset; attemptKey: string } =>
          Boolean(item)
        )
        .slice(0, 6);

      if (pending.length === 0) return;

      for (const task of pending) {
        avatarInFlightRef.current.add(task.attemptKey);
        avatarAttemptedRef.current.add(task.attemptKey);
        void generateAutoTagAvatarFromPhoto(task.photo)
          .then((result) => {
            if (cancelled || !result) return;
            setCategories((prev) =>
              prev.map((c) => {
                if (c.id !== task.catId || c.avatarManual || c.avatarUrl) return c;
                return {
                  ...c,
                  avatarUrl: result.avatarUrl,
                  avatarCrop: result.avatarCrop,
                };
              })
            );
          })
          .finally(() => {
            avatarInFlightRef.current.delete(task.attemptKey);
          });
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [categories, photos]);

  const handleExportSessionJson = useCallback(async () => {
    const snap = latestSavePayloadRef.current;
    const res = await exportSessionJsonFile(
      snap.folderName,
      snap.categories,
      snap.photos,
      snap.dirHandle,
      snap.contactSheetCrops,
      true
    );
    if (res.cancelled) return;
    notifyStatus(
      res.savedToDisk
        ? `Saved session tags to: ${res.filename}`
        : `Downloaded ${res.filename}`
    );
  }, [notifyStatus]);

  const handleImportSessionJson = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as SessionPersistenceData;
        if (parsed && Array.isArray(parsed.categories) && parsed.assignments) {
          setCategories(parsed.categories);
          if (parsed.contactSheetCrops) {
            setContactSheetCrops(parsed.contactSheetCrops);
          }
          setPhotos((prev) => applySessionToAssets(prev, parsed));
          notifyStatus(`Restored session tags from ${file.name}.`);
        }
      } catch {
        notifyStatus('Invalid session_tags.json file.');
      }
    },
    [notifyStatus]
  );

  // Ensure file-drop overlay never stays stuck after any drag ends, drops, blurs, Esc, or clicks
  useEffect(() => {
    const clearDragOverlay = (cooldownMs = 350) => {
      setIsDraggingOver(false);
      setNavDropTarget(null);
      clearActiveDraggedPhotoIds(cooldownMs);
      clearInternalDragActive(cooldownMs);
    };
    const onPointerOrDrag = () => clearDragOverlay(350);
    const onPointerCancel = () => {
      setIsDraggingOver(false);
      setNavDropTarget(null);
      if (!isElectronEnvironment()) {
        clearActiveDraggedPhotoIds(350);
        clearInternalDragActive(350);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearDragOverlay(0);
    };
    window.addEventListener('dragend', onPointerOrDrag, true);
    window.addEventListener('drop', onPointerOrDrag, true);
    window.addEventListener('pointerup', onPointerOrDrag, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('blur', onPointerOrDrag);
    window.addEventListener('mousedown', onPointerOrDrag, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('dragend', onPointerOrDrag, true);
      window.removeEventListener('drop', onPointerOrDrag, true);
      window.removeEventListener('pointerup', onPointerOrDrag, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('blur', onPointerOrDrag);
      window.removeEventListener('mousedown', onPointerOrDrag, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  const isExternalFileDragEvent = (e: React.DragEvent): boolean => {
    if (isInternalDragActive()) return false;
    const types = Array.from(e.dataTransfer?.types || []);
    if (
      types.includes('application/x-luminance-category') ||
      types.includes(PHOTO_DRAG_MIME) ||
      hasPhotoDragPayload(e.dataTransfer)
    ) {
      return false;
    }
    return types.includes('Files');
  };

  const viewModeSwitcher = (
    <div
      ref={viewModeGroupRef}
      role="group"
      aria-label="Workspace View Mode Switcher"
      className="relative flex items-center bg-[#0F1012] p-0.5 rounded-lg border border-neutral-800/80 shrink-0"
    >
      <SlidingIndicator
        containerRef={viewModeGroupRef}
        activeSelector='[data-active="true"]'
        dependencyKey={viewMode}
        className="rounded-md bg-[#1B1D21] border border-neutral-700/70"
      />
      <button
        type="button"
        data-active={viewMode === 'grid' ? 'true' : undefined}
        onClick={() => setViewMode('grid')}
        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
          viewMode === 'grid'
            ? 'text-white'
            : 'text-neutral-400 hover:text-neutral-100'
        }`}
      >
        <Grid className="w-3 h-3" />
        <span>Grid</span>
      </button>
      <button
        type="button"
        data-active={viewMode === 'loupe' ? 'true' : undefined}
        onClick={() => setViewMode('loupe')}
        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
          viewMode === 'loupe'
            ? 'text-white'
            : 'text-neutral-400 hover:text-neutral-100'
        }`}
      >
        <Maximize2 className="w-3 h-3" />
        <span>Loupe</span>
      </button>
      <button
        type="button"
        data-active={viewMode === 'split' ? 'true' : undefined}
        onClick={() => setViewMode('split')}
        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
          viewMode === 'split'
            ? 'text-white'
            : 'text-neutral-400 hover:text-neutral-100'
        }`}
      >
        <Columns className="w-3 h-3" />
        <span>Split</span>
      </button>
      <button
        type="button"
        data-testid="view-mode-compare-btn"
        data-active={viewMode === 'compare' ? 'true' : undefined}
        onClick={() => {
          if (viewMode === 'compare') {
            setViewMode(prevViewModeBeforeCompareRef.current || 'loupe');
            return;
          }
          prevViewModeBeforeCompareRef.current = viewMode;
          const visIds = filteredPhotos.map((p) => p.id);
          const selIds = Array.from(selectedPhotoIds);
          const pair = resolveComparePair(visIds, selIds, focusedPhotoId);
          setCompareLeftId(pair.leftId);
          setCompareRightId(pair.rightId);
          setViewMode('compare');
        }}
        title="Multi-Slot Compare (C)"
        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
          viewMode === 'compare'
            ? 'text-white'
            : 'text-neutral-400 hover:text-neutral-100'
        }`}
      >
        <Columns2 className="w-3 h-3" />
        <span>Compare</span>
      </button>
    </div>
  );

  const canUndoCulling =
    cullingHistoryTick >= 0 &&
    Boolean(
      cullingHistoryRef.current[activeProjectId || 'default']?.undoStack?.length ||
        deletedBatches.length > 0
    );
  const undoDeleteButton = canUndoCulling ? (
    <button
      type="button"
      onClick={handleUndoCulling}
      aria-label="Undo last culling action"
      title="Undo last culling action (Ctrl+Z)"
      className="px-2 py-1 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700 text-neutral-200 text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <RotateCcw className="w-3 h-3" />
      <span>Undo</span>
    </button>
  ) : null;

  const gridTopToolbar = (
    <div
      ref={secondaryToolbarWheelRef}
      data-testid="grid-top-toolbar"
      className="@container h-10 px-2.5 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-2 overflow-hidden shrink-0 select-none"
    >
      {/* Left: View Mode Switcher (G, L, S) */}
      <div className="flex items-center gap-1.5 shrink-0">
        {viewModeSwitcher}
      </div>

      {/* Right: Scoped Project Search + conditional Undo */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="relative flex-1 min-w-[140px] max-w-[270px]">
          <Search className="w-3 h-3 text-neutral-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => handleSearchQueryChange(e.target.value)}
            placeholder="Filter in this project (or paste list: 0142, 0158...)..."
            aria-label="Filter photos in this project or paste a list of numbers"
            className={`w-full h-6.5 pl-6.5 ${
              searchQuery ? 'pr-5.5' : 'pr-2'
            } text-[11px] bg-[#0F1012] border border-neutral-800/80 rounded-md text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-amber-500 font-mono`}
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => handleSearchQueryChange('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-400 hover:text-white hover:bg-neutral-800 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {undoDeleteButton}
      </div>
    </div>
  );

  const loupeTopLeftSlot = (
    <>
      {viewModeSwitcher}
      {undoDeleteButton}
    </>
  );

  return (
    <div
      onDragOver={(e) => {
        if (!isExternalFileDragEvent(e)) {
          if (isDraggingOver) setIsDraggingOver(false);
          return;
        }
        e.preventDefault();
        if (!isDraggingOver) {
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        const nextTarget = e.relatedTarget as Node | null;
        if (!nextTarget || !e.currentTarget.contains(nextTarget)) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        setIsDraggingOver(false);
        if (!isExternalFileDragEvent(e)) {
          return;
        }
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleFileListSelected(e.dataTransfer.files);
        }
      }}
      className="h-screen w-screen overflow-hidden flex flex-col bg-[#0F1012] text-[#F1F5F9]"
    >
      {/* Hidden File Inputs for Fallback Folder & Multi-File Loading */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT_STRING}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            handleFileListSelected(e.target.files);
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
            handleFileListSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <input
        ref={projectFileInputRef}
        type="file"
        accept=".json,.lraw.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            handleImportSessionJson(f);
            e.target.value = '';
          }
        }}
      />

      {/* Integrated Single-Row Frameless Titlebar & Segmented Workspace Switcher */}
      <header
        data-testid="studio-titlebar"
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, input, select, textarea, [role="button"]')) return;
          setIsWindowMaximized((m) => !m);
          void tryWindowControl('maximize');
        }}
        className="h-12 flex md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center justify-between gap-3 px-4 bg-[#141518] border-b border-neutral-800 shrink-0 select-none app-drag-region"
      >
        {/* Left: Brand Mark + Exclusive Brand Wordmark (Playfair Display, italic, 600) */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setActiveWorkspace('catalog');
          }}
          className="md:justify-self-start flex items-center gap-2 text-white whitespace-nowrap shrink-0 min-w-0 app-no-drag"
        >
          <LumiLogo className="w-4.5 h-5.5 text-amber-400 shrink-0" />
          <span
            data-testid="brand-wordmark"
            className="font-brand italic font-semibold text-[18px] leading-none tracking-normal"
          >
            LumiRaw
          </span>
        </a>

        {/* Center: Segmented Workspace Switcher (Mathematically centered to full top bar) */}
        <nav
          ref={workspaceNavRef}
          aria-label="Workspace Switcher"
          data-testid="workspace-switcher"
          className="relative hidden md:flex md:justify-self-center items-center gap-0.5 p-0.5 rounded-lg bg-[#0F1012] border border-neutral-800 shrink-0 app-no-drag"
        >
          <SlidingIndicator
            containerRef={workspaceNavRef}
            activeSelector='[aria-pressed="true"]'
            dependencyKey={activeWorkspace}
            className="rounded-md bg-[#1B1D21] border border-neutral-700/80"
          />
          <button
            type="button"
            data-testid="workspace-tab-catalog"
            aria-pressed={activeWorkspace === 'catalog'}
            onClick={() => setActiveWorkspace('catalog')}
            className={`relative z-10 h-7 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeWorkspace === 'catalog'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Catalog
          </button>

          <button
            type="button"
            data-testid="open-contact-sheets-btn"
            data-drop-nav-id="sheet"
            data-drop-active={navDropTarget === 'sheet' ? 'true' : undefined}
            aria-pressed={activeWorkspace === 'contact-sheet'}
            onClick={handleOpenContactSheet}
            onDragOver={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (navDropTarget !== 'sheet') setNavDropTarget('sheet');
            }}
            onDragLeave={(e) => {
              const next = e.relatedTarget as Node | null;
              if (!next || !e.currentTarget.contains(next)) {
                setNavDropTarget((prev) => (prev === 'sheet' ? null : prev));
              }
            }}
            onDrop={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              const ids = decodeDraggedPhotoIds(e.dataTransfer);
              setNavDropTarget(null);
              clearActiveDraggedPhotoIds();
              if (ids.length > 0) handleOpenSelectionInContactSheet(ids);
            }}
            className={`relative z-10 h-7 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
              navDropTarget === 'sheet'
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400'
                : activeWorkspace === 'contact-sheet'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <span>Contact Sheets</span>
            {navDropTarget === 'sheet' && getActiveDraggedPhotoIds().length > 0 && (
              <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-amber-500 text-neutral-950 font-bold leading-none">
                +{getActiveDraggedPhotoIds().length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="open-export-organize-btn"
            data-drop-nav-id="export"
            data-drop-active={navDropTarget === 'export' ? 'true' : undefined}
            aria-pressed={activeWorkspace === 'export-organize'}
            aria-label="Export & Organize"
            onClick={handleOpenOrganizer}
            onDragOver={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (navDropTarget !== 'export') setNavDropTarget('export');
            }}
            onDragLeave={(e) => {
              const next = e.relatedTarget as Node | null;
              if (!next || !e.currentTarget.contains(next)) {
                setNavDropTarget((prev) => (prev === 'export' ? null : prev));
              }
            }}
            onDrop={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              const ids = decodeDraggedPhotoIds(e.dataTransfer);
              setNavDropTarget(null);
              clearActiveDraggedPhotoIds();
              if (ids.length > 0) handleOpenSelectionInOrganizer(ids);
            }}
            className={`st-tab-expand relative z-10 h-7 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center cursor-pointer ${
              navDropTarget === 'export'
                ? 'bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400'
                : activeWorkspace === 'export-organize'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <span>Export</span>
            <span className="st-tab-expand-label" aria-hidden="true">
              <span>&nbsp;&amp; Organize</span>
            </span>
            {navDropTarget === 'export' && getActiveDraggedPhotoIds().length > 0 && (
              <span className="ml-1.5 font-mono text-[10px] px-1 py-0.5 rounded bg-emerald-400 text-neutral-950 font-bold leading-none">
                +{getActiveDraggedPhotoIds().length}
              </span>
            )}
          </button>
        </nav>

        {/* Right: Flexible Search + Utility Icons + Native Window Controls */}
        <div className="md:justify-self-end flex items-center justify-end gap-2 min-w-0 md:w-full app-no-drag">
          <div className="hidden lg:block min-w-0 flex-1 max-w-[208px]">
            <GlobalSearchBar
              projects={syncedProjects}
              activeProjectId={activeProjectId}
              inputRef={globalSearchInputRef}
              onSelectProject={(pid) => {
                setActiveWorkspace('catalog');
                handleGlobalSearchSelectProject(pid);
              }}
              onSelectPhoto={(pid, phId) => {
                setActiveWorkspace('catalog');
                handleGlobalSearchSelectPhoto(pid, phId);
              }}
              onSelectTag={(pid, catId) => {
                setActiveWorkspace('catalog');
                handleGlobalSearchSelectTag(pid, catId);
              }}
            />
          </div>

          {!isDesktopApp && (
            <button
              type="button"
              data-testid="open-exe-builder-btn"
              onClick={handleOpenExeBuilder}
              title="Download Windows .EXE Compiler Package (web preview only)"
              className="hidden xl:inline-flex h-7 px-2.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] font-medium text-neutral-300 hover:text-amber-300 items-center transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Build .EXE
            </button>
          )}

          <button
            type="button"
            data-testid="open-settings-btn"
            aria-label="Open Studio Settings"
            title="Studio Settings & Themes"
            onClick={() => {
              setSettingsInitialTab(undefined);
              setSettingsOpen(true);
            }}
            className="h-7 w-7 rounded-md bg-neutral-900/70 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 hover:text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="open-shortcuts-btn"
            aria-label="Keyboard Shortcuts"
            title="Keyboard Shortcuts (?)"
            onClick={() => setShortcutsOpen(true)}
            className="h-7 w-7 rounded-md bg-neutral-900/70 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 hover:text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          {/* Native-style Desktop Window Controls */}
          <div
            role="group"
            aria-label="Window controls"
            data-testid="window-controls"
            className="hidden sm:flex items-center pl-1.5 ml-0.5 border-l border-neutral-800 gap-0.5 shrink-0"
          >
            <button
              type="button"
              aria-label="Minimize window"
              title="Minimize"
              onClick={() => {
                void tryWindowControl('minimize');
              }}
              className="h-7 w-7 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={isWindowMaximized ? 'Restore window' : 'Maximize window'}
              title={isWindowMaximized ? 'Restore' : 'Maximize'}
              onClick={() => {
                setIsWindowMaximized((m) => !m);
                void tryWindowControl('maximize');
              }}
              className="h-7 w-7 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Close window"
              title="Close"
              onClick={() => {
                void tryWindowControl('close').then((handled) => {
                  if (!handled) {
                    notifyStatus('Close window is handled by the browser tab (or rebuild LumiRaw.exe).');
                  }
                });
              }}
              className="h-7 w-7 rounded-md text-neutral-400 hover:text-white hover:bg-rose-600/85 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Hybrid Multi-Project Workspace Tabs Bar: Pinned Home Hub + Scrollable Tabs + Chrome Sticky '+' */}
      {activeWorkspace === 'catalog' && (
      <div
        data-testid="project-tabs-bar"
        className="h-9 px-2 bg-[#0F1012] flex items-end gap-1.5 shrink-0 select-none relative z-30"
      >
        {/* Continuous bottom hairline border sitting behind the active merged tab */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px border-b border-neutral-800/80 z-0"
        />

        {/* Pinned Home Hub Icon (far left, never scrolls out of view) */}
        <div className="relative z-20 flex items-center gap-1.5 h-full pb-px shrink-0">
          <button
            ref={homeBtnRef}
            type="button"
            data-testid="project-home-btn"
            aria-label="Projects Menu"
            aria-haspopup="menu"
            aria-expanded={homeMenuOpen}
            title="Projects Home (New, Open, Recent)"
            onClick={() => setHomeMenuOpen((v) => !v)}
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              homeMenuOpen
                ? 'bg-[#1B1D21] text-[var(--st-accent)] border border-neutral-700/80'
                : 'bg-transparent text-neutral-400 hover:text-neutral-100 hover:bg-[#1B1D21]/80 border border-transparent'
            }`}
          >
            <Home className="w-3.5 h-3.5" />
          </button>
          <span
            aria-hidden="true"
            className="h-4 w-px bg-neutral-800/90 shrink-0"
          />
        </div>

        <ProjectHomePopover
          open={homeMenuOpen}
          anchorRef={homeBtnRef}
          openProjects={syncedProjects}
          activeProjectId={activeProjectId}
          recentProjects={recentProjects}
          onClose={() => setHomeMenuOpen(false)}
          onNewProject={handleOpenNewProjectModal}
          onOpenSavedProject={() => void handleOpenProjectFile()}
          onSelectRecentProject={(entry) => void handleSelectRecentProject(entry)}
          onRemoveRecentProject={handleRemoveRecentProject}
        />

        {/* Scrollable Middle Project Tab Strip with Chrome-Style Sticky '+' */}
        <div
          ref={setProjectTabsScrollRef}
          data-testid="project-tabs-scroll"
          className="relative z-10 flex items-end gap-1 h-full overflow-x-auto min-w-0 flex-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {syncedProjects.map((proj, idx) => {
            const isActive = proj.id === activeProjectId;
            const isEditing = editingProjectId === proj.id;
            const dropKey = `proj:${proj.id}`;
            const isDropActive = !isActive && navDropTarget === dropKey;
            const draggedCount = isDropActive ? getActiveDraggedPhotoIds().length : 0;

            return (
              <div
                key={proj.id}
                data-testid={`project-tab-${idx}`}
                data-active={isActive ? 'true' : 'false'}
                data-drop-project-id={isActive ? undefined : proj.id}
                data-drop-active={isDropActive ? 'true' : undefined}
                onClick={() => handleSwitchProject(proj.id)}
                onContextMenu={(e) => openProjectTabContextMenu(e, proj)}
                onDoubleClick={() => {
                  setEditingProjectId(proj.id);
                  setEditingProjectName(proj.name);
                }}
                onDragOver={(e) => {
                  if (isActive) return;
                  const isFolder = hasFolderDragPayload(e.dataTransfer);
                  const isPhoto = hasPhotoDragPayload(e.dataTransfer);
                  if (!isFolder && !isPhoto) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = isFolder && e.shiftKey ? 'move' : 'copy';
                  if (navDropTarget !== dropKey) setNavDropTarget(dropKey);
                }}
                onDragLeave={(e) => {
                  const next = e.relatedTarget as Node | null;
                  if (!next || !e.currentTarget.contains(next)) {
                    setNavDropTarget((prev) => (prev === dropKey ? null : prev));
                  }
                }}
                onDrop={(e) => {
                  if (isActive) return;
                  const isFolder = hasFolderDragPayload(e.dataTransfer);
                  const isPhoto = hasPhotoDragPayload(e.dataTransfer);
                  if (!isFolder && !isPhoto) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setNavDropTarget(null);
                  if (isFolder) {
                    const folderId =
                      getActiveDraggedFolderId() ||
                      (() => {
                        try {
                          return e.dataTransfer.getData(FOLDER_DRAG_MIME) || null;
                        } catch {
                          return null;
                        }
                      })();
                    clearActiveDraggedFolderId();
                    if (folderId) {
                      handleSendFolderToProject(folderId, proj.id, e.shiftKey ? 'move' : 'copy');
                    }
                    return;
                  }
                  const ids = decodeDraggedPhotoIds(e.dataTransfer);
                  clearActiveDraggedPhotoIds();
                  if (ids.length > 0) handleDropPhotosToProject(ids, proj.id);
                }}
                className={`group px-2.5 rounded-t-md text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                  isDropActive
                    ? 'h-[30px] bg-emerald-500/20 border-t border-l border-r border-emerald-400 text-emerald-100 font-semibold'
                    : isActive
                    ? 'h-[30px] bg-[#141518] border-t border-l border-r border-neutral-800/80 border-b-0 text-white font-semibold'
                    : 'h-[28px] mb-px bg-transparent border-t border-l border-r border-transparent text-neutral-400 hover:text-neutral-200 hover:bg-[#141518]/60'
                }`}
              >
                {isEditing ? (
                  <input
                    type="text"
                    value={editingProjectName}
                    autoFocus
                    aria-label="Rename project"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setEditingProjectName(e.target.value)}
                    onBlur={() => handleCommitRenameProject(proj.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitRenameProject(proj.id);
                      if (e.key === 'Escape') setEditingProjectId(null);
                    }}
                    className="w-28 h-5 px-1 text-xs bg-neutral-950 border border-amber-500 rounded text-white focus:outline-none"
                  />
                ) : (
                  <>
                    <span
                      className="w-3.5 h-3.5 flex items-center justify-center shrink-0"
                      style={{ color: proj.color || '#A3E635' }}
                    >
                      {renderProjectIcon(proj.icon, 'w-3 h-3')}
                    </span>
                    <span className="truncate max-w-[160px]">{proj.name}</span>
                    {proj.isDirty && (
                      <span
                        title="Unsaved changes"
                        className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                      />
                    )}
                    {isDropActive && getActiveDraggedFolderId() ? (
                      <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-emerald-400 text-neutral-950 font-bold leading-none">
                        +1 folder
                      </span>
                    ) : isDropActive && draggedCount > 0 ? (
                      <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-emerald-400 text-neutral-950 font-bold leading-none">
                        +{draggedCount}
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] text-neutral-500 tabular-nums">
                        ({proj.photos.length})
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Edit project ${proj.name}`}
                      title="Project settings"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenEditProjectModal(proj.id);
                      }}
                      className="opacity-50 group-hover:opacity-100 hover:text-white text-neutral-400 p-0.5 cursor-pointer"
                    >
                      <Edit3 className="w-2.5 h-2.5" />
                    </button>
                  </>
                )}

                {syncedProjects.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Close project ${proj.name}`}
                    title="Close project tab"
                    onClick={(e) => handleDeleteProject(proj.id, e)}
                    className="opacity-50 group-hover:opacity-100 text-neutral-400 hover:text-rose-400 p-0.5 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            data-testid="new-project-btn"
            aria-label="New project"
            onClick={handleOpenNewProjectModal}
            title="New Project (Ctrl+N)"
            className={`sticky right-0 z-20 w-[28px] h-[28px] mb-px rounded-t-md flex items-center justify-center shrink-0 transition-colors cursor-pointer bg-[#0F1012] text-neutral-400 hover:text-[var(--st-accent)] hover:bg-[#1B1D21] ${
              isProjectTabsOverflowing
                ? 'border-l border-neutral-800/80 shadow-[-10px_0_14px_-6px_rgba(0,0,0,0.75)]'
                : 'rounded-md'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right: Responsive narrow-viewport search only (Open Folder & Sources moved to unified Folder Tree) */}
        <div className="relative z-10 flex items-center gap-1.5 h-full pb-px shrink-0">
          <div className="lg:hidden w-32 sm:w-40 min-w-0">
            <GlobalSearchBar
              projects={syncedProjects}
              activeProjectId={activeProjectId}
              onSelectProject={handleGlobalSearchSelectProject}
              onSelectPhoto={handleGlobalSearchSelectPhoto}
              onSelectTag={handleGlobalSearchSelectTag}
            />
          </div>
        </div>
      </div>
      )}

      {/* Real-time Non-Blocking Web Worker Import & Universal RAW Thumbnail Progress Bar */}
      {importProgress && (
        <div
          role="status"
          aria-live="polite"
          className="h-8 px-5 bg-amber-500/10 border-b border-amber-500/30 flex items-center justify-between gap-4 text-xs shrink-0"
        >
          <div className="flex items-center gap-2 text-amber-300 font-medium truncate">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>
              Extracting Previews · {importProgress.activeFilename}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-44 h-1.5 rounded-full bg-neutral-800 overflow-hidden">
              <div
                style={{
                  width: `${Math.round(
                    (importProgress.processed / Math.max(1, importProgress.total)) * 100
                  )}%`,
                }}
                className="h-full bg-amber-400 transition-all duration-100"
              />
            </div>
            <span className="font-mono text-amber-300 tabular-nums">
              {importProgress.processed} / {importProgress.total}
            </span>
            <button
              type="button"
              data-testid="cancel-extraction-btn"
              aria-label="Cancel preview extraction"
              title="Cancel preview extraction"
              onClick={() => cancelActiveExtraction(importProgress.projectId)}
              className="w-5 h-5 flex items-center justify-center rounded text-amber-300/80 hover:text-amber-100 hover:bg-amber-500/20 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Full-Window Workspace Area */}
      <main className="flex-1 min-h-0 flex overflow-hidden relative">
        {activeWorkspace === 'catalog' && (
        <>
        {/* Zone 1: Left Resizable & Collapsible Column (Catalog | Folders flush under PROJECTS bar) */}
        <div
          data-testid="left-sidebar-column"
          style={sidebarCollapsed ? undefined : { width: `${panelSizes.sidebarWidth}px` }}
          className={`flex flex-col min-h-0 h-full shrink-0 bg-[#0F1012] ${
            !isResizingSidebar ? 'st-sidebar-slide' : ''
          } ${sidebarCollapsed ? 'w-12 border-r border-neutral-800/80' : ''}`}
        >
          <CategorySidebar
            collapsed={sidebarCollapsed}
            width={panelSizes.sidebarWidth}
            quickViewsHeight={panelSizes.quickViewsHeight}
            onResizeQuickViews={handleResizeQuickViews}
            onResetQuickViewsHeight={handleResetQuickViewsHeight}
            onToggleCollapse={handleToggleSidebarCollapse}
            categories={categories}
            photos={visibleSourcePhotos}
            otherProjectsWithTags={otherProjectsWithTags}
            onCopyTagsFromProject={handleCopyTagsFromProject}
            filterMode={filterMode}
            onSelectFilterMode={setFilterMode}
            selectedCategoryIds={selectedCategoryIds}
            excludedCategoryIds={excludedCategoryIds}
            onToggleSelectCategoryFilter={handleToggleSelectCategoryFilter}
            onSelectQuickViewTag={handleSelectQuickViewTag}
            onToggleExcludeCategoryFilter={handleToggleExcludeCategoryFilter}
            onClearCategoryFilter={handleClearCategoryFilter}
            ratingFilter={ratingFilter}
            onChangeRatingFilter={setRatingFilter}
            exifFacetFilter={exifFacetFilter}
            onChangeExifFacetFilter={setExifFacetFilter}
            fileTypeFilter={fileTypeFilter}
            onChangeFileTypeFilter={setFileTypeFilter}
            onClearAllFilters={handleClearAllFilters}
            activeBank={activeBank}
            onCycleBank={handleCycleBank}
            onAddCategory={handleAddCategory}
            onRenameCategory={handleRenameCategory}
            onDeleteCategory={handleDeleteCategory}
            onReorderCategories={handleReorderCategories}
            onAssignCategoryToCurrentSelection={handleAssignCategoryFromSidebar}
            onAssignPhotosToCategory={handleAssignPhotosToCategory}
            onDropPhotosToContactSheet={handleOpenSelectionInContactSheet}
            onDropPhotosToOrganizer={handleOpenSelectionInOrganizer}
            onOpenContactSheetModal={handleOpenContactSheet}
            onOpenOrganizerModal={handleOpenOrganizer}
            onOpenExeBuilderModal={handleOpenExeBuilder}
            showExeBuilder={!isDesktopApp}
            onPurgeRejectedPhotos={handlePurgeRejectedPhotos}
            onExportSessionJson={handleExportSessionJson}
            onImportSessionJson={handleImportSessionJson}
            onCategoryContextMenu={openCategoryContextMenu}
            onQuickViewTagContextMenu={openCategoryContextMenu}
            onSidebarEmptyContextMenu={openSidebarEmptyContextMenu}
            sources={liveProjectSources}
            selectedFolderId={selectedFolderId}
            selectedFolderIds={selectedFolderIds}
            onSelectFolder={handleSelectFolderWithClearUnseen}
            onSelectFolders={handleSelectFoldersWithClearUnseen}
            onCopyFolders={(list) => void handleCopyFolders(list)}
            includeSubfolders={includeSubfolders}
            onToggleIncludeSubfolders={() => setIncludeSubfolders((v) => !v)}
            offlineSourceIds={offlineSourceIds}
            unseenSourceIds={unseenSourceIds}
            pendingNewSubfolders={pendingNewSubfolders.map((s) => s.relativePath)}
            onAcceptAllNewSubfolders={() => void handleAcceptAllNewSubfolders()}
            onChooseNewSubfolders={handleChooseNewSubfolders}
            onIgnoreNewSubfolders={handleIgnoreNewSubfolders}
            onCreateTagsFromFolders={handleCreateTagsFromFolders}
            onDropPhotosToFolder={(ids, srcId, mode) => void handleTransferPhotosToFolder(ids, srcId, mode)}
            onAddFolderSource={handleAddFolderSource}
            onAddFilesSource={handleAddFilesSource}
            onCreateVirtualFolder={handleCreateVirtualFolder}
            onRenameVirtualFolder={(id, name) => void handleRenameProjectSource(id, name)}
            onRenameFolder={(id, name) => void handleRenameProjectSource(id, name)}
            onMoveFolder={(draggedId, targetParentId) => void handleMoveFolder(draggedId, targetParentId)}
            renamingFolderId={renamingFolderId}
            onRequestRenameFolder={(id) => setRenamingFolderId(id)}
            onClearRenamingFolder={() => setRenamingFolderId(null)}
            creatingNestedUnderId={creatingNestedVirtualParentId}
            onClearCreatingNested={() => setCreatingNestedVirtualParentId(null)}
            onResyncAllSources={() => void handleResyncAllSources()}
            onRelocateSource={(id) => void handleRelocateProjectSource(id)}
            onFolderContextMenu={openFolderContextMenu}
            onFolderAreaContextMenu={openFolderAreaContextMenu}
            selectedPhotoIds={selectedPhotoIds}
            onSelectPhotoFromTree={handleSelectPhotoFromTree}
            onPhotoContextMenu={openPhotoContextMenu}
            removableSourceIds={removableSourceIds}
            activeTopTab={sidebarTopTab}
            onChangeTopTab={setSidebarTopTab}
          />
        </div>

        {/* Horizontal Resizable Border for Sidebar Width (Drag far left to auto-collapse) */}
        {!sidebarCollapsed && (
          <ResizeHandle
            direction="horizontal"
            testId="resize-sidebar-divider"
            ariaLabel="Resize left sidebar width (drag far left to collapse)"
            onDragDelta={handleResizeSidebar}
            onDragStateChange={setIsResizingSidebar}
            onReset={handleResetSidebar}
          />
        )}

        {/* Zone 2: Center Main Viewport + Flush Bottom EXIF/Selection Status Bar (aligned with sidebar footer) */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative">
          {/* Smoothly transitioning Grid / Loupe / Split dual-pane container */}
          {viewMode !== 'compare' && (
            <div
              ref={splitContainerRef}
              data-testid={viewMode === 'split' ? 'split-dual-panel' : `workspace-view-${viewMode}`}
              className="flex-1 min-h-0 min-w-0 flex flex-col lg:flex-row h-full overflow-hidden"
            >
              {/* Left Pane: Grid Toolbar + VirtualPhotoGrid */}
              <div
                ref={splitGridElRef}
                style={{
                  display: viewMode === 'loupe' ? 'none' : undefined,
                  flexBasis:
                    viewMode === 'grid'
                      ? '100%'
                      : `${panelSizes.splitLeftPercent}%`,
                }}
                aria-hidden={viewMode === 'loupe'}
                className="min-h-0 min-w-0 lg:shrink-0 h-full flex flex-col overflow-hidden bg-[#0A0C10]"
              >
                {viewMode !== 'loupe' && gridTopToolbar}
                <VirtualPhotoGrid
                  photos={filteredPhotos}
                  categories={categories}
                  projectSources={projectSources}
                  selectedIds={selectedPhotoIds}
                  focusedId={focusedPhotoId}
                  gridCols={gridCols}
                  displayMode={gridDisplayMode}
                  sortBy={gridSortBy}
                  sortDir={gridSortDir}
                  compactMode={viewMode === 'split'}
                  onColumnsChange={setGridColumns}
                  onChangeGridCols={setGridCols}
                  onChangeDisplayMode={setGridDisplayMode}
                  onChangeSort={handleChangeGridSort}
                  onSelectPhoto={handleSelectPhotoInGrid}
                  onSetSelection={handleSetGridSelection}
                  onDoubleClickPhoto={handleDoubleClickPhoto}
                  onToggleReject={handleToggleReject}
                  onDeletePhoto={handleDeletePhotosFromCatalog}
                  onRotatePhoto={handleRotatePhotoById}
                  onSetRating={handleSetRatingOnPhoto}
                  activeFilterChips={activeFilterChips}
                  onClearAllFilters={handleClearAllFilters}
                  onPhotoContextMenu={openPhotoContextMenu}
                  onGridEmptyContextMenu={openGridEmptyContextMenu}
                  onSendSelectionToRaw={handleSendSelectionToRaw}
                  onOpenSelectionInContactSheet={handleOpenGridSelectionInContactSheet}
                  onOpenSelectionInOrganizer={handleOpenGridSelectionInOrganizer}
                  onRejectSelection={handleRejectSelection}
                  onRotateSelection={handleRotateSelection}
                  onDeleteSelection={handleDeleteSelection}
                  showHoverMetadataInJustified={studioSettings.showHoverMetadataInJustified}
                  onPhotoDimensionsLoaded={handlePhotoDimensionsLoaded}
                  onVisiblePhotoIdsChange={handleVisiblePhotoIdsChange}
                  onHoverPhotoChange={setHoveredPhotoId}
                  onAddSourceFolder={handleAddFolderSource}
                  fallbackPhotos={crossFolderSearchFallback}
                  primaryEmptyNotice="No matches in current folder/filter"
                  restoreScrollTopRef={restoreGridScrollTopRef}
                  restoreScrollRequest={restoreScrollRequest}
                  onScrollTopChange={handleGridScrollTopChange}
                  onNavigateToFolder={handleNavigateToFallbackFolder}
                />
              </div>

              {/* Horizontal Draggable Border between Split Grid & Loupe */}
              {viewMode === 'split' && (
                <ResizeHandle
                  direction="horizontal"
                  testId="resize-split-divider"
                  ariaLabel="Resize Split View grid and loupe panels"
                  className="hidden lg:flex"
                  onDragDelta={handleResizeSplit}
                  onDragStateChange={setIsResizingSplit}
                  onReset={handleResetSplit}
                />
              )}

              {/* Right Pane: Interactive High-Res Zoom/Pan Loupe View */}
              <div
                ref={splitLoupeElRef}
                style={{
                  display: viewMode === 'grid' ? 'none' : undefined,
                  flexBasis:
                    viewMode === 'loupe'
                      ? '100%'
                      : `${100 - panelSizes.splitLeftPercent}%`,
                }}
                aria-hidden={viewMode === 'grid'}
                className="min-h-0 min-w-0 flex-1 h-full flex flex-col overflow-hidden"
              >
                <LoupeViewer
                  photo={loupeDisplayPhoto}
                  allVisiblePhotos={filteredPhotos}
                  projectSources={projectSources}
                  photoIndex={focusedPhotoIndex}
                  totalPhotos={filteredPhotos.length}
                  categories={categories}
                  activeBank={activeBank}
                  filmstripHeight={panelSizes.filmstripHeight}
                  isFullscreen={loupeFullscreen}
                  showEdited={loupeShowEdited}
                  compareMode={loupeCompareMode}
                  onToggleFullscreen={handleToggleLoupeFullscreen}
                  onToggleShowEdited={handleToggleLoupeShowEdited}
                  onToggleCompareMode={handleToggleLoupeCompare}
                  onResizeFilmstrip={handleResizeFilmstrip}
                  onResetFilmstripHeight={handleResetFilmstripHeight}
                  onPrevPhoto={handleNavigatePrev}
                  onNextPhoto={handleNavigateNext}
                  onSelectPhotoById={handleSelectPhotoById}
                  selectedIds={selectedPhotoIds}
                  onSelectPhoto={handleSelectPhotoInGrid}
                  onToggleCategoryOnPhoto={handleToggleCategoryOnPhotoId}
                  onToggleReject={handleToggleReject}
                  onDeletePhoto={handleDeletePhotosFromCatalog}
                  onRotatePhoto={handleRotatePhotoById}
                  onSetRating={handleSetRatingOnPhoto}
                  onTriggerQuickTagHud={handleTriggerQuickTagHud}
                  onPhotoContextMenu={openPhotoContextMenu}
                  onHoverPhotoChange={setHoveredPhotoId}
                  topBarLeftSlot={viewMode === 'loupe' ? loupeTopLeftSlot : undefined}
                  showPreviewSourceBadge={isDeveloperMode && devToolsState.showPreviewSourceBadge}
                  forceTrueRaw={isDeveloperMode && devToolsState.forceTrueRaw}
                />
              </div>
            </div>
          )}

          {viewMode === 'compare' && (
            <CompareView
              leftPhoto={
                filteredPhotos.find((p) => p.id === compareLeftId) ||
                focusedPhoto ||
                filteredPhotos[0] ||
                null
              }
              rightPhoto={
                filteredPhotos.find((p) => p.id === compareRightId) ||
                filteredPhotos[Math.min(1, Math.max(0, filteredPhotos.length - 1))] ||
                focusedPhoto ||
                null
              }
              allVisiblePhotos={filteredPhotos}
              onSetLeftPhotoId={setCompareLeftId}
              onSetRightPhotoId={setCompareRightId}
              onSwap={() => {
                setCompareLeftId(compareRightId);
                setCompareRightId(compareLeftId);
              }}
              onClose={() => setViewMode(prevViewModeBeforeCompareRef.current || 'loupe')}
              onSetRating={handleSetRatingOnPhoto}
              onToggleReject={handleToggleReject}
              onPickKeep={(photoId) => {
                setFocusedPhotoId(photoId);
                setSelectedPhotoIds(new Set([photoId]));
                setPhotos((prev) =>
                  prev.map((p) => (p.id === photoId ? { ...p, rejected: false } : p))
                );
                notifyStatus('Picked photo.');
              }}
              onHoverPhotoChange={setHoveredPhotoId}
              topBarLeftSlot={loupeTopLeftSlot}
              showPreviewSourceBadge={isDeveloperMode && devToolsState.showPreviewSourceBadge}
              forceTrueRaw={isDeveloperMode && devToolsState.forceTrueRaw}
              isFullscreen={loupeFullscreen}
              onToggleFullscreen={handleToggleLoupeFullscreen}
            />
          )}

          {/* Floating Status Notification */}
          {statusMessage && (
            <div
              role="status"
              className="absolute bottom-4 right-4 z-30 px-3.5 py-2 rounded-lg bg-neutral-900/95 border border-amber-500/40 text-xs font-medium text-amber-200 shadow-xl"
            >
              {statusMessage}
            </div>
          )}

          {/* Non-intrusive GitHub Auto-Update Toast */}
          {!updateToastDismissed &&
            (updateStatus.state === 'available' ||
              updateStatus.state === 'downloading' ||
              updateStatus.state === 'downloaded') && (
              <div
                data-testid="app-update-toast"
                className="fixed bottom-4 left-4 z-50 w-72 rounded-xl bg-[#141518]/98 border border-amber-500/45 shadow-2xl p-3 space-y-2 backdrop-blur-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-100">
                      {updateStatus.state === 'downloaded'
                        ? `Update v${updateStatus.version} Ready`
                        : updateStatus.state === 'downloading'
                        ? 'Downloading Update…'
                        : `LumiRaw v${updateStatus.version} Available`}
                    </div>
                    <div className="text-[11px] text-neutral-400 mt-0.5 leading-snug">
                      {updateStatus.message || `Current version: v${updateStatus.currentVersion}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss update notification"
                    onClick={() => setUpdateToastDismissed(true)}
                    className="p-0.5 rounded text-neutral-500 hover:text-neutral-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {updateStatus.state === 'downloading' && (
                  <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-150"
                      style={{ width: `${Math.max(2, updateStatus.progressPercent || 0)}%` }}
                    />
                  </div>
                )}
                {updateStatus.state === 'available' && (
                  <button
                    type="button"
                    onClick={handleDownloadUpdate}
                    className="w-full h-7 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    Download Update
                  </button>
                )}
                {updateStatus.state === 'downloaded' && (
                  <button
                    type="button"
                    onClick={handleInstallUpdateNow}
                    className="w-full h-7 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    Restart &amp; Install
                  </button>
                )}
              </div>
            )}
        </div>

        {/* Flush Center Workspace Status Bar (exact h-8 matching left sidebar footer) */}
        <footer
          data-testid="unified-bottom-status-bar"
          className="h-8 px-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-between gap-3 shrink-0 select-none text-[11px] text-neutral-400"
        >
          {selectedPhotoIds.size >= 2 ? (
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-testid="status-bar-selection-count"
                className="font-mono text-[11px] text-neutral-300 tabular-nums"
              >
                {selectedPhotoIds.size} photos selected
              </span>
              <button
                type="button"
                data-testid="status-bar-clear-selection"
                onClick={() => {
                  userClearedSelectionRef.current = true;
                  setSelectedPhotoIds(new Set());
                }}
                className="text-[11px] text-neutral-500 hover:text-neutral-200 underline underline-offset-2 cursor-pointer"
              >
                Clear
              </button>
            </div>
          ) : (
            <span
              data-testid="status-bar-exif-readout"
              className="font-mono text-[11px] text-neutral-400 truncate tabular-nums"
            >
              {studioSettings.showLiveExifInStatusBar !== false && hoveredPhotoId
                ? formatHoverExifReadout(photos.find((p) => p.id === hoveredPhotoId))
                : ''}
            </span>
          )}
        </footer>
        </div>

        {/* Drag & Drop Full-Screen Overlay (external OS files only) */}
        {isDraggingOver && (
          <div
            data-testid="external-file-drop-overlay"
            onClick={() => setIsDraggingOver(false)}
            className="absolute inset-0 z-50 bg-amber-500/15 border-2 border-dashed border-amber-400 flex flex-col items-center justify-center pointer-events-none"
          >
            <FolderOpen className="w-12 h-12 text-amber-400 mb-2" />
            <p className="text-base font-bold text-white">
              Drop Camera RAW (.CR3, .CR2, .ARW, .NEF, .RAF, .DNG) &amp; .JPG Files Here
            </p>
            <p className="text-xs text-neutral-300 mt-1">
              Matching basenames (e.g., IMG_4821.CR3 + IMG_4821.JPG or DSC_4821.ARW + DSC_4821.JPG) are automatically paired
            </p>
          </div>
        )}
        </>
        )}

        {/* Full-Window Workspace 2: Contact Sheet Studio (Ctrl+Shift+E) */}
        {activeWorkspace === 'contact-sheet' && (
          <ContactSheetModal
            open
            embedded
            onClose={handleCloseContactSheet}
            photos={photos}
            categories={categories}
            sources={liveProjectSources}
            selectedCategoryIds={selectedCategoryIds}
            dirHandle={dirHandle}
            lastExportDirHandle={lastExportDirHandle}
            onRememberExportDirHandle={handleRememberExportDirHandle}
            onOpenContextMenu={handleOpenContextMenuAt}
            scopedPhotoIds={contactSheetScopedPhotoIds}
            onClearScopedPhotoIds={() => setContactSheetScopedPhotoIds(null)}
            cellCrops={contactSheetCrops}
            slideOverrides={slideOverrides}
            onUpdateSlideOverrides={setSlideOverrides}
            onUpdateCellCrop={handleUpdateContactSheetCrop}
            onResetCellCrops={handleResetContactSheetCrops}
            onReplaceAllCellCrops={setContactSheetCrops}
            onRotatePhoto={handleRotatePhotoById}
            leftPanelPercent={panelSizes.contactSheetLeftPercent}
            onResizeLeftPanel={(dx, containerW) => {
              const deltaPct = (dx / Math.max(400, containerW)) * 100;
              setPanelSizes((s) => ({
                ...s,
                contactSheetLeftPercent: Math.max(
                  26,
                  Math.min(62, s.contactSheetLeftPercent + deltaPct)
                ),
              }));
            }}
            onResetLeftPanel={() =>
              setPanelSizes((s) => ({
                ...s,
                contactSheetLeftPercent: DEFAULT_PANEL_LAYOUT_SIZES.contactSheetLeftPercent,
              }))
            }
          />
        )}

        {/* Full-Window Workspace 3: Unified Export & Organize Studio (Ctrl+Shift+M / Ctrl+Shift+R) */}
        {activeWorkspace === 'export-organize' && (
          <ExportOrganizeView
            photos={photos}
            filteredPhotos={filteredPhotos}
            selectedPhotoIds={selectedPhotoIds}
            categories={categories}
            projectSources={projectSources}
            rememberExportDirectories={Boolean(studioSettings.rememberExportDirectories)}
            initialOutputFormat={exportInitialFormat}
            initialScope={exportInitialScope}
            initialFolderId={exportInitialFolderId}
            initialScopedPhotoIds={organizerScopedPhotoIds}
            lastExportDirHandle={lastExportDirHandle}
            onRememberExportDirHandle={handleRememberExportDirHandle}
            onMovePathsUpdated={handleMovePathsUpdated}
            onCompleted={(info) => void handleExportOrganizeCompleted(info)}
            onClose={handleCloseOrganizer}
            notifyStatus={notifyStatus}
          />
        )}
      </main>

      {/* Floating Rapid Hold-to-Tag HUD Overlay (Alt hold, Usage/Recency Ranked, Live Prefix Search, Alt+Shift Freeze) */}
      <HoldToTagHud
        visible={isHoldingAlt || isHudFrozen}
        frozen={isHudFrozen}
        targetPhotos={targetPhotosForTagging}
        categories={activeRapidHoldCategories}
        activeBank={activeBank}
        searchQuery={hudSearchQuery}
        onSearchQueryChange={setHudSearchQuery}
        stagedPhotoCategories={stagedPhotoCategories}
        modifiedDuringHold={modifiedDuringHold}
        autoAdvance={autoAdvance}
        placementMode={resolveRapidTagPlacement({
          viewMode,
          isFullscreen: loupeFullscreen,
          selectedCount: targetPhotosForTagging.length,
        })}
        splitGridElRef={splitGridElRef}
        splitLoupeElRef={splitLoupeElRef}
        onToggleCategory={(catId) => {
          if (isHudFrozen) {
            handleToggleStagedCategory(catId);
          } else {
            handleToggleCategoryOnSelection(catId, true);
          }
        }}
        onCommitFrozenStay={() => commitFrozenTags(false)}
        onCommitFrozenAdvance={() => commitFrozenTags(true)}
        onApplyAndNext={() => commitFrozenTags(true)}
        onCancelFrozen={cancelFrozenHud}
        onToggleFreeze={handleToggleHudFreeze}
        onOpenQuickCreateTag={handleOpenQuickCreateTag}
        onAddToRawQueue={() => handleAddPhotosToRawQueue(targetPhotosForTagging)}
        onReorderCategories={handleReorderCategories}
      />

      {/* Quick Create Tag & Auto-Assign Popup (Alt+Ctrl or "+ New Tag" in HUD) */}
      <QuickCreateTagModal
        open={quickCreateTagOpen}
        initialName={quickCreateInitialName}
        selectedCount={targetPhotosForTagging.length}
        existingCategoryCount={categories.length}
        onCreateAndAssign={handleQuickCreateAndAssignTag}
        onClose={() => setQuickCreateTagOpen(false)}
      />

      {/* Manual Face Thumbnail Crop Modal */}
      <TagAvatarCropModal
        open={Boolean(avatarCropCategoryId)}
        category={
          avatarCropCategoryId
            ? categories.find((c) => c.id === avatarCropCategoryId) || null
            : null
        }
        photos={photos}
        onSave={handleSaveCategoryAvatar}
        onClose={() => setAvatarCropCategoryId(null)}
      />



      {/* Multi-Source Project Input Manager */}
      <ProjectSourcesModal
        open={projectSourcesOpen}
        onClose={handleCloseProjectSources}
        projectName={activeProjectName}
        sources={liveProjectSources}
        totalPhotoCount={photos.length}
        visiblePhotoCount={visibleSourcePhotos.length}
        onAddFolderSource={handleAddFolderSource}
        onAddFilesSource={handleAddFilesSource}
        onReplaceWithFolder={handleReplaceWithFolderSource}
        onToggleSourceEnabled={handleToggleProjectSource}
        onRenameSource={handleRenameProjectSource}
        onResyncSource={handleResyncProjectSource}
        onRemoveSource={handleRemoveProjectSource}
      />

      {/* Keyboard Shortcuts Cheat-Sheet Modal (?) */}
      <ShortcutsModal
        open={shortcutsOpen}
        onClose={handleCloseShortcuts}
      />

      {/* Standalone Windows .EXE Compiler Package (.ZIP) Modal — Web Preview Only */}
      {!isDesktopApp && (
        <StandaloneExeModal
          open={exeBuilderOpen}
          onClose={handleCloseExeBuilder}
          categories={categories}
        />
      )}

      {/* Studio Settings & Theme Builder Modal */}
      <SettingsModal
        open={settingsOpen}
        initialTab={settingsInitialTab}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsInitialTab(undefined);
        }}
        settings={studioSettings}
        customThemes={customThemes}
        onUpdateSettings={handleUpdateSettings}
        onResetSettings={handleResetSettings}
        onSaveCustomTheme={handleSaveCustomTheme}
        onDeleteCustomTheme={handleDeleteCustomTheme}
        onExportSessionJson={handleExportSessionJson}
        onImportSessionJson={handleImportSessionJson}
        updateStatus={updateStatus}
        onCheckForUpdates={handleCheckForUpdates}
        onDownloadUpdate={handleDownloadUpdate}
        onInstallUpdate={handleInstallUpdateNow}
        defaultProjectsDirFallback={defaultProjectsDirFallback}
        isDeveloperMode={isDeveloperMode}
        devToolsState={devToolsState}
        onUpdateDevTools={handleUpdateDevTools}
      />

      {/* Hidden Developer Mode Passcode Modal (Ctrl+Shift+D) */}
      <DeveloperPasscodeModal
        open={devPasscodeOpen}
        onClose={() => setDevPasscodeOpen(false)}
        onUnlocked={() => {
          setDevPasscodeOpen(false);
          setIsDeveloperMode(true);
          setSettingsInitialTab('developer');
          setSettingsOpen(true);
        }}
      />

      {/* Floating Developer Performance & Memory HUD */}
      <DevPerformanceHud visible={isDeveloperMode && devToolsState.showPerfHud} />

      {/* Subfolder Discovery Modal */}
      <SubfolderPickerModal
        open={Boolean(subfolderPrompt)}
        rootFolderName={subfolderPrompt?.rootFolderName || ''}
        rootPhotoCount={subfolderPrompt?.rootEntries.length || 0}
        subfolders={subfolderPrompt?.subfolders || []}
        mode={subfolderPrompt?.intent.mode === 'resync' ? 'resync' : 'import'}
        onConfirm={handleConfirmSubfolderImport}
        onCancel={() => setSubfolderPrompt(null)}
      />

      {/* Unified New / Edit Project Modal (.lumiraw) */}
      <ProjectModal
        open={projectModalState.open}
        mode={projectModalState.mode}
        project={
          projectModalState.projectId
            ? syncedProjects.find((p) => p.id === projectModalState.projectId) || null
            : null
        }
        defaultName={`Project ${syncedProjects.length + 1}`}
        defaultProjectsDir={(studioSettings.defaultProjectsDir || '').trim() || defaultProjectsDirFallback}
        onClose={() => setProjectModalState((s) => ({ ...s, open: false }))}
        onSubmit={(values) => {
          if (projectModalState.mode === 'edit' && projectModalState.projectId) {
            setProjects((prev) =>
              prev.map((p) =>
                p.id === projectModalState.projectId
                  ? {
                      ...p,
                      name: values.name,
                      description: values.description,
                      color: values.color,
                      icon: values.icon,
                      saveDir: values.saveDir,
                      isDirty: true,
                      updatedAt: Date.now(),
                    }
                  : p
              )
            );
            notifyStatus(`Updated project "${values.name}".`);
          } else {
            handleCreateNewProject(values);
          }
        }}
        onSaveNow={() => {
          if (projectModalState.projectId) {
            void handleSaveProjectToDisk(projectModalState.projectId);
          }
        }}
        onSaveAs={() => {
          if (projectModalState.projectId) {
            void handleSaveProjectToDisk(projectModalState.projectId, { promptForPath: true });
          }
        }}
        onAddFolderSource={handleAddFolderSource}
        onAddFilesSource={handleAddFilesSource}
        onToggleSource={handleToggleProjectSource}
        onRemoveSource={handleRemoveProjectSource}
      />

      {/* Unsaved Changes Confirmation Dialog */}
      <UnsavedChangesModal
        open={Boolean(unsavedDialog?.open)}
        title={unsavedDialog?.title || 'Unsaved changes'}
        description={unsavedDialog?.description || ''}
        onCancel={() => setUnsavedDialog(null)}
        onDontSave={() => {
          const dlg = unsavedDialog;
          setUnsavedDialog(null);
          if (!dlg) return;
          if (dlg.kind === 'close-tab' && dlg.projectId) {
            closeProjectTabImmediate(dlg.projectId);
          } else if (dlg.kind === 'quit-app') {
            logInfo('window', "UnsavedChangesModal Don't Save — flushing session then confirming close");
            cancelActiveExtraction();
            void flushSessionWithTimeout(flushSessionNow(), 1000, false).then(() => {
              void getLumiNative()?.window.confirmClose();
            });
          }
        }}
        onSave={async () => {
          const dlg = unsavedDialog;
          if (!dlg) return;
          if (dlg.kind === 'close-tab' && dlg.projectId) {
            const saved = await handleSaveProjectToDisk(dlg.projectId);
            if (saved) {
              setUnsavedDialog(null);
              closeProjectTabImmediate(dlg.projectId);
            }
          } else if (dlg.kind === 'quit-app') {
            const dirty = projectsRef.current.filter((p) => p.isDirty);
            for (const p of dirty) {
              const saved = await handleSaveProjectToDisk(p.id);
              if (!saved) return;
            }
            setUnsavedDialog(null);
            logInfo('window', 'UnsavedChangesModal Save complete — flushing session then confirming close');
            cancelActiveExtraction();
            await flushSessionWithTimeout(flushSessionNow(), 1000, false);
            void getLumiNative()?.window.confirmClose();
          }
        }}
      />

      {/* Global Right-Click Context Menu Portal */}
      <ContextMenu menu={contextMenu} onClose={handleCloseContextMenu} />
    </div>
  );
}
