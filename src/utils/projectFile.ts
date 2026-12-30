import {
  LumiRawProjectFile,
  PhotoAsset,
  StudioProject,
} from '../types/studio';
import { getLumiNative, resolvePhotoDiskPath } from './nativeBridge';
import {
  computeRelativePathFromRoot,
  getSourceRootPath,
  normalizeDiskPath,
  normalizeRelativePath,
  rehydrateProjectPaths,
} from './pathRehydration';
import {
  CURRENT_ORIENTATION_SCHEMA_VERSION,
  markLegacyOrientationPhotos,
  repairCorruptedRawFilenames,
} from './orientationMigration';

export const LUMIRAW_EXTENSION = '.lumiraw';

export function sanitizeProjectFilename(name: string): string {
  const cleaned = (name || 'project')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ');
  const base = cleaned || 'project';
  return base.toLowerCase().endsWith(LUMIRAW_EXTENSION)
    ? base
    : `${base}${LUMIRAW_EXTENSION}`;
}

export function joinProjectFilePath(dir: string, projectName: string): string {
  const cleanDir = (dir || '').trim().replace(/[\\/]+$/, '');
  const filename = sanitizeProjectFilename(projectName);
  if (!cleanDir) return filename;
  const sep = cleanDir.includes('\\') && !cleanDir.includes('/') ? '\\' : '/';
  return `${cleanDir}${sep}${filename}`;
}

export function serializeLumiRawProject(project: StudioProject): LumiRawProjectFile {
  const rawSources = project.sources || [];
  const photosMap: LumiRawProjectFile['photos'] = {};
  for (const photo of project.photos) {
    const filePathRaw = resolvePhotoDiskPath(photo, 'any', rawSources) || undefined;
    const filePath = filePathRaw ? normalizeDiskPath(filePathRaw) : undefined;
    const nefPath = photo.nefPath ? normalizeDiskPath(photo.nefPath) : undefined;
    const jpgPath = photo.jpgPath ? normalizeDiskPath(photo.jpgPath) : undefined;
    const editedPath = photo.editedPath ? normalizeDiskPath(photo.editedPath) : undefined;
    const owningSource = photo.sourceId
      ? rawSources.find((s) => s.id === photo.sourceId)
      : undefined;
    const sourceRoot = owningSource ? getSourceRootPath(owningSource, rawSources) : '';
    const relativePath =
      normalizeRelativePath(photo.relativePath) ||
      (sourceRoot && filePath ? computeRelativePathFromRoot(sourceRoot, filePath) : '') ||
      undefined;
    photosMap[photo.basename] = {
      displayFilename: photo.displayFilename,
      ...(relativePath ? { relativePath } : {}),
      ...(filePath ? { filePath } : {}),
      ...(nefPath ? { nefPath } : {}),
      ...(jpgPath ? { jpgPath } : {}),
      ...(editedPath ? { editedPath } : {}),
      ...(photo.virtualFolderIds && photo.virtualFolderIds.length > 0
        ? { virtualFolderIds: [...photo.virtualFolderIds] }
        : {}),
      categoryIds: [...photo.categoryIds],
      rejected: Boolean(photo.rejected),
      rating: Number.isFinite(photo.rating) ? photo.rating : 0,
      ...(photo.rotation ? { rotation: photo.rotation } : {}),
      ...(typeof photo.exifOrientation === 'number'
        ? { exifOrientation: photo.exifOrientation }
        : {}),
      orientationSchemaVersion:
        photo.orientationSchemaVersion ?? CURRENT_ORIENTATION_SCHEMA_VERSION,
    };
  }

  return {
    format: 'lumiraw-project',
    version: 1,
    savedAt: new Date().toISOString(),
    project: {
      id: project.id,
      name: project.name,
      ...(project.description ? { description: project.description } : {}),
      ...(project.color ? { color: project.color } : {}),
      ...(project.icon ? { icon: project.icon } : {}),
      ...(project.saveDir ? { saveDir: project.saveDir } : {}),
      folderName: project.folderName,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      ...(typeof project.thumbnailSize === 'number'
        ? { thumbnailSize: project.thumbnailSize }
        : {}),
      filterMode: project.filterMode,
      excludedCategoryIds: [...(project.excludedCategoryIds || [])],
      ...(project.rejectedSubfolders && project.rejectedSubfolders.length > 0
        ? { rejectedSubfolders: [...project.rejectedSubfolders] }
        : {}),
      orientationSchemaVersion: CURRENT_ORIENTATION_SCHEMA_VERSION,
    },
    sources: rawSources.map((s) => {
      const normalizedRoot = getSourceRootPath(s, rawSources);
      const diskPath = normalizedRoot ? normalizeDiskPath(normalizedRoot) : s.diskPath;
      const rootPath = normalizedRoot ? normalizeDiskPath(normalizedRoot) : s.rootPath || s.diskPath;
      return {
        id: s.id,
        name: s.name,
        kind: s.kind,
        enabled: s.enabled,
        photoCount: s.photoCount,
        addedAt: s.addedAt,
        ...(s.parentSourceId ? { parentSourceId: s.parentSourceId } : {}),
        ...(s.relativePath ? { relativePath: s.relativePath } : {}),
        ...(diskPath ? { diskPath } : {}),
        ...(rootPath ? { rootPath } : {}),
        ...(s.isRenamed ? { isRenamed: true } : {}),
      };
    }),
    categories: project.categories.map((c) => ({ ...c })),
    contactSheetCrops: { ...(project.contactSheetCrops || {}) },
    ...(project.slideOverrides
      ? { slideOverrides: { ...project.slideOverrides } }
      : {}),
    photos: photosMap,
  };
}

export function parseLumiRawProject(raw: unknown): LumiRawProjectFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  if (obj.format !== 'lumiraw-project' || !obj.project || typeof obj.project !== 'object') {
    return null;
  }
  const p = obj.project as Record<string, any>;
  if (typeof p.name !== 'string' || !p.name.trim()) return null;

  return {
    format: 'lumiraw-project',
    version: 1,
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
    project: {
      id: typeof p.id === 'string' && p.id ? p.id : `proj_${Date.now()}`,
      name: p.name.trim(),
      ...(typeof p.description === 'string' ? { description: p.description } : {}),
      ...(typeof p.color === 'string' ? { color: p.color } : {}),
      ...(typeof p.icon === 'string' ? { icon: p.icon } : {}),
      ...(typeof p.saveDir === 'string' ? { saveDir: p.saveDir } : {}),
      folderName: typeof p.folderName === 'string' && p.folderName ? p.folderName : p.name.trim(),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
      ...(typeof p.thumbnailSize === 'number' ? { thumbnailSize: p.thumbnailSize } : {}),
      filterMode: p.filterMode || 'all',
      excludedCategoryIds: Array.isArray(p.excludedCategoryIds) ? p.excludedCategoryIds : [],
      ...(Array.isArray(p.rejectedSubfolders) ? { rejectedSubfolders: p.rejectedSubfolders } : {}),
      ...(typeof p.orientationSchemaVersion === 'number'
        ? { orientationSchemaVersion: p.orientationSchemaVersion }
        : {}),
    },
    sources: Array.isArray(obj.sources) ? obj.sources : [],
    categories: Array.isArray(obj.categories) ? obj.categories : [],
    contactSheetCrops:
      obj.contactSheetCrops && typeof obj.contactSheetCrops === 'object'
        ? obj.contactSheetCrops
        : {},
    ...(obj.slideOverrides && typeof obj.slideOverrides === 'object'
      ? { slideOverrides: obj.slideOverrides }
      : {}),
    photos: obj.photos && typeof obj.photos === 'object' ? obj.photos : {},
  };
}

export function applyLumiRawProjectToPhotos(
  projectFile: LumiRawProjectFile,
  photos: PhotoAsset[]
): PhotoAsset[] {
  const map = projectFile.photos || {};
  const projectVersion = projectFile.project.orientationSchemaVersion;
  const merged = photos.map((photo) => {
    const entry = map[photo.basename];
    if (!entry) return photo;
    return {
      ...photo,
      categoryIds: Array.isArray(entry.categoryIds) ? entry.categoryIds : photo.categoryIds,
      rejected: typeof entry.rejected === 'boolean' ? entry.rejected : photo.rejected,
      rating: typeof entry.rating === 'number' ? entry.rating : photo.rating,
      rotation: typeof entry.rotation === 'number' ? entry.rotation : photo.rotation,
      ...(typeof entry.exifOrientation === 'number'
        ? { exifOrientation: entry.exifOrientation }
        : {}),
      ...(typeof entry.orientationSchemaVersion === 'number'
        ? { orientationSchemaVersion: entry.orientationSchemaVersion }
        : {}),
      relativePath: photo.relativePath || entry.relativePath,
      filePath: photo.filePath || entry.filePath,
      nefPath: photo.nefPath || entry.nefPath,
      jpgPath: photo.jpgPath || entry.jpgPath,
      editedPath: photo.editedPath || entry.editedPath,
      ...(Array.isArray(entry.virtualFolderIds) && entry.virtualFolderIds.length > 0
        ? { virtualFolderIds: Array.from(new Set([...(photo.virtualFolderIds || []), ...entry.virtualFolderIds])) }
        : {}),
    };
  });
  const migrated = repairCorruptedRawFilenames(
    markLegacyOrientationPhotos(merged, projectVersion).photos
  ).photos;
  return rehydrateProjectPaths({
    sources: (projectFile.sources || []).map((s) => ({ ...s, dirHandle: null })),
    photos: migrated,
  }).photos;
}

export function formatLastSavedLabel(lastSavedAt?: number): string {
  if (!lastSavedAt || !Number.isFinite(lastSavedAt)) return 'Not saved yet';
  try {
    const d = new Date(lastSavedAt);
    const diffMs = Date.now() - lastSavedAt;
    if (diffMs >= 0 && diffMs < 60_000) return 'Just now';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Saved';
  }
}

export interface SaveProjectFileResult {
  ok: boolean;
  filePath?: string;
  savedAt: number;
  method: 'electron' | 'download' | 'cancelled' | 'error';
  error?: string;
}

export async function saveProjectToFile(
  project: StudioProject,
  options: { promptForPath?: boolean; autoSaveDir?: string } = {}
): Promise<SaveProjectFileResult> {
  const serialized = serializeLumiRawProject(project);
  const jsonText = JSON.stringify(serialized, null, 2);
  const defaultFileName = sanitizeProjectFilename(project.name);
  const now = Date.now();
  const native = getLumiNative();

  if (native) {
    try {
      let targetPath = !options.promptForPath ? project.projectFilePath : undefined;
      if (!targetPath && !options.promptForPath && options.autoSaveDir?.trim()) {
        targetPath = joinProjectFilePath(options.autoSaveDir.trim(), project.name);
      }
      if (!targetPath) {
        const picked = await native.fs.saveProjectDialog(
          defaultFileName,
          project.saveDir || options.autoSaveDir
        );
        if (!picked) {
          return { ok: false, savedAt: now, method: 'cancelled' };
        }
        targetPath = picked;
      }
      const res = await native.fs.writeFile(targetPath, jsonText);
      if (!res.ok) {
        return { ok: false, savedAt: now, method: 'error', error: 'Failed to write project file.' };
      }
      return { ok: true, filePath: res.path || targetPath, savedAt: now, method: 'electron' };
    } catch (err) {
      return {
        ok: false,
        savedAt: now,
        method: 'error',
        error: err instanceof Error ? err.message : 'Failed to save .lumiraw project file.',
      };
    }
  }

  try {
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, filePath: defaultFileName, savedAt: now, method: 'download' };
  } catch (err) {
    return {
      ok: false,
      savedAt: now,
      method: 'error',
      error: err instanceof Error ? err.message : 'Download failed.',
    };
  }
}

export async function openProjectFromFilePath(filePath: string): Promise<{
  ok: boolean;
  filePath?: string;
  data?: LumiRawProjectFile;
  error?: string;
}> {
  const cleanPath = (filePath || '').trim();
  if (!cleanPath) return { ok: false, error: 'Project file path is empty.' };
  const native = getLumiNative();
  if (!native) return { ok: false, error: 'Opening .lumiraw files directly requires the desktop app.' };
  try {
    const buf = await native.fs.readFile(cleanPath);
    const text = new TextDecoder('utf-8').decode(buf);
    const parsed = parseLumiRawProject(JSON.parse(text));
    if (!parsed) {
      return { ok: false, error: 'Selected file is not a valid .lumiraw project.' };
    }
    return { ok: true, filePath: cleanPath, data: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not open project file.',
    };
  }
}

export async function openProjectFromElectronDialog(defaultDir?: string): Promise<{
  ok: boolean;
  filePath?: string;
  data?: LumiRawProjectFile;
  cancelled?: boolean;
  error?: string;
}> {
  const native = getLumiNative();
  if (!native) return { ok: false, error: 'Native dialog requires desktop app.' };
  try {
    const picked = await native.fs.openProjectDialog(defaultDir);
    if (!picked) return { ok: false, cancelled: true };
    return await openProjectFromFilePath(picked);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not open project file.',
    };
  }
}

export interface RecentProjectEntry {
  id: string;
  name: string;
  filePath: string;
  lastOpenedAt: number;
  color?: string;
  icon?: string;
}

const RECENT_PROJECTS_STORAGE_KEY = 'lumiraw_recent_projects_v1';
const MAX_RECENT_PROJECTS = 12;

export function normalizeRecentProjectKey(entry: Pick<RecentProjectEntry, 'id' | 'filePath'>): string {
  const fp = (entry.filePath || '').trim().replace(/\\/g, '/').toLowerCase();
  if (fp) return `path:${fp}`;
  return `id:${entry.id}`;
}

export function loadRecentProjects(): RecentProjectEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(RECENT_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentProjectEntry =>
          Boolean(item && typeof item === 'object' && typeof item.name === 'string' && typeof item.filePath === 'string')
      )
      .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
      .slice(0, MAX_RECENT_PROJECTS);
  } catch {
    return [];
  }
}

export function saveRecentProjects(entries: RecentProjectEntry[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      RECENT_PROJECTS_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_RECENT_PROJECTS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertRecentProject(
  current: RecentProjectEntry[],
  next: RecentProjectEntry
): RecentProjectEntry[] {
  const cleanPath = (next.filePath || '').trim();
  if (!cleanPath || !next.name.trim()) return current;
  const targetKey = normalizeRecentProjectKey(next);
  const filtered = current.filter((item) => normalizeRecentProjectKey(item) !== targetKey);
  return [{ ...next, name: next.name.trim(), filePath: cleanPath }, ...filtered]
    .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
    .slice(0, MAX_RECENT_PROJECTS);
}

export function shortenProjectPath(filePath: string): string {
  const clean = (filePath || '').trim();
  if (!clean) return '';
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return clean;
  const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/';
  return `…${sep}${parts.slice(-2).join(sep)}`;
}
