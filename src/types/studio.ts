export interface CategoryAvatarCrop {
  /** Normalized horizontal center (0..1) inside the source photo */
  cx: number;
  /** Normalized vertical center (0..1) inside the source photo */
  cy: number;
  /** Zoom multiplier (1.0..5.0) relative to square crop */
  zoom: number;
  /** Source photo ID used for this avatar */
  photoId: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  /** Number of times user opened/filtered this tag (used for Quick Views smart ranking) */
  viewCount?: number;
  /** Last timestamp user opened/filtered this tag */
  lastViewedAt?: number;
  /** Number of times user actively applied this tag to photos (used for Rapid Hold smart ranking) */
  usageCount?: number;
  /** Last timestamp user actively applied this tag to photos (used to float recent tags to the top of Rapid Hold) */
  lastUsedAt?: number;
  /** Cached square data URL avatar (auto-detected face crop or manual pan/zoom crop) */
  avatarUrl?: string;
  /** True when user explicitly set/cropped this avatar so auto-detection won't overwrite it */
  avatarManual?: boolean;
  /** Saved crop coordinates for re-editing in the Set / Crop Face Thumbnail modal */
  avatarCrop?: CategoryAvatarCrop;
}

export type TagSortBy = 'manual' | 'name' | 'createdAt' | 'count';
export type TagSortDir = 'asc' | 'desc';

export interface PanelLayoutSizes {
  sidebarWidth: number;
  quickViewsHeight: number;
  splitLeftPercent: number;
  filmstripHeight: number;
  contactSheetLeftPercent: number;
}

export type FileFormatType = 'RAW' | 'NEF' | 'JPG' | 'RAW+JPG';

export interface ExifSummary {
  camera: string;
  lens: string;
  focalLength: string;
  aperture: string;
  shutterSpeed: string;
  iso: number;
  dimensions: string;
}

export interface XmpCropRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  angleDeg: number;
  hasCrop: boolean;
  hasCustomCrop: boolean;
}

export interface XmpAdjustments {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  clarity: number;
  vibrance: number;
  saturation: number;
  temperature?: number;
  tint?: number;
  grayscale: boolean;
  hasSettings: boolean;
}

export interface PhotoAsset {
  id: string;
  basename: string;
  displayFilename: string;
  nefFilename?: string;
  jpgFilename?: string;
  /** Specific RAW extension such as CR3, CR2, ARW, NEF, RAF, DNG, ORF, RW2, PEF */
  rawExtension?: string;
  format: FileFormatType;
  nefFile?: File;
  jpgFile?: File;
  /** Real absolute on-disk file path (populated in Electron desktop app) */
  filePath?: string;
  /** Real absolute on-disk RAW file path (populated in Electron desktop app) */
  nefPath?: string;
  /** Real absolute on-disk JPEG file path (populated in Electron desktop app) */
  jpgPath?: string;
  /** Real absolute on-disk rendered edit path (populated in Electron desktop app) */
  editedPath?: string;
  /** Path relative to owning source root folder (e.g. "Day 1/DSC_1234.NEF" or "DSC_1234.NEF") */
  relativePath?: string;
  /** Natural image dimensions (captured from EXIF/embedded JPEG or img onLoad) */
  width?: number;
  height?: number;
  /** Cached unrotated width/height aspect ratio for Justified layout */
  aspectRatio?: number;
  nefHandle?: any; // FileSystemFileHandle
  jpgHandle?: any; // FileSystemFileHandle
  thumbBlob?: Blob;
  fullBlob?: Blob;
  fileSize: number;
  lastModified: number;
  thumbnailUrl: string;
  fullResUrl?: string;
  categoryIds: string[];
  rejected: boolean;
  rating: number;
  /** Clockwise rotation in degrees: 0, 90, 180, or 270 */
  rotation?: number;
  /** Verified EXIF orientation tag (1..8) from file header */
  exifOrientation?: number;
  /** Internal orientation migration schema version (v2 = image-orientation: from-image standardized) */
  orientationSchemaVersion?: number;
  /** Transient flag set on legacy restored photos so auto-heal refreshes stale thumbnails & EXIF orientation */
  needsOrientationRefresh?: boolean;
  exif: ExifSummary;
  extractedJpegSize?: number;
  isSample?: boolean;
  sampleSeed?: number;
  /** Deterministic file-bound identity (basename|ext|fileSize|dateOrMtime) surviving folder moves */
  fileFingerprint?: string;
  /** Optional EXIF DateTimeOriginal string used inside fileFingerprint when available */
  exifDateTimeOriginal?: string;
  /** Owning input source ID inside a multi-source project */
  sourceId?: string;
  /** Display label of the owning input source (folder or batch name) */
  sourceLabel?: string;
  /** IDs of virtual folders this photo is assigned to (metadata-only, zero disk I/O) */
  virtualFolderIds?: string[];
  /** True when an accompanying Adobe Camera Raw / Lightroom .xmp sidecar was detected */
  hasXmpSidecar?: boolean;
  /** Last modified timestamp of the .xmp sidecar file */
  xmpModifiedAt?: number;
  /** Filename of the paired .xmp sidecar */
  xmpFileName?: string;
  /** Parsed crop & straighten angle from .xmp sidecar */
  xmpCrop?: XmpCropRect;
  /** Parsed tonal/color adjustments from .xmp sidecar */
  xmpAdjustments?: XmpAdjustments;
  /** Best-effort real-time CSS filter approximating XMP tonal/color edits */
  xmpCssFilter?: string;
  /** Paired rendered edit file (e.g. DSC_1234-Edit.jpg) */
  editedFileName?: string;
  /** Preview URL for a paired rendered edit file */
  editedPreviewUrl?: string;
  /** File object for paired rendered edit (when available) */
  editedFile?: File;
  /** True when a paired rendered edit image exists */
  hasRenderedEdit?: boolean;
  /** True when photo has either a rendered edit or an .xmp sidecar with edits/crop */
  isEdited?: boolean;
}

export interface ProjectSource {
  id: string;
  name: string;
  kind: 'folder' | 'files' | 'sample' | 'virtual';
  dirHandle?: any | null;
  enabled: boolean;
  photoCount: number;
  addedAt: number;
  lastSyncedAt?: number;
  /** When this source is a discovered or manually linked subfolder, points to the parent source ID */
  parentSourceId?: string;
  /** Relative subfolder path inside the parent folder (e.g. "Day 1/Portraits") */
  relativePath?: string;
  /** Real absolute on-disk folder path (Electron desktop app) */
  diskPath?: string;
  /** Canonical absolute root disk path (alias persisted alongside diskPath for rehydration) */
  rootPath?: string;
  /** True when the user explicitly renamed this disk folder (renders label in accent color) */
  isRenamed?: boolean;
}

export interface ContactSheetCellCrop {
  /** Zoom factor inside the grid cell (1.0 to 5.0) */
  zoom: number;
  /** Horizontal pan offset as a fraction of cell width (-1.5 to 1.5) */
  panX: number;
  /** Vertical pan offset as a fraction of cell height (-1.5 to 1.5) */
  panY: number;
}

export type FilterMode = 'all' | 'untagged' | 'tagged' | 'edited' | 'rejected';
export type FormatFilter = 'ALL' | 'RAW' | 'NEF' | 'JPG' | 'RAW+JPG';
export type FileTypeFilter =
  | { kind: 'all' }
  | { kind: 'jpeg' }
  | { kind: 'raw'; ext?: string };
export type ViewMode = 'grid' | 'loupe' | 'split' | 'compare';
export type LoupeFitMode = 'fit' | 'fill' | 'actual';
export type GridDisplayMode = 'grid' | 'justified' | 'list';
export type GridSortBy =
  | 'filename'
  | 'date'
  | 'tag'
  | 'rating'
  | 'camera'
  | 'focalLength'
  | 'iso'
  | 'shutterSpeed'
  | 'aperture';
export type GridSortDir = 'asc' | 'desc';
export type ExifFacetKey = 'camera' | 'focalLength' | 'iso' | 'shutterSpeed' | 'aperture';
export type ExifFacetFilter =
  | { key: ExifFacetKey; value: string }
  | null;
export type RatingFilter =
  | { stars: number; mode: 'eq' | 'gte' }
  | 'unrated'
  | null;
export type GlobalSearchFilter = 'all' | 'projects' | 'photos' | 'tags';

export type AspectRatioPresetId =
  | '4:5'
  | '5:4'
  | '1:1'
  | '16:9'
  | '9:16'
  | 'A4'
  | 'custom';

export interface AspectRatioPreset {
  id: AspectRatioPresetId;
  label: string;
  subtitle: string;
  width: number;
  height: number;
}

export type GridPresetId =
  | '1x2'
  | '2x1'
  | '2x2'
  | '2x3'
  | '3x2'
  | '3x3'
  | '3x4'
  | '4x3'
  | '4x4'
  | 'custom';

export interface GridPreset {
  id: GridPresetId;
  label: string;
  cols: number;
  rows: number;
  perSheet: number;
}

export type FitMode = 'contain' | 'cover';
export type FilenameOverlayStyle = 'outline' | 'blur';
export type WatermarkPosition = 'tiled' | 'per-cell-center' | 'center' | 'bottom-right';

export interface ContactSheetWatermarkConfig {
  enabled: boolean;
  text: string;
  outline: boolean;
  fontFamily: string;
  /** Opacity percentage (5..100) */
  opacity: number;
  position: WatermarkPosition;
  /** Proportional size multiplier (0.5..2.0, default 1.0) */
  sizeScale: number;
}

export interface ExportResolutionStep {
  id: string;
  label: string;
  shortLabel: string;
  /** Target short-edge pixel dimension for standard aspect ratios (keeps exact ratio) */
  shortEdge: number;
  /** Maximum allowed long-edge dimension so extreme ratios stay reasonable */
  maxLongEdge: number;
}
export type OrganizerMode = 'smart' | 'move' | 'copy';
export type OrganizerRenameMode = 'prefix' | 'replace';

export interface OrganizerTagConfig {
  categoryId: string;
  enabled: boolean;
  mode: 'move' | 'copy';
  customName?: string;
}

export interface OrganizerPlanOptions {
  tagConfigs?: Record<string, OrganizerTagConfig>;
  enableFolderTransfer?: boolean;
  enableRename?: boolean;
  renameMode?: OrganizerRenameMode;
}

export interface OrganizerTargetOutput {
  categoryId: string;
  categoryName: string;
  /** Target subfolder name when enableFolderTransfer is true, or null when renaming in-place */
  folderName: string | null;
  outputFilename: string;
  mode: 'move' | 'copy';
}

export interface ContactSheetSlideOverride {
  aspectPreset?: AspectRatioPreset;
  gridPreset?: GridPreset;
  fitMode?: FitMode;
  /** Custom ordered photo IDs on this slide (from Shift+Drag swap or per-slide × removal) */
  photoIds?: string[];
  /** When true, rows pack tightly so odd photo counts (like 5 or 7) have zero empty black slots */
  autoPackRows?: boolean;
}

export interface ContactSheetPage {
  slideKey: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  pageNumber: number;
  totalPages: number;
  photos: PhotoAsset[];
  outputFilename: string;
  aspectPreset?: AspectRatioPreset;
  gridPreset?: GridPreset;
  fitMode?: FitMode;
  autoPackRows?: boolean;
}

export interface OrganizerFileTask {
  photoId: string;
  basename: string;
  sourceFilename: string;
  fileType: 'NEF' | 'JPG';
  fileObj?: File;
  fileHandle?: any;
  targetFolders: string[];
  moveFolders: string[];
  copyOnlyFolders: string[];
  outputs: OrganizerTargetOutput[];
  mode: OrganizerMode;
  deleteOriginalAfterCopies: boolean;
  byteSize: number;
}

export interface StudioProject {
  id: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  saveDir?: string;
  projectFilePath?: string;
  lastSavedAt?: number;
  isDirty?: boolean;
  folderName: string;
  dirHandle?: any | null;
  /** Manageable list of input sources (folders, file batches, or sample catalog) */
  sources?: ProjectSource[];
  categories: Category[];
  photos: PhotoAsset[];
  contactSheetCrops: Record<string, ContactSheetCellCrop>;
  slideOverrides?: Record<string, ContactSheetSlideOverride>;
  selectedCategoryIds: string[];
  excludedCategoryIds: string[];
  filterMode: FilterMode;
  viewMode: ViewMode;
  thumbnailSize?: number;
  /** Relative subfolder paths rejected by the user during smart Resync so they are not prompted again */
  rejectedSubfolders?: string[];
  /** Canonical paths / fingerprints of photos explicitly excluded from Resync */
  rejectedPhotoKeys?: string[];
  /** File-fingerprint-keyed metadata so tags/ratings survive folder moves and cross-project transfers */
  tagBindings?: Record<string, { categoryIds: string[]; rating?: number; rejected?: boolean }>;
  focusedPhotoId: string | null;
  orientationSchemaVersion?: number;
  createdAt: number;
  updatedAt: number;
}

export interface LumiRawProjectFile {
  format: 'lumiraw-project';
  version: 1;
  savedAt: string;
  project: {
    id: string;
    name: string;
    description?: string;
    color?: string;
    icon?: string;
    saveDir?: string;
    folderName: string;
    createdAt: number;
    updatedAt: number;
    thumbnailSize?: number;
    filterMode?: FilterMode;
    excludedCategoryIds?: string[];
    rejectedSubfolders?: string[];
    orientationSchemaVersion?: number;
    /** File-fingerprint-keyed tag/rating/rejected metadata so tags survive moves & re-indexing */
    tagBindings?: Record<string, { categoryIds: string[]; rating?: number; rejected?: boolean }>;
  };
  sources: Array<{
    id: string;
    name: string;
    kind: 'folder' | 'files' | 'sample' | 'virtual';
    enabled: boolean;
    photoCount: number;
    addedAt: number;
    parentSourceId?: string;
    relativePath?: string;
    diskPath?: string;
    rootPath?: string;
    isRenamed?: boolean;
  }>;
  categories: Category[];
  contactSheetCrops: Record<string, ContactSheetCellCrop>;
  slideOverrides?: Record<string, ContactSheetSlideOverride>;
  photos: Record<
    string,
    {
      displayFilename?: string;
      relativePath?: string;
      filePath?: string;
      nefPath?: string;
      jpgPath?: string;
      editedPath?: string;
      virtualFolderIds?: string[];
      categoryIds: string[];
      rejected: boolean;
      rating: number;
      rotation?: number;
      exifOrientation?: number;
      orientationSchemaVersion?: number;
    }
  >;
}

export interface SessionPersistenceData {
  version: number;
  projectId?: string;
  projectName?: string;
  folderName: string;
  savedAt: string;
  categories: Category[];
  contactSheetCrops?: Record<string, ContactSheetCellCrop>;
  slideOverrides?: Record<string, ContactSheetSlideOverride>;
  excludedCategoryIds?: string[];
  assignments: Record<
    string,
    {
      categoryIds: string[];
      rejected: boolean;
      rating: number;
      rotation?: number;
    }
  >;
}

export type RawConversionMode = 'embedded_auto' | 'raw_linear' | 'raw_ahd';
export type RawQueueItemStatus = 'pending' | 'converting' | 'done' | 'error';

export interface RawQueueItem {
  /** Stable deduplication key (e.g. `catalog:<photoId>` or `disk:<name>:<size>:<lastModified>`) */
  id: string;
  filename: string;
  sourceLabel: string;
  sourceKind: 'catalog' | 'other_project' | 'local_file' | 'local_handle';
  fileSize: number;
  lastModified: number;
  thumbnailUrl?: string;
  photoId?: string;
  projectId?: string;
  fileObj?: File;
  fileHandle?: any;
  fallbackBlob?: Blob;
  status: RawQueueItemStatus;
  outputFilename?: string;
  outputDims?: string;
  outputSize?: number;
  outputMethod?: string;
  errorMessage?: string;
}

export type ThemeMode = 'dark' | 'light';

export type PresetThemeId =
  | 'dark-lime'
  | 'dark-orange'
  | 'dark-blue'
  | 'dark-gray'
  | 'neutral-dark'
  | 'navy-cyan'
  | 'navy-green'
  | 'light-ice-blue'
  | 'light-orange'
  | 'light-gray'
  | 'light-green';

export type WorkspaceId =
  | 'catalog'
  | 'contact-sheet'
  | 'export-organize';

export interface CustomThemeDefinition {
  id: string;
  name: string;
  primaryHex: string;
  secondaryHex: string;
  createdAt: number;
}

export interface StudioThemePreset {
  id: PresetThemeId;
  name: string;
  mode: ThemeMode;
  primaryHex: string;
  secondaryHex: string;
  description: string;
}

export type FontRoleId = 'brand' | 'sans' | 'mono';

export interface StudioFontSettings {
  /** Font family exclusively for the LumiRaw brand wordmark (--font-brand, italic 600) */
  brand: string;
  /** Font family for UI body text, sidebar, buttons, tabs, and workspace/modal headings (--font-sans) */
  sans: string;
  /** Font family for filenames, counters, shortcuts, badges, and EXIF readouts (--font-mono, tabular-nums) */
  mono: string;
}

export type ExternalEditorId = 'photoshop' | 'lightroom';

export interface ExternalEditorConfig {
  id: ExternalEditorId;
  name: string;
  executablePath: string;
  detected: boolean;
  source?: 'auto' | 'manual' | 'none';
  lastScannedAt?: number;
}

export interface CustomExternalEditor {
  id: string;
  name: string;
  executablePath: string;
}

export interface StudioSettings {
  /** Active theme ID (preset ID or custom theme ID) */
  themeId: string;
  /** Default auto-advance behavior when opening the app */
  defaultAutoAdvance: boolean;
  /** Ask for confirmation before deleting rejected/selected photos in bulk */
  confirmBeforeBulkDelete: boolean;
  /** Auto-save .lumiraw project changes automatically in the desktop app */
  autoSaveProject?: boolean;
  /** Check GitHub Releases for app updates on launch */
  autoCheckUpdatesOnLaunch?: boolean;
  /** Silently install downloaded updates when closing/restarting the app */
  silentInstallUpdatesOnRestart?: boolean;
  /** Enable smooth GPU-accelerated UI animations and transitions */
  enableUiAnimations?: boolean;
  /** Show live hover EXIF readout in the bottom status bar */
  showLiveExifInStatusBar?: boolean;
  /** Include nested subfolders when filtering in the Folders tree by default */
  defaultIncludeSubfolders?: boolean;
  /** Max simultaneous RAW preview extraction workers */
  rawPreviewConcurrency?: 'auto' | 2 | 4;
  /** Default grid display mode */
  defaultGridDisplayMode: GridDisplayMode;
  /** Default grid sort field */
  defaultGridSortBy: GridSortBy;
  /** Default grid sort direction */
  defaultGridSortDir: GridSortDir;
  /** Default grid column count (1-10) */
  defaultGridCols: number;
  /** Remember last chosen folder directory across exports */
  rememberExportDirectories: boolean;
  /** Quick export behavior when a photo is RAW+JPG */
  quickExportRawPairMode: 'both' | 'jpg_only' | 'raw_only';
  /** Copy behavior on Ctrl+C */
  copyIncludesFilenamesText: boolean;
  /** Show extra metadata overlay on hover in Justified view */
  showHoverMetadataInJustified: boolean;
  /** Prompt to discover and import subfolders when selecting a folder */
  promptSubfolderDiscovery: boolean;
  /** Open the New Project details dialog when creating a new project (default false = create & open tab immediately) */
  promptNewProjectModal?: boolean;
  /** Default directory for auto-saving new .lumiraw project files (Electron) */
  defaultProjectsDir?: string;
  /** Optional custom typography configuration (Beta) */
  fonts?: StudioFontSettings;
  /** Configured external photo editors (Photoshop, Lightroom) */
  externalEditors?: Record<ExternalEditorId, ExternalEditorConfig>;
  /** User-added custom external photo editors */
  customEditors?: CustomExternalEditor[];
}

export interface DiscoveredSubfolder {
  relativePath: string;
  name: string;
  depth: number;
  photoCount: number;
  dirHandle?: any | null;
  diskPath?: string;
  files?: File[];
  entries?: Array<{
    name: string;
    size: number;
    lastModified: number;
    file?: File;
    diskPath?: string;
    handle?: any;
  }>;
  nativeEntries?: Array<{
    name: string;
    size: number;
    lastModified: number;
    diskPath: string;
  }>;
  /** True when this subfolder was previously excluded/rejected during an earlier Resync */
  isPreviouslyRejected?: boolean;
}
