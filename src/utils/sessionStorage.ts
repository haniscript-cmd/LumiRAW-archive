import {
  Category,
  ContactSheetCellCrop,
  ContactSheetSlideOverride,
  FilterMode,
  PanelLayoutSizes,
  PhotoAsset,
  SessionPersistenceData,
  StudioProject,
  ViewMode,
} from '../types/studio';
import { renderStudioFrameDataUrl } from './sampleStudioGenerator';
import { normalizeDiskPath, normalizeRelativePath, rehydrateProjectPaths } from './pathRehydration';
import {
  CURRENT_ORIENTATION_SCHEMA_VERSION,
  markLegacyOrientationPhotos,
  repairCorruptedRawFilenames,
} from './orientationMigration';
import { deduplicatePhotos } from './projectSources';

const STORAGE_PREFIX = 'luminance_raw_session_v2_';
const ACTIVE_SESSION_KEY = 'luminance_raw_active_meta_v2';
const PROJECTS_META_KEY = 'luminance_raw_projects_meta_v3';
const PANEL_LAYOUT_KEY = 'luminance_raw_panel_layout_v1';
const IDB_NAME = 'LuminanceStudioAutoSaveDB';
const IDB_VERSION = 2;
const IDB_STORE = 'studio_session';
const IDB_BLOBS_STORE = 'studio_photo_blobs';

export const DEFAULT_PANEL_LAYOUT_SIZES: PanelLayoutSizes = {
  sidebarWidth: 288,
  quickViewsHeight: 220,
  splitLeftPercent: 42,
  filmstripHeight: 68,
  contactSheetLeftPercent: 41,
};

export function loadPanelLayoutSizes(): PanelLayoutSizes {
  try {
    const raw = localStorage.getItem(PANEL_LAYOUT_KEY);
    if (!raw) return { ...DEFAULT_PANEL_LAYOUT_SIZES };
    const parsed = JSON.parse(raw);
    return {
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number'
          ? Math.max(210, Math.min(520, parsed.sidebarWidth))
          : DEFAULT_PANEL_LAYOUT_SIZES.sidebarWidth,
      quickViewsHeight:
        typeof parsed.quickViewsHeight === 'number'
          ? Math.max(110, Math.min(460, parsed.quickViewsHeight))
          : DEFAULT_PANEL_LAYOUT_SIZES.quickViewsHeight,
      splitLeftPercent:
        typeof parsed.splitLeftPercent === 'number'
          ? Math.max(22, Math.min(78, parsed.splitLeftPercent))
          : DEFAULT_PANEL_LAYOUT_SIZES.splitLeftPercent,
      filmstripHeight:
        typeof parsed.filmstripHeight === 'number'
          ? Math.max(52, Math.min(200, parsed.filmstripHeight))
          : DEFAULT_PANEL_LAYOUT_SIZES.filmstripHeight,
      contactSheetLeftPercent:
        typeof parsed.contactSheetLeftPercent === 'number'
          ? Math.max(26, Math.min(62, parsed.contactSheetLeftPercent))
          : DEFAULT_PANEL_LAYOUT_SIZES.contactSheetLeftPercent,
    };
  } catch {
    return { ...DEFAULT_PANEL_LAYOUT_SIZES };
  }
}

export function savePanelLayoutSizes(sizes: PanelLayoutSizes): void {
  try {
    localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify(sizes));
  } catch {
    // Ignore storage quota warnings
  }
}

// Track which photo IDs already have their binary blobs persisted in IDB_BLOBS_STORE
// so tagging/rotating photos is instantaneous (<2ms) while 100% of photo blobs remain saved in IndexedDB.
const persistedBlobPhotoIds = new Set<string>();
// Cache object URLs by photo ID so switching projects or re-hydrating never duplicates blob URLs
const hydratedUrlCache = new Map<string, { thumbUrl: string; fullUrl: string }>();

export interface FullPersistedStudioState {
  folderName: string;
  dirHandle?: any | null;
  categories: Category[];
  photos: PhotoAsset[];
  contactSheetCrops: Record<string, ContactSheetCellCrop>;
  slideOverrides?: Record<string, ContactSheetSlideOverride>;
  viewMode: ViewMode;
  filterMode: FilterMode;
  selectedCategoryIds: string[];
  excludedCategoryIds?: string[];
  focusedPhotoId: string | null;
  autoAdvance: boolean;
  thumbnailSize: number;
  projects?: StudioProject[];
  activeProjectId?: string;
  savedAt: number;
}

export function buildSessionPayload(
  folderName: string,
  categories: Category[],
  photos: PhotoAsset[],
  contactSheetCrops?: Record<string, ContactSheetCellCrop>,
  slideOverrides?: Record<string, ContactSheetSlideOverride>,
  excludedCategoryIds?: string[]
): SessionPersistenceData {
  const assignments: SessionPersistenceData['assignments'] = {};
  for (const p of photos) {
    if (p.categoryIds.length > 0 || p.rejected || p.rating > 0 || (p.rotation || 0) !== 0) {
      assignments[p.basename] = {
        categoryIds: p.categoryIds,
        rejected: p.rejected,
        rating: p.rating,
        rotation: p.rotation || 0,
      };
    }
  }

  return {
    version: 3,
    folderName,
    savedAt: new Date().toISOString(),
    categories,
    contactSheetCrops,
    slideOverrides,
    excludedCategoryIds,
    assignments,
  };
}

export function saveSessionToLocal(
  folderName: string,
  categories: Category[],
  photos: PhotoAsset[],
  contactSheetCrops?: Record<string, ContactSheetCellCrop>,
  slideOverrides?: Record<string, ContactSheetSlideOverride>,
  excludedCategoryIds?: string[]
): SessionPersistenceData {
  const payload = buildSessionPayload(
    folderName,
    categories,
    photos,
    contactSheetCrops,
    slideOverrides,
    excludedCategoryIds
  );
  try {
    const key = `${STORAGE_PREFIX}${folderName.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const serialized = JSON.stringify(payload);
    localStorage.setItem(key, serialized);
    localStorage.setItem(ACTIVE_SESSION_KEY, serialized);
  } catch {
    // Ignore storage quota warnings
  }
  return payload;
}

/**
 * Saves lightweight metadata for all projects to localStorage so project tabs and catalogs
 * are immediately backed up as a lightweight JSON structure on every change.
 */
export function saveLightweightProjectsMetaToLocal(
  projects: StudioProject[],
  activeProjectId: string
): void {
  try {
    const lightweight = {
      version: 3,
      activeProjectId,
      savedAt: Date.now(),
      projects: projects.map((proj) => ({
        id: proj.id,
        name: proj.name,
        folderName: proj.folderName,
        categories: proj.categories,
        contactSheetCrops: proj.contactSheetCrops,
        slideOverrides: proj.slideOverrides || {},
        selectedCategoryIds: proj.selectedCategoryIds,
        excludedCategoryIds: proj.excludedCategoryIds || [],
        rejectedSubfolders: proj.rejectedSubfolders || [],
        rejectedPhotoKeys: proj.rejectedPhotoKeys || [],
        ...(proj.tagBindings ? { tagBindings: proj.tagBindings } : {}),
        filterMode: proj.filterMode,
        viewMode: proj.viewMode,
        thumbnailSize: proj.thumbnailSize,
        focusedPhotoId: proj.focusedPhotoId,
        createdAt: proj.createdAt,
        updatedAt: proj.updatedAt,
        sources: Array.isArray(proj.sources)
          ? proj.sources.map((s) => {
              const root = normalizeDiskPath(s.rootPath || s.diskPath);
              return {
                id: s.id,
                name: s.name,
                kind: s.kind,
                enabled: s.enabled,
                photoCount: s.photoCount,
                addedAt: s.addedAt,
                lastSyncedAt: s.lastSyncedAt,
                parentSourceId: s.parentSourceId,
                relativePath: s.relativePath,
                ...(root ? { diskPath: root, rootPath: root } : {}),
                ...(s.isRenamed ? { isRenamed: true } : {}),
              };
            })
          : undefined,
        photos: proj.photos.map((p) => ({
          id: p.id,
          basename: p.basename,
          displayFilename: p.displayFilename,
          nefFilename: p.nefFilename,
          jpgFilename: p.jpgFilename,
          rawExtension: p.rawExtension,
          format: p.format,
          ...(p.filePath ? { filePath: normalizeDiskPath(p.filePath) } : {}),
          ...(p.nefPath ? { nefPath: normalizeDiskPath(p.nefPath) } : {}),
          ...(p.jpgPath ? { jpgPath: normalizeDiskPath(p.jpgPath) } : {}),
          ...(p.editedPath ? { editedPath: normalizeDiskPath(p.editedPath) } : {}),
          ...(p.relativePath ? { relativePath: normalizeRelativePath(p.relativePath) } : {}),
          ...(p.sourceId ? { sourceId: p.sourceId } : {}),
          ...(p.sourceLabel ? { sourceLabel: p.sourceLabel } : {}),
          ...(p.virtualFolderIds && p.virtualFolderIds.length > 0
            ? { virtualFolderIds: [...p.virtualFolderIds] }
            : {}),
          ...(p.fileFingerprint ? { fileFingerprint: p.fileFingerprint } : {}),
          ...(p.exifDateTimeOriginal ? { exifDateTimeOriginal: p.exifDateTimeOriginal } : {}),
          fileSize: p.fileSize,
          lastModified: p.lastModified,
          categoryIds: p.categoryIds,
          rejected: p.rejected,
          rating: p.rating,
          rotation: p.rotation || 0,
          exif: p.exif,
          isSample: p.isSample,
          sampleSeed: p.sampleSeed,
        })),
      })),
    };
    localStorage.setItem(PROJECTS_META_KEY, JSON.stringify(lightweight));
  } catch {
    // Ignore storage quota warnings
  }
}

export function loadSessionFromLocal(folderName?: string): SessionPersistenceData | null {
  try {
    const raw = folderName
      ? localStorage.getItem(`${STORAGE_PREFIX}${folderName.replace(/[^a-zA-Z0-9_-]/g, '_')}`) ||
        localStorage.getItem(ACTIVE_SESSION_KEY)
      : localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionPersistenceData;
    if (parsed && Array.isArray(parsed.categories) && parsed.assignments) {
      return parsed;
    }
  } catch {
    // Ignore corrupted storage
  }
  return null;
}

export function applySessionToAssets(
  photos: PhotoAsset[],
  session: SessionPersistenceData
): PhotoAsset[] {
  return photos.map((photo) => {
    const saved =
      session.assignments[photo.basename] || session.assignments[photo.displayFilename];
    if (!saved) return photo;
    return {
      ...photo,
      categoryIds: Array.isArray(saved.categoryIds) ? saved.categoryIds : photo.categoryIds,
      rejected: typeof saved.rejected === 'boolean' ? saved.rejected : photo.rejected,
      rating: typeof saved.rating === 'number' ? saved.rating : photo.rating,
      rotation: typeof saved.rotation === 'number' ? saved.rotation : photo.rotation || 0,
    };
  });
}

let cachedIdbPromise: Promise<IDBDatabase | null> | null = null;

function openStudioIndexedDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (cachedIdbPromise) return cachedIdbPromise;

  cachedIdbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_BLOBS_STORE)) {
          db.createObjectStore(IDB_BLOBS_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          cachedIdbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          cachedIdbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedIdbPromise = null;
        resolve(null);
      };
    } catch {
      cachedIdbPromise = null;
      resolve(null);
    }
  });
  return cachedIdbPromise;
}

function serializePhotosForStorage(photos: PhotoAsset[]) {
  return photos.map((p) => ({
    id: p.id,
    basename: p.basename,
    displayFilename: p.displayFilename,
    nefFilename: p.nefFilename,
    jpgFilename: p.jpgFilename,
    rawExtension: p.rawExtension,
    format: p.format,
    ...(p.filePath ? { filePath: normalizeDiskPath(p.filePath) } : {}),
    ...(p.nefPath ? { nefPath: normalizeDiskPath(p.nefPath) } : {}),
    ...(p.jpgPath ? { jpgPath: normalizeDiskPath(p.jpgPath) } : {}),
    ...(p.editedPath ? { editedPath: normalizeDiskPath(p.editedPath) } : {}),
    ...(p.relativePath ? { relativePath: normalizeRelativePath(p.relativePath) } : {}),
    ...(p.sourceId ? { sourceId: p.sourceId } : {}),
    ...(p.sourceLabel ? { sourceLabel: p.sourceLabel } : {}),
    ...(p.virtualFolderIds && p.virtualFolderIds.length > 0
      ? { virtualFolderIds: [...p.virtualFolderIds] }
      : {}),
    ...(typeof p.width === 'number' ? { width: p.width } : {}),
    ...(typeof p.height === 'number' ? { height: p.height } : {}),
    ...(typeof p.aspectRatio === 'number' ? { aspectRatio: p.aspectRatio } : {}),
    ...(p.hasXmpSidecar ? { hasXmpSidecar: p.hasXmpSidecar } : {}),
    ...(p.xmpFileName ? { xmpFileName: p.xmpFileName } : {}),
    ...(typeof p.xmpModifiedAt === 'number' ? { xmpModifiedAt: p.xmpModifiedAt } : {}),
    ...(p.editedFileName ? { editedFileName: p.editedFileName } : {}),
    ...(p.hasRenderedEdit ? { hasRenderedEdit: p.hasRenderedEdit } : {}),
    ...(p.isEdited ? { isEdited: p.isEdited } : {}),
    ...(p.fileFingerprint ? { fileFingerprint: p.fileFingerprint } : {}),
    ...(p.exifDateTimeOriginal ? { exifDateTimeOriginal: p.exifDateTimeOriginal } : {}),
    fileSize: p.fileSize,
    lastModified: p.lastModified,
    categoryIds: p.categoryIds,
    rejected: p.rejected,
    rating: p.rating,
    rotation: p.rotation || 0,
    exif: p.exif,
    extractedJpegSize: p.extractedJpegSize,
    isSample: p.isSample,
    sampleSeed: p.sampleSeed,
  }));
}

interface StoredPhotoBlobRecord {
  id: string;
  basename: string;
  displayFilename: string;
  thumbBlob?: Blob;
  fullBlob?: Blob;
  nefHandle?: any;
  jpgHandle?: any;
}

function hydratePhotosFromStorage(
  rawPhotos: any[],
  blobLookup: Map<string, StoredPhotoBlobRecord>
): PhotoAsset[] {
  if (!Array.isArray(rawPhotos)) return [];
  return rawPhotos.map((p: any, idx: number) => {
    const blobRec =
      blobLookup.get(p.id) ||
      blobLookup.get(`name::${p.displayFilename}`) ||
      blobLookup.get(`base::${p.basename}`);

    const thumbBlob: Blob | undefined =
      p.thumbBlob instanceof Blob
        ? p.thumbBlob
        : blobRec?.thumbBlob instanceof Blob
        ? blobRec.thumbBlob
        : undefined;
    const fullBlob: Blob | undefined =
      p.fullBlob instanceof Blob
        ? p.fullBlob
        : blobRec?.fullBlob instanceof Blob
        ? blobRec.fullBlob
        : thumbBlob;
    const nefHandle = p.nefHandle || blobRec?.nefHandle;
    const jpgHandle = p.jpgHandle || blobRec?.jpgHandle;

    let thumbnailUrl = '';
    let fullResUrl = '';

    const cached = p.id ? hydratedUrlCache.get(p.id) : undefined;
    if (cached) {
      thumbnailUrl = cached.thumbUrl;
      fullResUrl = cached.fullUrl;
    } else if (thumbBlob instanceof Blob) {
      thumbnailUrl = URL.createObjectURL(thumbBlob);
      fullResUrl =
        fullBlob instanceof Blob && fullBlob !== thumbBlob
          ? URL.createObjectURL(fullBlob)
          : thumbnailUrl;
      if (p.id) {
        hydratedUrlCache.set(p.id, { thumbUrl: thumbnailUrl, fullUrl: fullResUrl });
      }
    } else if (fullBlob instanceof Blob) {
      fullResUrl = URL.createObjectURL(fullBlob);
      thumbnailUrl = fullResUrl;
      if (p.id) {
        hydratedUrlCache.set(p.id, { thumbUrl: thumbnailUrl, fullUrl: fullResUrl });
      }
    } else if (p.jpgFile instanceof File) {
      thumbnailUrl = URL.createObjectURL(p.jpgFile);
      fullResUrl = thumbnailUrl;
      if (p.id) {
        hydratedUrlCache.set(p.id, { thumbUrl: thumbnailUrl, fullUrl: fullResUrl });
      }
    } else if (p.isSample === true || String(p.id || '').startsWith('sample_')) {
      const seed = typeof p.sampleSeed === 'number' ? p.sampleSeed : idx;
      const frameNum = parseInt(String(p.basename).replace(/\D+/g, ''), 10) || 4801 + idx;
      const isVert = String(p.exif?.dimensions || '').startsWith('5504');
      const url = renderStudioFrameDataUrl(
        seed,
        frameNum,
        isVert ? 720 : 960,
        isVert ? 960 : 640
      );
      thumbnailUrl = url;
      fullResUrl = url;
      if (p.id) {
        hydratedUrlCache.set(p.id, { thumbUrl: thumbnailUrl, fullUrl: fullResUrl });
      }
    }

    return {
      ...p,
      thumbBlob,
      fullBlob,
      nefHandle,
      jpgHandle,
      rotation: typeof p.rotation === 'number' ? p.rotation : 0,
      thumbnailUrl,
      fullResUrl: fullResUrl || thumbnailUrl,
    } as PhotoAsset;
  });
}

/**
 * Automatically saves the complete studio workspace (including all Projects, uploaded photo blobs, tags, rotations,
 * contact sheet crops, per-slide overrides, categories, and UI view state) into IndexedDB + localStorage.
 * Stores photo binary blobs in `IDB_BLOBS_STORE` with NO photo count limit so 350+ or 1000+ RAW shoots never revert to placeholders.
 */
export async function saveFullStudioSessionToIndexedDB(
  state: FullPersistedStudioState,
  skipLocalMirror = false
): Promise<boolean> {
  if (!skipLocalMirror) {
    saveSessionToLocal(
      state.folderName,
      state.categories,
      state.photos,
      state.contactSheetCrops,
      state.slideOverrides,
      state.excludedCategoryIds
    );

    if (state.projects && state.activeProjectId) {
      saveLightweightProjectsMetaToLocal(state.projects, state.activeProjectId);
    }
  }

  const db = await openStudioIndexedDB();
  if (!db) return false;

  // Collect any newly extracted photo blobs across active photos and all projects
  const newBlobPhotos: PhotoAsset[] = [];
  const seenIds = new Set<string>();
  const considerPhoto = (p: PhotoAsset) => {
    if (!p || !p.id || seenIds.has(p.id)) return;
    seenIds.add(p.id);
    if (persistedBlobPhotoIds.has(p.id)) return;
    if (p.thumbBlob instanceof Blob || p.fullBlob instanceof Blob) {
      newBlobPhotos.push(p);
    }
  };

  for (const p of state.photos) considerPhoto(p);
  if (Array.isArray(state.projects)) {
    for (const proj of state.projects) {
      for (const p of proj.photos || []) considerPhoto(p);
    }
  }

  const serializablePhotos = serializePhotosForStorage(state.photos);
  const serializableProjects = Array.isArray(state.projects)
    ? state.projects.map((proj) => ({
        ...proj,
        dirHandle: proj.dirHandle || undefined,
        sources: Array.isArray(proj.sources)
          ? proj.sources.map((s) => {
              const root = normalizeDiskPath(s.rootPath || s.diskPath);
              return {
                ...s,
                ...(root ? { diskPath: root, rootPath: root } : {}),
                dirHandle: s.dirHandle || undefined,
              };
            })
          : undefined,
        photos: serializePhotosForStorage(proj.photos),
      }))
    : undefined;

  const buildRecord = (includeHandles: boolean) => ({
    folderName: state.folderName,
    dirHandle: includeHandles ? state.dirHandle || undefined : undefined,
    categories: state.categories,
    photos: serializablePhotos,
    contactSheetCrops: state.contactSheetCrops,
    slideOverrides: state.slideOverrides || {},
    viewMode: state.viewMode,
    filterMode: state.filterMode,
    selectedCategoryIds: state.selectedCategoryIds,
    excludedCategoryIds: state.excludedCategoryIds || [],
    focusedPhotoId: state.focusedPhotoId,
    autoAdvance: state.autoAdvance,
    thumbnailSize: state.thumbnailSize,
    projects: includeHandles
      ? serializableProjects
      : serializableProjects?.map((p) => ({
          ...p,
          dirHandle: undefined,
          sources: Array.isArray(p.sources)
            ? p.sources.map((s) => ({ ...s, dirHandle: undefined }))
            : undefined,
        })),
    activeProjectId: state.activeProjectId,
    savedAt: Date.now(),
  });

  return new Promise((resolve) => {
    try {
      const storeNames = db.objectStoreNames.contains(IDB_BLOBS_STORE)
        ? [IDB_STORE, IDB_BLOBS_STORE]
        : [IDB_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      const sessionStore = tx.objectStore(IDB_STORE);

      try {
        sessionStore.put(buildRecord(true), 'active_workspace');
      } catch {
        sessionStore.put(buildRecord(false), 'active_workspace');
      }

      if (newBlobPhotos.length > 0 && db.objectStoreNames.contains(IDB_BLOBS_STORE)) {
        const blobStore = tx.objectStore(IDB_BLOBS_STORE);
        for (const p of newBlobPhotos) {
          const blobRecord: StoredPhotoBlobRecord = {
            id: p.id,
            basename: p.basename,
            displayFilename: p.displayFilename,
            thumbBlob: p.thumbBlob,
            fullBlob: p.fullBlob || p.thumbBlob,
            nefHandle: p.nefHandle,
            jpgHandle: p.jpgHandle,
          };
          try {
            blobStore.put(blobRecord, p.id);
          } catch {
            // Fallback without FileSystemFileHandle if browser rejects handle cloning
            blobStore.put(
              {
                id: p.id,
                basename: p.basename,
                displayFilename: p.displayFilename,
                thumbBlob: p.thumbBlob,
                fullBlob: p.fullBlob || p.thumbBlob,
              },
              p.id
            );
          }
        }
      }

      tx.oncomplete = () => {
        for (const p of newBlobPhotos) {
          persistedBlobPhotoIds.add(p.id);
        }
        resolve(true);
      };
      tx.onerror = () => {
        resolve(false);
      };
    } catch {
      cachedIdbPromise = null;
      resolve(false);
    }
  });
}

/**
 * Restores the complete studio session (including multiple Projects and all extracted photo blobs) from IndexedDB on startup/reload.
 */
export async function loadFullStudioSessionFromIndexedDB(): Promise<FullPersistedStudioState | null> {
  const db = await openStudioIndexedDB();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const storeNames = db.objectStoreNames.contains(IDB_BLOBS_STORE)
        ? [IDB_STORE, IDB_BLOBS_STORE]
        : [IDB_STORE];
      const tx = db.transaction(storeNames, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get('active_workspace');

      const blobLookup = new Map<string, StoredPhotoBlobRecord>();
      let blobsReq: IDBRequest<any[]> | null = null;
      if (db.objectStoreNames.contains(IDB_BLOBS_STORE)) {
        blobsReq = tx.objectStore(IDB_BLOBS_STORE).getAll();
      }

      tx.oncomplete = () => {
        const data = req.result;
        if (!data || !Array.isArray(data.photos)) {
          resolve(null);
          return;
        }

        const allBlobs = blobsReq?.result;
        if (Array.isArray(allBlobs)) {
          for (const rec of allBlobs) {
            if (rec && rec.id) {
              blobLookup.set(rec.id, rec);
              if (rec.displayFilename) {
                blobLookup.set(`name::${rec.displayFilename}`, rec);
              }
              if (rec.basename) {
                blobLookup.set(`base::${rec.basename}`, rec);
              }
              if (rec.thumbBlob instanceof Blob || rec.fullBlob instanceof Blob) {
                persistedBlobPhotoIds.add(rec.id);
              }
            }
          }
        }

        let needsDedupPersist = false;
        const hydratedPhotosRaw = repairCorruptedRawFilenames(
          markLegacyOrientationPhotos(
            hydratePhotosFromStorage(data.photos, blobLookup)
          ).photos
        ).photos;
        const hydratedProjects: StudioProject[] | undefined = Array.isArray(data.projects)
          ? data.projects.map((proj: any) => {
              const projSchemaVer =
                typeof proj.orientationSchemaVersion === 'number'
                  ? proj.orientationSchemaVersion
                  : undefined;
              const hydratedProjPhotos = repairCorruptedRawFilenames(
                markLegacyOrientationPhotos(
                  hydratePhotosFromStorage(proj.photos || [], blobLookup),
                  projSchemaVer
                ).photos
              ).photos;
              const rehydrated = rehydrateProjectPaths({
                sources: Array.isArray(proj.sources) ? proj.sources : undefined,
                photos: hydratedProjPhotos,
              });
              const deduped = deduplicatePhotos(rehydrated.photos);
              if (deduped.removedCount > 0 || deduped.repairedIds > 0) {
                needsDedupPersist = true;
              }
              return {
                ...proj,
                orientationSchemaVersion: CURRENT_ORIENTATION_SCHEMA_VERSION,
                sources: rehydrated.sources.length > 0 ? rehydrated.sources : undefined,
                excludedCategoryIds: Array.isArray(proj.excludedCategoryIds)
                  ? proj.excludedCategoryIds
                  : [],
                rejectedSubfolders: Array.isArray(proj.rejectedSubfolders)
                  ? proj.rejectedSubfolders
                  : [],
                rejectedPhotoKeys: Array.isArray(proj.rejectedPhotoKeys)
                  ? proj.rejectedPhotoKeys
                  : [],
                tagBindings:
                  proj.tagBindings && typeof proj.tagBindings === 'object'
                    ? proj.tagBindings
                    : undefined,
                slideOverrides: proj.slideOverrides || {},
                photos: deduped.photos,
              };
            })
          : undefined;
        const activeProjSources =
          hydratedProjects?.find((p) => p.id === data.activeProjectId)?.sources ||
          hydratedProjects?.[0]?.sources ||
          [];
        const rehydratedActive = repairCorruptedRawFilenames(
          rehydrateProjectPaths({
            sources: activeProjSources,
            photos: hydratedPhotosRaw,
          }).photos
        ).photos;
        const dedupedActive = deduplicatePhotos(rehydratedActive);
        if (dedupedActive.removedCount > 0 || dedupedActive.repairedIds > 0) {
          needsDedupPersist = true;
        }
        const hydratedPhotos = dedupedActive.photos;

        const result: FullPersistedStudioState = {
          folderName: data.folderName || 'Restored_Studio_Session',
          dirHandle: data.dirHandle || null,
          categories: Array.isArray(data.categories) ? data.categories : [],
          photos: hydratedPhotos,
          contactSheetCrops: data.contactSheetCrops || {},
          slideOverrides: data.slideOverrides || {},
          viewMode: data.viewMode || 'split',
          filterMode: data.filterMode || 'all',
          selectedCategoryIds: Array.isArray(data.selectedCategoryIds)
            ? data.selectedCategoryIds
            : [],
          excludedCategoryIds: Array.isArray(data.excludedCategoryIds)
            ? data.excludedCategoryIds
            : [],
          focusedPhotoId: data.focusedPhotoId || hydratedPhotos[0]?.id || null,
          autoAdvance: typeof data.autoAdvance === 'boolean' ? data.autoAdvance : true,
          thumbnailSize: typeof data.thumbnailSize === 'number' ? data.thumbnailSize : 220,
          projects: hydratedProjects,
          activeProjectId: data.activeProjectId,
          savedAt: data.savedAt || Date.now(),
        };

        if (needsDedupPersist) {
          // Persist healed duplicate-free state back asynchronously without blocking restore
          void saveFullStudioSessionToIndexedDB(result, false).catch(() => {});
        }

        resolve(result);
      };
      tx.onerror = () => {
        resolve(null);
      };
    } catch {
      cachedIdbPromise = null;
      resolve(null);
    }
  });
}

/**
 * Awaits a session flush promise with a hard safety cap (default 1000ms) so closing or quitting
 * the app never hangs waiting on IndexedDB.
 */
export async function flushSessionWithTimeout<T>(
  work: Promise<T>,
  timeoutMs = 1000,
  fallback: T
): Promise<{ completed: boolean; value: T }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const raced = await Promise.race([
      work.then((value) => ({ completed: true as const, value })),
      new Promise<{ completed: false; value: T }>((resolve) => {
        timer = setTimeout(() => resolve({ completed: false, value: fallback }), timeoutMs);
      }),
    ]);
    return raced;
  } catch {
    return { completed: false, value: fallback };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export async function clearSavedStudioSessionFromIndexedDB(): Promise<void> {
  persistedBlobPhotoIds.clear();
  for (const urls of hydratedUrlCache.values()) {
    try {
      if (urls.thumbUrl.startsWith('blob:')) URL.revokeObjectURL(urls.thumbUrl);
      if (urls.fullUrl.startsWith('blob:') && urls.fullUrl !== urls.thumbUrl) {
        URL.revokeObjectURL(urls.fullUrl);
      }
    } catch {
      // ignore revoke errors
    }
  }
  hydratedUrlCache.clear();
  const db = await openStudioIndexedDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const storeNames = db.objectStoreNames.contains(IDB_BLOBS_STORE)
        ? [IDB_STORE, IDB_BLOBS_STORE]
        : [IDB_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(IDB_STORE).delete('active_workspace');
      if (db.objectStoreNames.contains(IDB_BLOBS_STORE)) {
        tx.objectStore(IDB_BLOBS_STORE).clear();
      }
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        resolve();
      };
    } catch {
      cachedIdbPromise = null;
      resolve();
    }
  });
}

export async function exportSessionJsonFile(
  folderName: string,
  categories: Category[],
  photos: PhotoAsset[],
  dirHandle?: any,
  contactSheetCrops?: Record<string, ContactSheetCellCrop>,
  askDirectoryBeforeSave = true
): Promise<{ savedToDisk: boolean; filename: string; cancelled?: boolean }> {
  const payload = buildSessionPayload(folderName, categories, photos, contactSheetCrops);
  const jsonString = JSON.stringify(payload, null, 2);
  const filename = 'session_tags.json';

  let targetDirHandle = dirHandle;

  // Prompt user for destination directory / file location before saving
  if (askDirectoryBeforeSave && typeof window !== 'undefined') {
    const win = window as any;
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const pickedDir = await win.showDirectoryPicker({ mode: 'readwrite' });
        if (pickedDir) {
          targetDirHandle = pickedDir;
        }
      } catch (err: any) {
        if (err && err.name === 'AbortError') {
          return { savedToDisk: false, filename, cancelled: true };
        }
      }
    } else if (typeof win.showSaveFilePicker === 'function') {
      try {
        const fileHandle = await win.showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'LumiRaw Session Tags JSON',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });
        if (fileHandle && typeof fileHandle.createWritable === 'function') {
          const writable = await fileHandle.createWritable();
          await writable.write(jsonString);
          await writable.close();
          return {
            savedToDisk: true,
            filename: fileHandle.name || filename,
          };
        }
      } catch (err: any) {
        if (err && err.name === 'AbortError') {
          return { savedToDisk: false, filename, cancelled: true };
        }
      }
    }
  }

  if (targetDirHandle && typeof targetDirHandle.getFileHandle === 'function') {
    try {
      const fileHandle = await targetDirHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(jsonString);
      await writable.close();
      return {
        savedToDisk: true,
        filename: `${targetDirHandle.name}/${filename}`,
      };
    } catch {
      // Fallback to browser download
    }
  }

  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { savedToDisk: false, filename: `Downloads/${filename}` };
}
