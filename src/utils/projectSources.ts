import { DiscoveredSubfolder, PhotoAsset, ProjectSource } from '../types/studio';
import { repairCorruptedRawFilenames } from './orientationMigration';
import { computeFileFingerprint, FileTagBinding } from './cullingLogic';

export function createProjectSource(params: {
  id?: string;
  name: string;
  kind: ProjectSource['kind'];
  dirHandle?: any | null;
  photoCount?: number;
  addedAt?: number;
  parentSourceId?: string;
  relativePath?: string;
  diskPath?: string;
}): ProjectSource {
  const now = params.addedAt ?? Date.now();
  return {
    id:
      params.id ||
      `src_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: params.name.trim() || 'Untitled Source',
    kind: params.kind,
    dirHandle: params.dirHandle ?? null,
    enabled: true,
    photoCount: params.photoCount ?? 0,
    addedAt: now,
    lastSyncedAt: now,
    ...(params.parentSourceId ? { parentSourceId: params.parentSourceId } : {}),
    ...(params.relativePath ? { relativePath: params.relativePath } : {}),
    ...(params.diskPath ? { diskPath: params.diskPath } : {}),
  };
}

/**
 * Returns all descendant source IDs under a given parent source ID (recursive, cycle-safe).
 */
export function getDescendantSourceIds(
  sources: ProjectSource[],
  parentId: string
): Set<string> {
  const result = new Set<string>();
  const queue = [parentId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const s of sources) {
      if (s.parentSourceId === current && !result.has(s.id)) {
        result.add(s.id);
        queue.push(s.id);
      }
    }
  }
  return result;
}

/**
 * Orders sources so every child subfolder sits right beneath its parent with its indentation depth.
 */
export function orderSourcesHierarchically(
  sources: ProjectSource[]
): Array<{ source: ProjectSource; depth: number; childCount: number }> {
  const byId = new Set(sources.map((s) => s.id));
  const childrenMap = new Map<string, ProjectSource[]>();
  const roots: ProjectSource[] = [];

  for (const s of sources) {
    if (s.parentSourceId && byId.has(s.parentSourceId)) {
      const list = childrenMap.get(s.parentSourceId) || [];
      list.push(s);
      childrenMap.set(s.parentSourceId, list);
    } else {
      roots.push(s);
    }
  }

  const ordered: Array<{ source: ProjectSource; depth: number; childCount: number }> = [];
  const visit = (node: ProjectSource, depth: number) => {
    const kids = childrenMap.get(node.id) || [];
    ordered.push({ source: node, depth, childCount: kids.length });
    for (const kid of kids) {
      visit(kid, depth + 1);
    }
  };
  for (const root of roots) {
    visit(root, 0);
  }
  return ordered;
}

/**
 * Attempts to detect whether a manually added folder belongs beneath an existing parent folder source.
 * Uses File System Access `dirHandle.resolve()` first when supported, then falls back to relative path matching.
 */
export async function findParentSourceForFolder(
  sources: ProjectSource[],
  folderName: string,
  candidateHandle?: any | null,
  candidateRelativePath?: string
): Promise<{ parentSourceId: string; relativePath: string } | null> {
  // 1. Native FileSystemDirectoryHandle.resolve(childHandle) check (exact OS hierarchy)
  if (candidateHandle) {
    for (const s of sources) {
      if (s.kind !== 'folder' || !s.dirHandle || typeof s.dirHandle.resolve !== 'function') {
        continue;
      }
      try {
        const resolved: string[] | null = await s.dirHandle.resolve(candidateHandle);
        if (Array.isArray(resolved) && resolved.length > 0) {
          return {
            parentSourceId: s.id,
            relativePath: resolved.join('/'),
          };
        }
      } catch {
        // Ignore cross-root/permission errors
      }
    }
  }

  // 2. Relative path prefix matching fallback (useful for webkitdirectory or synthetic paths)
  if (candidateRelativePath && candidateRelativePath.includes('/')) {
    const cleanRel = candidateRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const parts = cleanRel.split('/');
    // Look for deepest existing folder matching an ancestor prefix
    for (let i = parts.length - 2; i >= 0; i--) {
      const ancestorName = parts[i].toLowerCase();
      const match = sources.find(
        (s) =>
          s.kind === 'folder' &&
          (s.name.toLowerCase() === ancestorName ||
            (s.relativePath && s.relativePath.toLowerCase() === parts.slice(0, i + 1).join('/').toLowerCase()))
      );
      if (match) {
        return {
          parentSourceId: match.id,
          relativePath: parts.slice(i + 1).join('/'),
        };
      }
    }
  }

  // Avoid matching a folder to itself
  void folderName;
  return null;
}

/**
 * Recursively discovers supported image subfolders under a FileSystemDirectoryHandle.
 */
export async function discoverSubfoldersFromDirHandle(
  rootHandle: any,
  isSupportedExt: (ext?: string) => boolean,
  maxDepth = 4
): Promise<{
  rootEntries: Array<{ name: string; size: number; lastModified: number; file: File; handle?: any }>;
  subfolders: DiscoveredSubfolder[];
}> {
  const rootEntries: Array<{ name: string; size: number; lastModified: number; file: File; handle?: any }> = [];
  const subfolders: DiscoveredSubfolder[] = [];

  const scan = async (handle: any, relPath: string, depth: number) => {
    if (depth > maxDepth || !handle || typeof handle.values !== 'function') return;
    const directEntries: Array<{ name: string; size: number; lastModified: number; file: File; handle?: any }> = [];
    const childDirs: Array<{ name: string; handle: any }> = [];

    try {
      for await (const entry of handle.values()) {
        if (entry.kind === 'file') {
          const ext = entry.name.split('.').pop()?.toUpperCase();
          if (isSupportedExt(ext)) {
            try {
              const file: File = await entry.getFile();
              directEntries.push({
                name: entry.name,
                size: file.size,
                lastModified: file.lastModified,
                file,
                handle: entry,
              });
            } catch {
              // Skip unreadable file
            }
          }
        } else if (entry.kind === 'directory' && depth < maxDepth) {
          childDirs.push({ name: entry.name, handle: entry });
        }
      }
    } catch {
      return;
    }

    if (depth === 0) {
      rootEntries.push(...directEntries);
    } else if (directEntries.length > 0) {
      subfolders.push({
        relativePath: relPath,
        name: handle.name || relPath.split('/').pop() || relPath,
        depth,
        photoCount: directEntries.length,
        dirHandle: handle,
        entries: directEntries,
      });
    }

    childDirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const dir of childDirs) {
      const nextRel = relPath ? `${relPath}/${dir.name}` : dir.name;
      await scan(dir.handle, nextRel, depth + 1);
    }
  };

  await scan(rootHandle, '', 0);
  return { rootEntries, subfolders };
}

/**
 * Splits a `webkitRelativePath` FileList into root folder files and discovered subfolders.
 */
export function discoverSubfoldersFromFileList(
  files: File[],
  isSupportedExt: (ext?: string) => boolean
): {
  rootFolderName: string;
  rootFiles: File[];
  subfolders: DiscoveredSubfolder[];
} {
  const firstRel = ((files[0] as any)?.webkitRelativePath as string) || '';
  const rootFolderName = firstRel.includes('/') ? firstRel.split('/')[0] : '';
  const rootFiles: File[] = [];
  const subMap = new Map<string, File[]>();

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toUpperCase();
    if (!isSupportedExt(ext)) continue;
    const rel = (((file as any).webkitRelativePath as string) || '').replace(/\\/g, '/');
    const parts = rel.split('/').filter(Boolean);
    if (parts.length <= 2) {
      rootFiles.push(file);
    } else {
      const subRel = parts.slice(1, -1).join('/');
      const list = subMap.get(subRel) || [];
      list.push(file);
      subMap.set(subRel, list);
    }
  }

  const subfolders: DiscoveredSubfolder[] = Array.from(subMap.entries())
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([relativePath, subFiles]) => ({
      relativePath,
      name: relativePath.split('/').pop() || relativePath,
      depth: relativePath.split('/').length,
      photoCount: subFiles.length,
      files: subFiles,
    }));

  return { rootFolderName, rootFiles, subfolders };
}

/**
 * Computes a contiguous inclusive range of folder IDs in visible tree order
 * between `anchorId` and `targetId`. Falls back to `[targetId]` if anchor is missing.
 */
export function computeFolderRangeSelection(
  orderedIds: string[],
  anchorId: string | null | undefined,
  targetId: string
): string[] {
  if (!anchorId) return [targetId];
  const aIdx = orderedIds.indexOf(anchorId);
  const tIdx = orderedIds.indexOf(targetId);
  if (aIdx === -1 || tIdx === -1) return [targetId];
  const start = Math.min(aIdx, tIdx);
  const end = Math.max(aIdx, tIdx);
  return orderedIds.slice(start, end + 1);
}

/**
 * Filters photos to one or more selected folder sources in the Folder Tree.
 * When `selectedFolderIds` is empty, returns all photos unchanged.
 * When `includeSubfolders` is true, also includes photos belonging to any descendant source.
 */
export function filterPhotosByFolderIds(
  photos: PhotoAsset[],
  sources: ProjectSource[],
  selectedFolderIds: readonly string[],
  includeSubfolders = true
): PhotoAsset[] {
  if (!selectedFolderIds || selectedFolderIds.length === 0) return photos;
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const allowedRealIds = new Set<string>();
  const allowedVirtualIds = new Set<string>();

  const registerId = (id: string) => {
    const src = sourceById.get(id);
    if (src?.kind === 'virtual') {
      allowedVirtualIds.add(id);
    } else {
      allowedRealIds.add(id);
    }
  };

  for (const id of selectedFolderIds) {
    if (!id) continue;
    registerId(id);
    if (includeSubfolders) {
      const descendants = getDescendantSourceIds(sources, id);
      for (const descId of descendants) registerId(descId);
    }
  }
  if (allowedRealIds.size === 0 && allowedVirtualIds.size === 0) return photos;
  return photos.filter((p) => {
    if (p.sourceId && allowedRealIds.has(p.sourceId)) return true;
    if (allowedVirtualIds.size > 0 && p.virtualFolderIds?.some((vid) => allowedVirtualIds.has(vid))) {
      return true;
    }
    return false;
  });
}

/**
 * Filters photos to a selected folder source in the Folder Tree.
 * When `selectedFolderId` is null/empty, returns all photos unchanged.
 * When `includeSubfolders` is true, also includes photos belonging to any descendant source.
 */
export function filterPhotosByFolderSelection(
  photos: PhotoAsset[],
  sources: ProjectSource[],
  selectedFolderId: string | null | undefined,
  includeSubfolders = true
): PhotoAsset[] {
  if (!selectedFolderId) return photos;
  return filterPhotosByFolderIds(photos, sources, [selectedFolderId], includeSubfolders);
}

/**
 * Computes direct photo lists, direct counts, and rollup counts for all folder sources
 * in a single O(N) pass over `photos` (zero repeated full-array scans per folder).
 */
export function buildFolderPhotoIndex(
  sources: ProjectSource[],
  photos: PhotoAsset[]
): {
  directBySourceId: Map<string, PhotoAsset[]>;
  direct: Record<string, number>;
  total: Record<string, number>;
} {
  const virtualIdSet = new Set<string>();
  const directBySourceId = new Map<string, PhotoAsset[]>();
  const direct: Record<string, number> = {};
  const childrenMap = new Map<string, string[]>();

  for (const s of sources) {
    directBySourceId.set(s.id, []);
    direct[s.id] = 0;
    if (s.kind === 'virtual') virtualIdSet.add(s.id);
    if (s.parentSourceId) {
      const list = childrenMap.get(s.parentSourceId);
      if (list) list.push(s.id);
      else childrenMap.set(s.parentSourceId, [s.id]);
    }
  }

  for (const p of photos) {
    if (p.sourceId && !virtualIdSet.has(p.sourceId)) {
      const bucket = directBySourceId.get(p.sourceId);
      if (bucket) {
        bucket.push(p);
        direct[p.sourceId] = bucket.length;
      }
    }
    if (p.virtualFolderIds && p.virtualFolderIds.length > 0) {
      for (const vid of p.virtualFolderIds) {
        if (virtualIdSet.has(vid)) {
          const bucket = directBySourceId.get(vid);
          if (bucket) {
            bucket.push(p);
            direct[vid] = bucket.length;
          }
        }
      }
    }
  }

  // Natural filename sort once per bucket
  for (const bucket of directBySourceId.values()) {
    if (bucket.length > 1) {
      bucket.sort((a, b) =>
        a.displayFilename.localeCompare(b.displayFilename, undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      );
    }
  }

  const total: Record<string, number> = {};
  const collectDescendants = (rootId: string): Set<string> => {
    const out = new Set<string>();
    const stack = [...(childrenMap.get(rootId) || [])];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (out.has(curr)) continue;
      out.add(curr);
      const kids = childrenMap.get(curr);
      if (kids) {
        for (const k of kids) stack.push(k);
      }
    }
    return out;
  };

  for (const s of sources) {
    const descendants = collectDescendants(s.id);
    if (descendants.size === 0) {
      total[s.id] = direct[s.id] || 0;
      continue;
    }
    if (s.kind === 'virtual') {
      const seenPhotoIds = new Set<string>();
      for (const p of directBySourceId.get(s.id) || []) seenPhotoIds.add(p.id);
      for (const descId of descendants) {
        for (const p of directBySourceId.get(descId) || []) seenPhotoIds.add(p.id);
      }
      total[s.id] = seenPhotoIds.size;
    } else {
      let sum = direct[s.id] || 0;
      for (const descId of descendants) {
        sum += direct[descId] || 0;
      }
      total[s.id] = sum;
    }
  }

  return { directBySourceId, direct, total };
}

/**
 * Computes direct and rollup photo counts for every folder source node.
 */
export function computeFolderTreeCounts(
  sources: ProjectSource[],
  photos: PhotoAsset[]
): { direct: Record<string, number>; total: Record<string, number> } {
  const { direct, total } = buildFolderPhotoIndex(sources, photos);
  return { direct, total };
}

/**
 * Resolves the on-disk absolute path of a ProjectSource (including nested child subfolders
 * whose `diskPath` may need to be joined from their parent root).
 */
export function resolveSourceDiskPath(
  source: ProjectSource,
  allSources: ProjectSource[]
): string {
  if (source.diskPath && source.diskPath.trim()) {
    return source.diskPath.trim();
  }
  if (!source.parentSourceId || !source.relativePath) return '';
  const byId = new Map(allSources.map((s) => [s.id, s]));
  let currentParent = byId.get(source.parentSourceId);
  const visited = new Set<string>([source.id]);
  while (currentParent && !visited.has(currentParent.id)) {
    visited.add(currentParent.id);
    if (currentParent.diskPath && currentParent.diskPath.trim()) {
      const root = currentParent.diskPath.trim().replace(/[\\/]+$/, '');
      const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
      const rel = source.relativePath
        .trim()
        .replace(/^[/\\]+|[/\\]+$/g, '')
        .replace(/[/\\]+/g, sep);
      return rel ? `${root}${sep}${rel}` : root;
    }
    currentParent = currentParent.parentSourceId ? byId.get(currentParent.parentSourceId) : undefined;
  }
  return '';
}

export interface NativeScanEntryLike {
  name: string;
  path: string;
  relativePath: string;
  size: number;
  lastModified: number;
}

/**
 * Splits a flat Electron `fs:scanDirectory` output into root-level entries and
 * discovered subfolder entries with real on-disk paths preserved.
 */
export function groupScannedEntriesBySubfolder(
  rootDirPath: string,
  entries: NativeScanEntryLike[],
  isSupportedExt: (ext: string) => boolean
): {
  rootFolderName: string;
  rootEntries: Array<{
    name: string;
    size: number;
    lastModified: number;
    diskPath: string;
  }>;
  subfolders: Array<DiscoveredSubfolder & { diskPath: string; nativeEntries: Array<{ name: string; size: number; lastModified: number; diskPath: string }> }>;
} {
  const cleanRoot = (rootDirPath || '').replace(/[\\/]+$/, '');
  const sep = cleanRoot.includes('\\') && !cleanRoot.includes('/') ? '\\' : '/';
  const rootFolderName = cleanRoot.split(/[\\/]/).filter(Boolean).pop() || 'Selected Folder';

  const rootEntries: Array<{ name: string; size: number; lastModified: number; diskPath: string }> = [];
  const subMap = new Map<
    string,
    {
      relativePath: string;
      name: string;
      depth: number;
      diskPath: string;
      nativeEntries: Array<{ name: string; size: number; lastModified: number; diskPath: string }>;
    }
  >();

  for (const entry of entries) {
    const ext = entry.name.split('.').pop()?.toUpperCase() || '';
    if (!isSupportedExt(ext)) continue;
    const relNorm = (entry.relativePath || entry.name).replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = relNorm.split('/').filter(Boolean);
    const mapped = {
      name: entry.name,
      size: entry.size,
      lastModified: entry.lastModified,
      diskPath: entry.path,
    };
    if (parts.length <= 1) {
      rootEntries.push(mapped);
    } else {
      const folderRel = parts.slice(0, -1).join('/');
      const folderName = parts[parts.length - 2];
      let bucket = subMap.get(folderRel);
      if (!bucket) {
        const diskPath = cleanRoot
          ? `${cleanRoot}${sep}${folderRel.replace(/\//g, sep)}`
          : folderRel;
        bucket = {
          relativePath: folderRel,
          name: folderName,
          depth: parts.length - 1,
          diskPath,
          nativeEntries: [],
        };
        subMap.set(folderRel, bucket);
      }
      bucket.nativeEntries.push(mapped);
    }
  }

  const subfolders = Array.from(subMap.values())
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    .map((b) => ({
      relativePath: b.relativePath,
      name: b.name,
      depth: b.depth,
      photoCount: b.nativeEntries.filter((e) => !e.name.toLowerCase().endsWith('.xmp')).length,
      dirHandle: null,
      diskPath: b.diskPath,
      nativeEntries: b.nativeEntries,
    }));

  return { rootFolderName, rootEntries, subfolders };
}

/**
 * Recomputes accurate live `photoCount` values on each source based on `photos`.
 */
export function syncSourcePhotoCounts(
  sources: ProjectSource[],
  photos: PhotoAsset[]
): ProjectSource[] {
  const virtualIdSet = new Set(sources.filter((s) => s.kind === 'virtual').map((s) => s.id));
  const counts = new Map<string, number>();
  for (const p of photos) {
    if (p.sourceId && !virtualIdSet.has(p.sourceId)) {
      counts.set(p.sourceId, (counts.get(p.sourceId) || 0) + 1);
    }
    if (p.virtualFolderIds && p.virtualFolderIds.length > 0) {
      for (const vid of p.virtualFolderIds) {
        if (virtualIdSet.has(vid)) {
          counts.set(vid, (counts.get(vid) || 0) + 1);
        }
      }
    }
  }
  let changed = false;
  const next = sources.map((s) => {
    const count = counts.get(s.id) || 0;
    if (s.photoCount === count) return s;
    changed = true;
    return { ...s, photoCount: count };
  });
  return changed ? next : sources;
}

/**
 * Ensures legacy single-source projects always expose at least one valid `ProjectSource`
 * and tags photos missing `sourceId` so multi-source management works seamlessly right away.
 */
export function ensureProjectSources(
  folderName: string,
  dirHandle: any | null | undefined,
  photos: PhotoAsset[],
  existingSources?: ProjectSource[]
): { sources: ProjectSource[]; photos: PhotoAsset[] } {
  if (Array.isArray(existingSources) && existingSources.length > 0) {
    const fallbackSource = existingSources[0];
    let photosChanged = false;
    const nextPhotos = photos.map((p) => {
      if (p.sourceId) return p;
      photosChanged = true;
      return {
        ...p,
        sourceId: fallbackSource.id,
        sourceLabel: fallbackSource.name,
      };
    });
    const finalPhotos = photosChanged ? nextPhotos : photos;
    return {
      sources: syncSourcePhotoCounts(existingSources, finalPhotos),
      photos: finalPhotos,
    };
  }

  if (photos.length === 0) {
    return { sources: [], photos };
  }

  const allSample = photos.every((p) => Boolean(p.isSample));
  const defaultSource = createProjectSource({
    id: `src_default_${folderName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}`,
    name: folderName || (allSample ? 'Sample Catalog' : 'Imported Source'),
    kind: allSample ? 'sample' : dirHandle ? 'folder' : 'files',
    dirHandle: dirHandle ?? null,
    photoCount: photos.length,
  });

  const nextPhotos = photos.map((p) => ({
    ...p,
    sourceId: p.sourceId || defaultSource.id,
    sourceLabel: p.sourceLabel || defaultSource.name,
  }));

  return { sources: [defaultSource], photos: nextPhotos };
}

/**
 * Canonical cross-platform absolute disk path key for deduplication across scans & resyncs.
 * Normalizes backslashes, dot segments (`.` / `..`), duplicate slashes, trailing slashes,
 * and lowercases for Windows filesystem case-insensitivity.
 */
export function normalizeCanonicalDiskPath(rawPath?: string | null): string {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let normalized = rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!normalized) return '';
  // Preserve Windows drive root (e.g. "c:") or leading slash for POSIX
  const hasLeadingSlash = normalized.startsWith('/');
  const segments = normalized.split('/');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0 && !/^[a-zA-Z]:$/.test(resolved[resolved.length - 1])) {
        resolved.pop();
      }
      continue;
    }
    resolved.push(seg);
  }
  const joined = (hasLeadingSlash ? '/' : '') + resolved.join('/');
  return joined.replace(/\/+$/, '').toLowerCase();
}

export function getPhotoDedupKey(photo: PhotoAsset): string {
  const pathKey = normalizeCanonicalDiskPath(photo.filePath || photo.nefPath || photo.jpgPath);
  if (pathKey) return `path:${pathKey}`;
  const mod = typeof photo.lastModified === 'number' && Number.isFinite(photo.lastModified) ? photo.lastModified : 0;
  return `sig:${photo.displayFilename.trim().toLowerCase()}::${photo.fileSize || 0}::${mod}`;
}

/**
/**
 * Canonical normalized path helper used consistently for cross-source deduplication.
 */
export function normPath(p?: string): string {
  return normalizeCanonicalDiskPath(p);
}

function scorePhotoRichness(p: PhotoAsset): number {
  let score = 0;
  score += (p.categoryIds?.length || 0) * 10;
  score += (p.virtualFolderIds?.length || 0) * 5;
  if (p.rating > 0) score += 4;
  if (p.rejected) score += 3;
  if ((p.rotation || 0) !== 0) score += 2;
  if (p.thumbnailUrl) score += 1;
  return score;
}

function mergeDuplicatePhotos(primary: PhotoAsset, secondary: PhotoAsset): PhotoAsset {
  const mergedTags = Array.from(new Set([...(primary.categoryIds || []), ...(secondary.categoryIds || [])]));
  const mergedVirtual = Array.from(
    new Set([...(primary.virtualFolderIds || []), ...(secondary.virtualFolderIds || [])])
  );
  return {
    ...primary,
    categoryIds: mergedTags,
    ...(mergedVirtual.length > 0 ? { virtualFolderIds: mergedVirtual } : {}),
    rating: Math.max(primary.rating || 0, secondary.rating || 0),
    rejected: Boolean(primary.rejected || secondary.rejected),
    rotation: primary.rotation || secondary.rotation || 0,
    filePath: primary.filePath || secondary.filePath,
    nefPath: primary.nefPath || secondary.nefPath,
    jpgPath: primary.jpgPath || secondary.jpgPath,
    editedPath: primary.editedPath || secondary.editedPath,
    thumbnailUrl: primary.thumbnailUrl || secondary.thumbnailUrl,
    fullResUrl: primary.fullResUrl || secondary.fullResUrl,
  };
}

/**
 * Returns only top-level root folder sources whose canonical disk path is NOT already
 * contained inside another root folder source (so a recursive Resync scans each tree once).
 */
export function getTopLevelResyncRoots(sources: ProjectSource[]): ProjectSource[] {
  const folderRoots = sources.filter((s) => s.kind === 'folder' && !s.parentSourceId);
  const withPaths = folderRoots.map((s) => ({
    source: s,
    norm: normPath(resolveSourceDiskPath(s, sources)),
  }));
  // Sort shortest path first so parent roots precede nested roots
  withPaths.sort((a, b) => a.norm.length - b.norm.length);

  const kept: Array<{ source: ProjectSource; norm: string }> = [];
  for (const item of withPaths) {
    if (!item.norm) {
      kept.push(item);
      continue;
    }
    const isInsideExisting = kept.some(
      (parent) => parent.norm && item.norm !== parent.norm && item.norm.startsWith(`${parent.norm}/`)
    );
    if (!isInsideExisting) {
      kept.push(item);
    }
  }
  return kept.map((k) => k.source);
}

/**
 * Sanitizes a catalog photo list by removing duplicate entries across ALL canonical disk
 * path fields (`filePath`, `nefPath`, `jpgPath`) or file signatures, keeping the entry with
 * the richest user metadata (tags, rating, rejected status) and merging missing metadata.
 */
export function deduplicatePhotos(photos: PhotoAsset[]): {
  photos: PhotoAsset[];
  removedCount: number;
  repairedIds: number;
} {
  const keyToIndex = new Map<string, number>();
  const seenIds = new Set<string>();
  const out: PhotoAsset[] = [];
  let removedCount = 0;
  let repairedIds = 0;

  for (const photo of photos) {
    const pathKeys = [
      normPath(photo.filePath),
      normPath(photo.nefPath),
      normPath(photo.jpgPath),
    ].filter(Boolean);
    const dedupKey = getPhotoDedupKey(photo);
    const allKeys = pathKeys.length > 0 ? [...pathKeys, dedupKey] : [dedupKey];

    let existingIdx: number | undefined;
    for (const k of allKeys) {
      const idx = keyToIndex.get(k);
      if (idx !== undefined) {
        existingIdx = idx;
        break;
      }
    }

    if (existingIdx !== undefined) {
      removedCount++;
      const current = out[existingIdx];
      const keepNew = scorePhotoRichness(photo) > scorePhotoRichness(current);
      const merged = keepNew
        ? mergeDuplicatePhotos({ ...photo, id: current.id }, current)
        : mergeDuplicatePhotos(current, photo);
      out[existingIdx] = merged;
      for (const k of allKeys) keyToIndex.set(k, existingIdx);
      continue;
    }

    let finalId = photo.id;
    let stored = photo;
    if (!finalId || seenIds.has(finalId)) {
      repairedIds++;
      const prefix = photo.sourceId ? `${photo.sourceId}::` : 'dedup_';
      let attempt = 1;
      do {
        finalId = `${prefix}${photo.id || photo.basename}_${attempt++}_${Math.random().toString(36).slice(2, 6)}`;
      } while (seenIds.has(finalId));
      stored = { ...photo, id: finalId };
    }
    const idx = out.length;
    out.push(stored);
    seenIds.add(finalId);
    for (const k of allKeys) keyToIndex.set(k, idx);
  }

  return { photos: out, removedCount, repairedIds };
}

/**
 * Appends incoming assets from a new source into an existing catalog without ID collisions
 * or duplicates across normalized absolute disk paths / file signatures.
 */
export function mergeIncomingSourcePhotos(
  existingPhotos: PhotoAsset[],
  incomingAssets: PhotoAsset[],
  sourceId: string,
  sourceLabel: string
): {
  nextPhotos: PhotoAsset[];
  addedAssets: PhotoAsset[];
  skippedDuplicates: number;
} {
  const existingIds = new Set(existingPhotos.map((p) => p.id));
  const existingGlobalKeys = new Set(existingPhotos.map((p) => getPhotoDedupKey(p)));
  const existingKeysInSource = new Set(
    existingPhotos
      .filter((p) => p.sourceId === sourceId)
      .map((p) => `${p.displayFilename.toLowerCase()}::${p.fileSize}`)
  );

  const addedAssets: PhotoAsset[] = [];
  let skippedDuplicates = 0;

  for (const raw of incomingAssets) {
    const globalKey = getPhotoDedupKey(raw);
    const sourceDupKey = `${raw.displayFilename.toLowerCase()}::${raw.fileSize}`;
    if (existingGlobalKeys.has(globalKey) || existingKeysInSource.has(sourceDupKey)) {
      skippedDuplicates++;
      continue;
    }
    existingGlobalKeys.add(globalKey);
    existingKeysInSource.add(sourceDupKey);

    let finalId = raw.id;
    if (!finalId || existingIds.has(finalId)) {
      finalId = `${sourceId}::${raw.id || raw.basename}`;
    }
    let attempt = 1;
    while (existingIds.has(finalId)) {
      finalId = `${sourceId}::${raw.id || raw.basename}_${attempt++}`;
    }
    existingIds.add(finalId);

    addedAssets.push({
      ...raw,
      id: finalId,
      sourceId,
      sourceLabel,
    });
  }

  return {
    nextPhotos:
      addedAssets.length > 0 ? [...existingPhotos, ...addedAssets] : existingPhotos,
    addedAssets,
    skippedDuplicates,
  };
}

/**
 * Removes a source and all photos belonging to it.
 * Removing a PARENT source cascades to all its child subfolder sources;
 * removing a CHILD subfolder removes only that child independently.
 */
export function removeProjectSource(
  sources: ProjectSource[],
  photos: PhotoAsset[],
  sourceId: string
): { nextSources: ProjectSource[]; nextPhotos: PhotoAsset[]; removedCount: number; removedSourceIds: string[] } {
  const target = sources.find((s) => s.id === sourceId);
  const descendants = getDescendantSourceIds(sources, sourceId);
  descendants.add(sourceId);
  const nextSources = sources.filter((s) => !descendants.has(s.id));

  // Virtual folder deletion is ALWAYS non-destructive: keep photos intact, strip only virtual grouping IDs.
  if (target?.kind === 'virtual') {
    const nextPhotos = removeVirtualFolderIdsFromPhotos(photos, descendants);
    return {
      nextSources,
      nextPhotos,
      removedCount: 0,
      removedSourceIds: Array.from(descendants),
    };
  }

  const nextPhotos = photos.filter((p) => !p.sourceId || !descendants.has(p.sourceId));
  return {
    nextSources,
    nextPhotos,
    removedCount: photos.length - nextPhotos.length,
    removedSourceIds: Array.from(descendants),
  };
}

/**
 * Creates a new virtual folder source (metadata-only, nothing created on disk).
 */
export function createVirtualFolder(
  name: string,
  parentSourceId?: string,
  sources: ProjectSource[] = []
): ProjectSource {
  const trimmed = name.trim() || 'New Virtual Folder';
  const parent = parentSourceId ? sources.find((s) => s.id === parentSourceId && s.kind === 'virtual') : undefined;
  const parentPath = parent ? getVirtualFolderPath(parent, sources) : '';
  const relativePath = parentPath ? `${parentPath}/${trimmed}` : trimmed;
  return createProjectSource({
    id: `vdir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    kind: 'virtual',
    dirHandle: null,
    photoCount: 0,
    ...(parent ? { parentSourceId: parent.id } : {}),
    relativePath,
  });
}

/**
 * Builds the full nested virtual folder path (e.g. "Client Selects/Hero Shots") by walking parentSourceId.
 */
export function getVirtualFolderPath(
  source: ProjectSource,
  allSources: ProjectSource[]
): string {
  if (source.kind !== 'virtual') return '';
  const byId = new Map(allSources.map((s) => [s.id, s]));
  const segments: string[] = [];
  let curr: ProjectSource | undefined = source;
  const visited = new Set<string>();
  while (curr && curr.kind === 'virtual' && !visited.has(curr.id)) {
    visited.add(curr.id);
    const cleanName = (curr.name || '').trim();
    if (cleanName) segments.unshift(cleanName);
    curr = curr.parentSourceId ? byId.get(curr.parentSourceId) : undefined;
  }
  return segments.join('/');
}

/**
 * Assigns photos to a virtual folder purely in project metadata without altering filePath or sourceId.
 */
export function assignPhotosToVirtualFolder(
  photos: PhotoAsset[],
  photoIds: readonly string[],
  virtualFolderId: string
): { nextPhotos: PhotoAsset[]; addedCount: number } {
  const idSet = new Set(photoIds);
  if (idSet.size === 0 || !virtualFolderId) return { nextPhotos: photos, addedCount: 0 };
  let addedCount = 0;
  const nextPhotos = photos.map((p) => {
    if (!idSet.has(p.id)) return p;
    const existing = p.virtualFolderIds || [];
    if (existing.includes(virtualFolderId)) return p;
    addedCount++;
    return {
      ...p,
      virtualFolderIds: [...existing, virtualFolderId],
    };
  });
  return { nextPhotos: addedCount > 0 ? nextPhotos : photos, addedCount };
}

/**
 * Strips one or more virtual folder IDs from photos without removing or modifying disk paths.
 */
export function removeVirtualFolderIdsFromPhotos(
  photos: PhotoAsset[],
  removedIds: ReadonlySet<string>
): PhotoAsset[] {
  if (removedIds.size === 0) return photos;
  let changed = false;
  const nextPhotos = photos.map((p) => {
    if (!p.virtualFolderIds || p.virtualFolderIds.length === 0) return p;
    const filtered = p.virtualFolderIds.filter((vid) => !removedIds.has(vid));
    if (filtered.length === p.virtualFolderIds.length) return p;
    changed = true;
    return {
      ...p,
      virtualFolderIds: filtered.length > 0 ? filtered : undefined,
    };
  });
  return changed ? nextPhotos : photos;
}

export type FolderMoveCheckResult =
  | { allowed: true }
  | { allowed: false; reason: 'self' | 'same-parent' | 'cycle' | 'incompatible' | 'missing' };

/**
 * Validates whether `draggedId` can be nested inside `targetId` (or promoted to root when `targetId === null`).
 * Prevents self-drops, no-op drops onto current parent, ancestor-into-descendant cycles,
 * and accidental mixing of real Disk Folders with Virtual Folders.
 */
export function canMoveFolderIntoTarget(
  sources: ProjectSource[],
  draggedId: string,
  targetId: string | null
): FolderMoveCheckResult {
  const dragged = sources.find((s) => s.id === draggedId);
  if (!dragged) return { allowed: false, reason: 'missing' };

  if (targetId === null) {
    if (!dragged.parentSourceId) return { allowed: false, reason: 'same-parent' };
    return { allowed: true };
  }

  if (draggedId === targetId) return { allowed: false, reason: 'self' };
  const target = sources.find((s) => s.id === targetId);
  if (!target) return { allowed: false, reason: 'missing' };

  // Strict type guard: virtual <-> virtual, disk <-> disk
  const draggedIsVirtual = dragged.kind === 'virtual';
  const targetIsVirtual = target.kind === 'virtual';
  if (draggedIsVirtual !== targetIsVirtual) {
    return { allowed: false, reason: 'incompatible' };
  }
  if (!draggedIsVirtual && target.kind !== 'folder') {
    return { allowed: false, reason: 'incompatible' };
  }

  if (dragged.parentSourceId === targetId) {
    return { allowed: false, reason: 'same-parent' };
  }

  const descendants = getDescendantSourceIds(sources, draggedId);
  if (descendants.has(targetId)) {
    return { allowed: false, reason: 'cycle' };
  }

  return { allowed: true };
}

function replacePathPrefix(fullPath: string | undefined, oldPrefix: string, newPrefix: string): string | undefined {
  if (!fullPath || !oldPrefix || !newPrefix) return fullPath;
  const oldNorm = oldPrefix.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
  const fullNorm = fullPath.replace(/\\/g, '/');
  const fullCmp = fullNorm.toLowerCase();
  if (fullCmp === oldNorm) return newPrefix;
  if (fullCmp.startsWith(oldNorm + '/')) {
    const sep = newPrefix.includes('\\') && !newPrefix.includes('/') ? '\\' : '/';
    const tail = fullNorm.slice(oldNorm.length + 1).replace(/\//g, sep);
    return `${newPrefix.replace(/[\\/]+$/, '')}${sep}${tail}`;
  }
  return fullPath;
}

/**
 * Re-parents a virtual folder (to another virtual folder or to root when `newParentId === null`)
 * and updates `relativePath` for itself and all descendants with zero disk I/O.
 */
export function moveVirtualFolderInTree(
  sources: ProjectSource[],
  draggedId: string,
  newParentId: string | null
): ProjectSource[] {
  const check = canMoveFolderIntoTarget(sources, draggedId, newParentId);
  if (!check.allowed) return sources;

  const updatedParent = sources.map((s) =>
    s.id === draggedId
      ? {
          ...s,
          ...(newParentId ? { parentSourceId: newParentId } : { parentSourceId: undefined }),
        }
      : s
  );

  const affected = getDescendantSourceIds(updatedParent, draggedId);
  affected.add(draggedId);

  return updatedParent.map((s) => {
    if (!affected.has(s.id)) return s;
    return {
      ...s,
      relativePath: getVirtualFolderPath(s, updatedParent),
    };
  });
}

/**
 * Synchronously updates `parentSourceId`, `diskPath`, `rootPath`, `relativePath`,
 * and photo paths (`filePath`, `nefPath`, `jpgPath`, `editedPath`) after a Disk Folder
 * has been moved on disk into `newRootDiskPath`.
 */
export function applyDiskFolderMoveUpdates(
  sources: ProjectSource[],
  photos: PhotoAsset[],
  draggedId: string,
  newParentId: string | null,
  newDiskPath: string
): { nextSources: ProjectSource[]; nextPhotos: PhotoAsset[] } {
  const dragged = sources.find((s) => s.id === draggedId);
  if (!dragged) return { nextSources: sources, nextPhotos: photos };

  const oldDiskPath = resolveSourceDiskPath(dragged, sources);
  const cleanNewDisk = newDiskPath.trim().replace(/[\\/]+$/, '');
  const descendants = getDescendantSourceIds(sources, draggedId);
  const affectedIds = new Set<string>([draggedId, ...descendants]);

  const targetParent = newParentId ? sources.find((s) => s.id === newParentId) : undefined;
  const nextRootRel = targetParent
    ? [targetParent.relativePath, dragged.name].filter(Boolean).join('/')
    : undefined;

  const nextSources = sources.map((s) => {
    if (!affectedIds.has(s.id)) return s;
    const rebasedDisk = oldDiskPath
      ? replacePathPrefix(resolveSourceDiskPath(s, sources), oldDiskPath, cleanNewDisk)
      : s.id === draggedId
      ? cleanNewDisk
      : s.diskPath;

    if (s.id === draggedId) {
      return {
        ...s,
        parentSourceId: newParentId || undefined,
        diskPath: rebasedDisk || cleanNewDisk,
        rootPath: rebasedDisk || cleanNewDisk,
        relativePath: nextRootRel,
      };
    }

    const childRel =
      targetParent && targetParent.diskPath && rebasedDisk
        ? rebasedDisk
            .replace(/\\/g, '/')
            .slice(targetParent.diskPath.replace(/\\/g, '/').replace(/\/+$/, '').length + 1)
        : s.relativePath;

    return {
      ...s,
      diskPath: rebasedDisk || s.diskPath,
      rootPath: rebasedDisk || s.rootPath,
      relativePath: childRel || s.relativePath,
    };
  });

  const nextPhotos = oldDiskPath
    ? photos.map((p) => {
        if (!p.sourceId || !affectedIds.has(p.sourceId)) return p;
        return {
          ...p,
          filePath: replacePathPrefix(p.filePath, oldDiskPath, cleanNewDisk),
          nefPath: replacePathPrefix(p.nefPath, oldDiskPath, cleanNewDisk),
          jpgPath: replacePathPrefix(p.jpgPath, oldDiskPath, cleanNewDisk),
          editedPath: replacePathPrefix(p.editedPath, oldDiskPath, cleanNewDisk),
        };
      })
    : photos;

  return { nextSources, nextPhotos };
}

/**
 * Updates folder name, marks `isRenamed: true`, and rebases `diskPath`/`rootPath`/`relativePath`/photo paths
 * after a Disk Folder rename on disk.
 */
export function applyDiskFolderRenameUpdates(
  sources: ProjectSource[],
  photos: PhotoAsset[],
  sourceId: string,
  newName: string,
  newDiskPath?: string
): { nextSources: ProjectSource[]; nextPhotos: PhotoAsset[] } {
  const trimmed = newName.trim();
  if (!trimmed) return { nextSources: sources, nextPhotos: photos };
  const target = sources.find((s) => s.id === sourceId);
  if (!target) return { nextSources: sources, nextPhotos: photos };

  // Virtual folder rename (metadata only)
  if (target.kind === 'virtual') {
    const renamed = sources.map((s) => (s.id === sourceId ? { ...s, name: trimmed } : s));
    const affected = getDescendantSourceIds(renamed, sourceId);
    affected.add(sourceId);
    const nextSources = renamed.map((s) =>
      affected.has(s.id) ? { ...s, relativePath: getVirtualFolderPath(s, renamed) } : s
    );
    return { nextSources, nextPhotos: photos };
  }

  const oldDiskPath = resolveSourceDiskPath(target, sources);
  const cleanNewDisk = (newDiskPath || '').trim().replace(/[\\/]+$/, '');
  const hasRebase = Boolean(oldDiskPath && cleanNewDisk && oldDiskPath.toLowerCase() !== cleanNewDisk.toLowerCase());
  const descendants = getDescendantSourceIds(sources, sourceId);
  const affectedIds = new Set<string>([sourceId, ...descendants]);

  const parentRelParts = (target.relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const updatedTargetRel =
    parentRelParts.length > 0 ? [...parentRelParts.slice(0, -1), trimmed].join('/') : target.relativePath;

  const nextSources = sources.map((s) => {
    if (!affectedIds.has(s.id)) return s;
    const rebasedDisk = hasRebase
      ? replacePathPrefix(resolveSourceDiskPath(s, sources), oldDiskPath, cleanNewDisk)
      : s.diskPath;
    if (s.id === sourceId) {
      return {
        ...s,
        name: trimmed,
        isRenamed: true,
        ...(rebasedDisk ? { diskPath: rebasedDisk, rootPath: rebasedDisk } : {}),
        ...(updatedTargetRel ? { relativePath: updatedTargetRel } : {}),
      };
    }
    return {
      ...s,
      ...(rebasedDisk ? { diskPath: rebasedDisk, rootPath: rebasedDisk } : {}),
    };
  });

  const nextPhotos = photos.map((p) => {
    if (!p.sourceId || !affectedIds.has(p.sourceId)) return p;
    const updatedPaths = hasRebase
      ? {
          filePath: replacePathPrefix(p.filePath, oldDiskPath, cleanNewDisk),
          nefPath: replacePathPrefix(p.nefPath, oldDiskPath, cleanNewDisk),
          jpgPath: replacePathPrefix(p.jpgPath, oldDiskPath, cleanNewDisk),
          editedPath: replacePathPrefix(p.editedPath, oldDiskPath, cleanNewDisk),
        }
      : {};
    return {
      ...p,
      ...updatedPaths,
      ...(p.sourceId === sourceId ? { sourceLabel: trimmed } : {}),
    };
  });

  return { nextSources, nextPhotos };
}

/**
 * Returns ONLY the photos belonging directly to `source` (not recursive descendants).
 */
export function getDirectPhotosInFolder(
  photos: PhotoAsset[],
  source: ProjectSource
): PhotoAsset[] {
  if (source.kind === 'virtual') {
    return photos.filter((p) => p.virtualFolderIds?.includes(source.id));
  }
  return photos.filter((p) => p.sourceId === source.id);
}

/**
 * Produces a short, readable muted path subtitle for a root source folder (e.g. "D:/Shoots/Wedding").
 */
export function getFolderShortSubtitle(source: ProjectSource, allSources: ProjectSource[]): string {
  if (source.kind === 'virtual') return '';
  const disk = resolveSourceDiskPath(source, allSources);
  if (!disk) return '';
  const norm = disk.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = norm.split('/').filter(Boolean);
  if (parts.length <= 3) return norm;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

/**
 * Renames a source and updates `sourceLabel` on matching photos.
 */
export function renameProjectSource(
  sources: ProjectSource[],
  photos: PhotoAsset[],
  sourceId: string,
  newName: string
): { nextSources: ProjectSource[]; nextPhotos: PhotoAsset[] } {
  const trimmed = newName.trim();
  if (!trimmed) return { nextSources: sources, nextPhotos: photos };

  const nextSources = sources.map((s) =>
    s.id === sourceId ? { ...s, name: trimmed } : s
  );
  const nextPhotos = photos.map((p) =>
    p.sourceId === sourceId ? { ...p, sourceLabel: trimmed } : p
  );
  return { nextSources, nextPhotos };
}

/**
 * Toggles visibility (`enabled`) of a source without deleting its photos or tags.
 * Toggling a PARENT source cascades the new visibility state to all child subfolders;
 * toggling a CHILD subfolder acts independently without affecting the parent or siblings.
 */
export function toggleProjectSourceEnabled(
  sources: ProjectSource[],
  sourceId: string
): ProjectSource[] {
  const target = sources.find((s) => s.id === sourceId);
  if (!target) return sources;
  const nextEnabled = !target.enabled;
  const descendants = getDescendantSourceIds(sources, sourceId);
  descendants.add(sourceId);
  return sources.map((s) =>
    descendants.has(s.id) ? { ...s, enabled: nextEnabled } : s
  );
}

/**
 * Computes the set of disabled source IDs for fast O(1) filtering before culling views.
 */
export function getDisabledSourceIds(sources: ProjectSource[]): Set<string> {
  const disabled = new Set<string>();
  for (const s of sources) {
    if (!s.enabled) disabled.add(s.id);
  }
  return disabled;
}

/**
 * Filters out photos whose source is currently hidden (`enabled === false`).
 */
export function filterPhotosByEnabledSources(
  photos: PhotoAsset[],
  sources: ProjectSource[]
): PhotoAsset[] {
  const disabled = getDisabledSourceIds(sources);
  if (disabled.size === 0) return photos;
  return photos.filter((p) => !p.sourceId || !disabled.has(p.sourceId));
}

/**
 * Reconciles a re-scanned folder source using canonical absolute disk path deduplication
 * across the ENTIRE project so nested subfolders never re-ingest duplicate files.
 * Preserves tags, ratings, rejects, and rotations on matching files, updates disk bindings
 * in place, and optionally prunes source records whose files no longer exist on disk.
 */
export function reconcileResyncedSourcePhotos(
  existingPhotos: PhotoAsset[],
  freshAssets: PhotoAsset[],
  sourceId: string,
  sourceLabel: string,
  options?: { pruneMissingInSource?: boolean }
): {
  nextPhotos: PhotoAsset[];
  newlyAdded: PhotoAsset[];
  preservedCount: number;
  reboundPathCount: number;
  prunedCount: number;
} {
  const normRel = (p?: string) => (p || '').trim().replace(/\\/g, '/').toLowerCase();
  const existingByCanonical = new Map<string, PhotoAsset>();
  const existingByRel = new Map<string, PhotoAsset>();
  const existingByName = new Map<string, PhotoAsset>();
  const existingIds = new Set(existingPhotos.map((p) => p.id));

  for (const p of existingPhotos) {
    // Register ALL project photos by canonical disk path (prevents root <-> subfolder duplication)
    const keys = [
      normalizeCanonicalDiskPath(p.filePath),
      normalizeCanonicalDiskPath(p.nefPath),
      normalizeCanonicalDiskPath(p.jpgPath),
    ];
    for (const k of keys) {
      if (k && !existingByCanonical.has(k)) {
        existingByCanonical.set(k, p);
      }
    }
    if (p.sourceId === sourceId) {
      const relKey = normRel(p.relativePath);
      if (relKey) existingByRel.set(relKey, p);
      existingByName.set(p.displayFilename.toLowerCase(), p);
    }
  }

  const newlyAdded: PhotoAsset[] = [];
  const fileUpdates = new Map<string, Partial<PhotoAsset>>();
  const matchedExistingIds = new Set<string>();
  const seenFreshCanonical = new Set<string>();
  let preservedCount = 0;
  let reboundPathCount = 0;

  for (const fresh of freshAssets) {
    const freshCanonicalKeys = [
      normalizeCanonicalDiskPath(fresh.filePath),
      normalizeCanonicalDiskPath(fresh.nefPath),
      normalizeCanonicalDiskPath(fresh.jpgPath),
    ].filter(Boolean);

    // Skip duplicates within the fresh scan batch itself
    if (freshCanonicalKeys.some((k) => seenFreshCanonical.has(k))) {
      continue;
    }
    for (const k of freshCanonicalKeys) seenFreshCanonical.add(k);

    let existing: PhotoAsset | undefined;
    for (const k of freshCanonicalKeys) {
      const hit = existingByCanonical.get(k);
      if (hit) {
        existing = hit;
        break;
      }
    }
    if (!existing) {
      const relKey = normRel(fresh.relativePath);
      existing = relKey ? existingByRel.get(relKey) : undefined;
      if (!existing && (!relKey || !relKey.includes('/'))) {
        const nameKey = fresh.displayFilename.toLowerCase();
        const candidate = existingByName.get(nameKey);
        if (
          candidate &&
          !candidate.filePath &&
          !candidate.nefPath &&
          !candidate.jpgPath &&
          (!candidate.relativePath || !normRel(candidate.relativePath).includes('/'))
        ) {
          existing = candidate;
        }
      }
    }

    if (existing) {
      if (!matchedExistingIds.has(existing.id)) {
        matchedExistingIds.add(existing.id);
        preservedCount++;
      }
      const nextFilePath = fresh.filePath || existing.filePath;
      const nextNefPath = fresh.nefPath || existing.nefPath;
      const nextJpgPath = fresh.jpgPath || existing.jpgPath;
      const nextEditedPath = fresh.editedPath || existing.editedPath;
      const nextRelPath = fresh.relativePath || existing.relativePath;
      const nextNefFilename = fresh.nefFilename ?? existing.nefFilename;
      const nextJpgFilename = fresh.jpgFilename ?? existing.jpgFilename;
      const nextHasRaw = Boolean(nextNefPath || nextNefFilename);
      const nextHasJpg = Boolean(nextJpgPath || nextJpgFilename);
      const nextFormat =
        nextHasRaw && nextHasJpg
          ? 'RAW+JPG'
          : nextHasRaw
            ? 'RAW'
            : fresh.format ?? existing.format;
      const isRawFormat =
        nextFormat === 'RAW' || nextFormat === 'NEF' || nextFormat === 'RAW+JPG';
      const nextDisplayFilename = isRawFormat
        ? nextNefFilename ||
          (nextNefPath ? nextNefPath.replace(/\\/g, '/').split('/').pop() : '') ||
          existing.displayFilename
        : nextJpgFilename || fresh.displayFilename || existing.displayFilename;
      if (
        (fresh.filePath && fresh.filePath !== existing.filePath) ||
        (fresh.nefPath && fresh.nefPath !== existing.nefPath) ||
        (fresh.jpgPath && fresh.jpgPath !== existing.jpgPath) ||
        (fresh.relativePath && fresh.relativePath !== existing.relativePath)
      ) {
        reboundPathCount++;
      }
      fileUpdates.set(existing.id, {
        ...(nextFilePath ? { filePath: nextFilePath } : {}),
        ...(nextNefPath ? { nefPath: nextNefPath } : {}),
        ...(nextJpgPath ? { jpgPath: nextJpgPath } : {}),
        ...(nextEditedPath ? { editedPath: nextEditedPath } : {}),
        ...(nextRelPath ? { relativePath: nextRelPath } : {}),
        displayFilename: nextDisplayFilename,
        nefFilename: nextNefFilename,
        jpgFilename: nextJpgFilename,
        rawExtension: fresh.rawExtension ?? existing.rawExtension,
        format: nextFormat,
        nefFile: fresh.nefFile ?? existing.nefFile,
        jpgFile: fresh.jpgFile ?? existing.jpgFile,
        nefHandle: fresh.nefHandle ?? existing.nefHandle,
        jpgHandle: fresh.jpgHandle ?? existing.jpgHandle,
        hasXmpSidecar: fresh.hasXmpSidecar ?? existing.hasXmpSidecar,
        xmpModifiedAt: fresh.xmpModifiedAt ?? existing.xmpModifiedAt,
        xmpFileName: fresh.xmpFileName ?? existing.xmpFileName,
        xmpCrop: fresh.xmpCrop ?? existing.xmpCrop,
        xmpAdjustments: fresh.xmpAdjustments ?? existing.xmpAdjustments,
        xmpCssFilter: fresh.xmpCssFilter ?? existing.xmpCssFilter,
        editedFileName: fresh.editedFileName ?? existing.editedFileName,
        editedPreviewUrl: fresh.editedPreviewUrl ?? existing.editedPreviewUrl,
        editedFile: fresh.editedFile ?? existing.editedFile,
        hasRenderedEdit: fresh.hasRenderedEdit ?? existing.hasRenderedEdit,
        isEdited: fresh.isEdited ?? existing.isEdited,
        ...(existing.sourceId === sourceId ? { sourceLabel } : {}),
      });
    } else {
      let finalId = fresh.id;
      if (existingIds.has(finalId)) {
        finalId = `${sourceId}::${fresh.id}`;
      }
      let attempt = 1;
      while (existingIds.has(finalId)) {
        finalId = `${sourceId}::${fresh.id}_${attempt++}`;
      }
      existingIds.add(finalId);
      for (const k of freshCanonicalKeys) {
        existingByCanonical.set(k, { ...fresh, id: finalId, sourceId, sourceLabel });
      }
      newlyAdded.push({
        ...fresh,
        id: finalId,
        sourceId,
        sourceLabel,
      });
    }
  }

  let prunedCount = 0;
  const shouldPrune = Boolean(options?.pruneMissingInSource);
  const updatedExisting: PhotoAsset[] = [];

  for (const p of existingPhotos) {
    if (
      shouldPrune &&
      p.sourceId === sourceId &&
      !p.isSample &&
      !matchedExistingIds.has(p.id) &&
      Boolean(p.filePath || p.nefPath || p.jpgPath)
    ) {
      prunedCount++;
      continue;
    }
    const upd = fileUpdates.get(p.id);
    updatedExisting.push(upd ? { ...p, ...upd } : p);
  }

  const combined =
    newlyAdded.length > 0 ? [...updatedExisting, ...newlyAdded] : updatedExisting;
  const cleaned = deduplicatePhotos(combined);
  const repaired = repairCorruptedRawFilenames(cleaned.photos);

  return {
    nextPhotos: repaired.photos,
    newlyAdded,
    preservedCount,
    reboundPathCount,
    prunedCount: prunedCount + cleaned.removedCount,
  };
}

export interface IncrementalResyncDiffResult {
  nextPhotos: PhotoAsset[];
  newlyAdded: PhotoAsset[];
  modifiedPhotos: PhotoAsset[];
  removedPhotos: PhotoAsset[];
  excludedByRejection: PhotoAsset[];
  relinkedByFingerprintCount: number;
  unchangedCount: number;
  preservedCount: number;
  reboundPathCount: number;
  prunedCount: number;
  isNoOp: boolean;
}

function normalizeRelFolderForMatch(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
}

function extractRelativeFolderKey(photo: PhotoAsset): string {
  const rel = (photo.relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const idx = rel.lastIndexOf('/');
  if (idx <= 0) return '';
  return normalizeRelFolderForMatch(rel.slice(0, idx));
}

/**
 * Strict 3-way incremental disk diff for fast `Resync`:
 * - **Unchanged**: canonical path matches an existing project photo with matching `fileSize`
 *   and `lastModified` -> preserves exact object reference (never re-ingests / never re-queues).
 * - **Modified**: canonical path matches, but `fileSize` or `lastModified` changed -> updates
 *   in place and flags for single-pass thumbnail refresh.
 * - **New**: canonical path does not exist anywhere in the project -> added once (unless inside
 *   a previously rejected subfolder or matching rejectedPhotoKeys).
 * - **Relocated**: if a new file's `fileFingerprint` matches `tagBindings` or a missing photo
 *   being pruned in this same pass, automatically retains all tags, rating, and rejected state.
 * - **Missing**: tracked under `rootDiskPath` (or `sourceId`) but no longer on disk -> pruned
 *   and returned in `removedPhotos` so caller can revoke their Blob URLs cleanly.
 */
export function computeIncrementalResyncDiff(
  existingPhotos: PhotoAsset[],
  freshAssets: PhotoAsset[],
  sourceId: string,
  sourceLabel: string,
  options?: {
    rootDiskPath?: string;
    pruneMissingInSource?: boolean;
    rejectedSubfolders?: string[];
    rejectedPhotoKeys?: string[];
    tagBindings?: Record<string, FileTagBinding>;
  }
): IncrementalResyncDiffResult {
  const normRoot = options?.rootDiskPath
    ? normalizeCanonicalDiskPath(options.rootDiskPath).replace(/\/+$/, '')
    : '';
  const rootPrefix = normRoot ? `${normRoot}/` : '';

  const rejectedSubSet = new Set(
    (options?.rejectedSubfolders || []).map((s) => normalizeRelFolderForMatch(s)).filter(Boolean)
  );
  const rejectedPhotoSet = new Set(
    (options?.rejectedPhotoKeys || []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );

  const isInRejectedSubfolder = (photo: PhotoAsset): boolean => {
    if (rejectedSubSet.size === 0) return false;
    const relFolder = extractRelativeFolderKey(photo);
    if (!relFolder) return false;
    if (rejectedSubSet.has(relFolder)) return true;
    for (const rej of rejectedSubSet) {
      if (relFolder.startsWith(`${rej}/`)) return true;
    }
    return false;
  };

  const isPhotoExplicitlyRejected = (photo: PhotoAsset): boolean => {
    if (rejectedPhotoSet.size === 0) return false;
    const fp = (photo.fileFingerprint || computeFileFingerprint(photo)).toLowerCase();
    if (fp && rejectedPhotoSet.has(fp)) return true;
    for (const raw of [photo.filePath, photo.nefPath, photo.jpgPath]) {
      const nc = normalizeCanonicalDiskPath(raw);
      if (nc && rejectedPhotoSet.has(nc)) return true;
    }
    return false;
  };

  const isInsideRoot = (p: PhotoAsset): boolean => {
    if (!rootPrefix) return p.sourceId === sourceId;
    const candidates = [p.filePath, p.nefPath, p.jpgPath];
    for (const c of candidates) {
      const nc = normalizeCanonicalDiskPath(c);
      if (nc && (nc.startsWith(rootPrefix) || nc === normRoot)) return true;
    }
    return false;
  };

  const existingByCanonical = new Map<string, PhotoAsset>();
  const existingByFingerprint = new Map<string, PhotoAsset>();
  const existingIds = new Set<string>();
  for (const p of existingPhotos) {
    existingIds.add(p.id);
    const fp = p.fileFingerprint || computeFileFingerprint(p);
    if (fp && !existingByFingerprint.has(fp)) {
      existingByFingerprint.set(fp, p);
    }
    for (const k of [
      normalizeCanonicalDiskPath(p.filePath),
      normalizeCanonicalDiskPath(p.nefPath),
      normalizeCanonicalDiskPath(p.jpgPath),
    ]) {
      if (k && !existingByCanonical.has(k)) {
        existingByCanonical.set(k, p);
      }
    }
  }

  const seenFreshCanonical = new Set<string>();
  const matchedExistingIds = new Set<string>();
  const updatedById = new Map<string, PhotoAsset>();
  const newlyAdded: PhotoAsset[] = [];
  const modifiedPhotos: PhotoAsset[] = [];
  const excludedByRejection: PhotoAsset[] = [];
  let unchangedCount = 0;
  let reboundPathCount = 0;
  let relinkedByFingerprintCount = 0;

  const tagBindingsMap = options?.tagBindings || {};

  for (const fresh of freshAssets) {
    const freshKeys = [
      normalizeCanonicalDiskPath(fresh.filePath),
      normalizeCanonicalDiskPath(fresh.nefPath),
      normalizeCanonicalDiskPath(fresh.jpgPath),
    ].filter(Boolean);

    if (freshKeys.length > 0 && freshKeys.some((k) => seenFreshCanonical.has(k))) {
      continue;
    }
    for (const k of freshKeys) seenFreshCanonical.add(k);

    const freshFp = fresh.fileFingerprint || computeFileFingerprint(fresh);
    const freshWithFp: PhotoAsset =
      freshFp && !fresh.fileFingerprint ? { ...fresh, fileFingerprint: freshFp } : fresh;

    let existing: PhotoAsset | undefined;
    for (const k of freshKeys) {
      const hit = existingByCanonical.get(k);
      if (hit) {
        existing = hit;
        break;
      }
    }

    if (existing) {
      if (matchedExistingIds.has(existing.id)) continue;
      matchedExistingIds.add(existing.id);

      const sameSize =
        fresh.fileSize <= 0 || existing.fileSize <= 0 || existing.fileSize === fresh.fileSize;
      const sameMtime =
        !fresh.lastModified || !existing.lastModified || existing.lastModified === fresh.lastModified;
      const sameBindings =
        (!fresh.nefPath || normalizeCanonicalDiskPath(fresh.nefPath) === normalizeCanonicalDiskPath(existing.nefPath)) &&
        (!fresh.jpgPath || normalizeCanonicalDiskPath(fresh.jpgPath) === normalizeCanonicalDiskPath(existing.jpgPath)) &&
        (!fresh.relativePath || fresh.relativePath === existing.relativePath);
      const sameXmp =
        (fresh.hasXmpSidecar ?? existing.hasXmpSidecar) === existing.hasXmpSidecar &&
        (fresh.xmpModifiedAt ?? existing.xmpModifiedAt) === existing.xmpModifiedAt;

      if (sameSize && sameMtime && sameBindings && sameXmp) {
        unchangedCount++;
        continue;
      }

      if (!sameBindings) reboundPathCount++;

      const nextNefPath = fresh.nefPath || existing.nefPath;
      const nextJpgPath = fresh.jpgPath || existing.jpgPath;
      const nextNefFilename = fresh.nefFilename ?? existing.nefFilename;
      const nextJpgFilename = fresh.jpgFilename ?? existing.jpgFilename;
      const nextHasRaw = Boolean(nextNefPath || nextNefFilename);
      const nextHasJpg = Boolean(nextJpgPath || nextJpgFilename);
      const nextFormat =
        nextHasRaw && nextHasJpg ? 'RAW+JPG' : nextHasRaw ? 'RAW' : fresh.format ?? existing.format;
      const isRawFormat =
        nextFormat === 'RAW' || nextFormat === 'NEF' || nextFormat === 'RAW+JPG';
      const nextDisplayFilename = isRawFormat
        ? nextNefFilename ||
          (nextNefPath ? nextNefPath.replace(/\\/g, '/').split('/').pop() : '') ||
          existing.displayFilename
        : nextJpgFilename || fresh.displayFilename || existing.displayFilename;

      const updated: PhotoAsset = {
        ...existing,
        ...(fresh.filePath ? { filePath: fresh.filePath } : {}),
        ...(nextNefPath ? { nefPath: nextNefPath } : {}),
        ...(nextJpgPath ? { jpgPath: nextJpgPath } : {}),
        ...(fresh.relativePath ? { relativePath: fresh.relativePath } : {}),
        ...(freshFp && !existing.fileFingerprint ? { fileFingerprint: freshFp } : {}),
        displayFilename: nextDisplayFilename,
        nefFilename: nextNefFilename,
        jpgFilename: nextJpgFilename,
        rawExtension: fresh.rawExtension ?? existing.rawExtension,
        format: nextFormat,
        fileSize: fresh.fileSize > 0 ? fresh.fileSize : existing.fileSize,
        lastModified: fresh.lastModified > 0 ? fresh.lastModified : existing.lastModified,
        hasXmpSidecar: fresh.hasXmpSidecar ?? existing.hasXmpSidecar,
        xmpModifiedAt: fresh.xmpModifiedAt ?? existing.xmpModifiedAt,
        xmpFileName: fresh.xmpFileName ?? existing.xmpFileName,
      };
      updatedById.set(existing.id, updated);

      if (!sameSize || !sameMtime) {
        modifiedPhotos.push(updated);
      } else {
        unchangedCount++;
      }
      continue;
    }

    // Isolate previously rejected subfolders and explicitly rejected photo keys
    if (isInRejectedSubfolder(freshWithFp) || isPhotoExplicitlyRejected(freshWithFp)) {
      excludedByRejection.push(freshWithFp);
      continue;
    }

    // Carry over tags/rating/rejected state across folder relocation via fileFingerprint
    let carriedCategoryIds = freshWithFp.categoryIds;
    let carriedRating = freshWithFp.rating;
    let carriedRejected = freshWithFp.rejected;
    let carriedRotation = freshWithFp.rotation || 0;
    let didRelink = false;

    const bound = freshFp ? tagBindingsMap[freshFp] : undefined;
    const relocatedMatch =
      freshFp && existingByFingerprint.has(freshFp)
        ? existingByFingerprint.get(freshFp)
        : undefined;

    if (bound) {
      if (bound.categoryIds.length > 0 && carriedCategoryIds.length === 0) {
        carriedCategoryIds = [...bound.categoryIds];
        didRelink = true;
      }
      if ((bound.rating ?? 0) > carriedRating) {
        carriedRating = bound.rating ?? 0;
        didRelink = true;
      }
      if (bound.rejected && !carriedRejected) {
        carriedRejected = true;
        didRelink = true;
      }
      if (bound.rotation && !carriedRotation) {
        carriedRotation = bound.rotation;
        didRelink = true;
      }
    }

    if (relocatedMatch && !matchedExistingIds.has(relocatedMatch.id)) {
      const mergedCatIds = Array.from(
        new Set([...carriedCategoryIds, ...relocatedMatch.categoryIds])
      );
      if (mergedCatIds.length > carriedCategoryIds.length) {
        carriedCategoryIds = mergedCatIds;
        didRelink = true;
      }
      if (relocatedMatch.rating > carriedRating) {
        carriedRating = relocatedMatch.rating;
        didRelink = true;
      }
      if (relocatedMatch.rejected && !carriedRejected) {
        carriedRejected = true;
        didRelink = true;
      }
      if (relocatedMatch.rotation && !carriedRotation) {
        carriedRotation = relocatedMatch.rotation;
        didRelink = true;
      }
    }

    if (didRelink) {
      relinkedByFingerprintCount++;
    }

    let finalId = freshWithFp.id;
    if (existingIds.has(finalId)) finalId = `${sourceId}::${freshWithFp.id}`;
    let attempt = 1;
    while (existingIds.has(finalId)) {
      finalId = `${sourceId}::${freshWithFp.id}_${attempt++}`;
    }
    existingIds.add(finalId);
    const added: PhotoAsset = {
      ...freshWithFp,
      id: finalId,
      sourceId,
      sourceLabel,
      categoryIds: carriedCategoryIds,
      rating: carriedRating,
      rejected: carriedRejected,
      rotation: carriedRotation,
      ...(freshFp ? { fileFingerprint: freshFp } : {}),
    };
    for (const k of freshKeys) existingByCanonical.set(k, added);
    newlyAdded.push(added);
  }

  const shouldPrune = Boolean(options?.pruneMissingInSource);
  const removedPhotos: PhotoAsset[] = [];
  const keptExisting: PhotoAsset[] = [];
  for (const p of existingPhotos) {
    if (
      shouldPrune &&
      !p.isSample &&
      !matchedExistingIds.has(p.id) &&
      isInsideRoot(p)
    ) {
      removedPhotos.push(p);
      continue;
    }
    keptExisting.push(updatedById.get(p.id) || p);
  }

  const isNoOp =
    newlyAdded.length === 0 &&
    modifiedPhotos.length === 0 &&
    removedPhotos.length === 0 &&
    reboundPathCount === 0 &&
    updatedById.size === 0;

  if (isNoOp) {
    return {
      nextPhotos: existingPhotos,
      newlyAdded: [],
      modifiedPhotos: [],
      removedPhotos: [],
      excludedByRejection,
      relinkedByFingerprintCount: 0,
      unchangedCount,
      preservedCount: unchangedCount,
      reboundPathCount: 0,
      prunedCount: 0,
      isNoOp: true,
    };
  }

  const combined = newlyAdded.length > 0 ? [...keptExisting, ...newlyAdded] : keptExisting;
  const cleaned = deduplicatePhotos(combined);
  const repaired = repairCorruptedRawFilenames(cleaned.photos);

  return {
    nextPhotos: repaired.photos,
    newlyAdded,
    modifiedPhotos,
    removedPhotos,
    excludedByRejection,
    relinkedByFingerprintCount,
    unchangedCount,
    preservedCount: matchedExistingIds.size,
    reboundPathCount,
    prunedCount: removedPhotos.length + cleaned.removedCount,
    isNoOp: false,
  };
}

/**
 * Joins a root disk path and a POSIX-normalized relative path using the root's separator style.
 */
function joinHierarchyDiskPath(rootDisk: string, relDir: string): string {
  const cleanRoot = rootDisk.replace(/[\\/]+$/, '');
  const sep = cleanRoot.includes('\\') && !cleanRoot.includes('/') ? '\\' : '/';
  const relParts = relDir.split('/').filter(Boolean);
  return relParts.length > 0 ? `${cleanRoot}${sep}${relParts.join(sep)}` : cleanRoot;
}

/**
 * Rebuilds true nested folder hierarchy (`Wandering Flakes -> Amin -> JPEG`,
 * `Wandering Flakes -> Mahdiar -> JPEG`, etc.) strictly from full normalized
 * relative directory paths, creating missing intermediate parent nodes and
 * re-parenting legacy flattened subfolder entries without creating duplicate roots.
 */
export function normalizeSourceHierarchyFromPaths(
  sources: ProjectSource[],
  photos: PhotoAsset[]
): { sources: ProjectSource[]; photos: PhotoAsset[]; changed: boolean } {
  const diskSources = sources.filter((s) => s.kind === 'folder');
  if (diskSources.length === 0) {
    return { sources, photos, changed: false };
  }

  const normPath = (raw?: string): string =>
    (raw || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase();

  // Identify top-level disk roots (sources whose disk path does NOT sit inside another disk source)
  const resolvedPaths = new Map<string, string>();
  for (const s of sources) {
    const dp = resolveSourceDiskPath(s, sources);
    if (dp) resolvedPaths.set(s.id, dp);
  }

  const rootDiskEntries = diskSources
    .map((s) => ({ source: s, rawPath: resolvedPaths.get(s.id) || '', norm: normPath(resolvedPaths.get(s.id)) }))
    .filter((e) => Boolean(e.norm))
    .sort((a, b) => a.norm.length - b.norm.length);

  const findRootForNormPath = (targetNorm: string): { source: ProjectSource; rawPath: string; norm: string } | null => {
    if (!targetNorm) return null;
    for (const r of rootDiskEntries) {
      if (targetNorm === r.norm || targetNorm.startsWith(`${r.norm}/`)) {
        return r;
      }
    }
    return null;
  };

  // Clone mutable source array & index by normalized disk path and (rootId + relDir)
  let changed = false;
  const nextSources: ProjectSource[] = sources.map((s) => ({ ...s }));
  const byId = new Map<string, ProjectSource>(nextSources.map((s) => [s.id, s]));
  const byRootAndRel = new Map<string, ProjectSource>();

  const registerSource = (s: ProjectSource, rootId: string, relDirNorm: string) => {
    byId.set(s.id, s);
    byRootAndRel.set(`${rootId}::${relDirNorm}`, s);
  };

  // Pre-register every disk source under its owning root
  const sourceOwningRoot = new Map<string, { root: ProjectSource; rootRaw: string; relDir: string; relDirNorm: string }>();
  for (const s of nextSources) {
    if (s.kind !== 'folder') continue;
    const rawDp = resolvedPaths.get(s.id) || s.diskPath || '';
    const normDp = normPath(rawDp);
    const rootMatch = findRootForNormPath(normDp);
    if (!rootMatch) continue;

    let relDir = '';
    if (normDp.length > rootMatch.norm.length) {
      const sliced = rawDp.replace(/\\/g, '/').slice(rootMatch.rawPath.replace(/[\\/]+$/, '').length);
      relDir = sliced.replace(/^\/+|\/+$/g, '');
    } else if (s.id !== rootMatch.source.id && s.relativePath) {
      relDir = s.relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    }

    const relNorm = relDir.toLowerCase();
    sourceOwningRoot.set(s.id, {
      root: rootMatch.source,
      rootRaw: rootMatch.rawPath,
      relDir,
      relDirNorm: relNorm,
    });
    registerSource(s, rootMatch.source.id, relNorm);
  }

  // Ensures every intermediate directory segment exists and returns the deepest ProjectSource
  const ensureChain = (root: ProjectSource, rootRaw: string, rawRelDir: string): ProjectSource => {
    const parts = rawRelDir.replace(/\\/g, '/').split('/').filter(Boolean);
    let currentParent = root;
    let accParts: string[] = [];

    for (const seg of parts) {
      accParts.push(seg);
      const relJoined = accParts.join('/');
      const relKey = relJoined.toLowerCase();
      const mapKey = `${root.id}::${relKey}`;
      let node = byRootAndRel.get(mapKey);

      if (!node) {
        const createdId = `src_dir_${root.id}_${relKey.replace(/[^a-z0-9]+/g, '_')}`;
        const existingIdCollision = byId.get(createdId);
        if (existingIdCollision) {
          node = existingIdCollision;
          registerSource(node, root.id, relKey);
        } else {
          node = createProjectSource({
            id: createdId,
            name: seg,
            kind: 'folder',
            dirHandle: null,
            photoCount: 0,
            parentSourceId: currentParent.id,
            relativePath: relJoined,
            diskPath: joinHierarchyDiskPath(rootRaw, relJoined),
          });
          nextSources.push(node);
          registerSource(node, root.id, relKey);
          changed = true;
        }
      } else {
        // Re-parent legacy flattened child source to its true immediate parent!
        if (node.id !== root.id && node.parentSourceId !== currentParent.id) {
          node.parentSourceId = currentParent.id;
          changed = true;
        }
        if (node.id !== root.id && node.relativePath !== relJoined) {
          node.relativePath = relJoined;
          changed = true;
        }
        if (node.id !== root.id && !node.diskPath) {
          node.diskPath = joinHierarchyDiskPath(rootRaw, relJoined);
          changed = true;
        }
      }

      currentParent = node;
    }

    return currentParent;
  };

  // 1) Re-parent all existing nested disk sources & synthesize missing intermediate nodes
  for (const s of [...nextSources]) {
    if (s.kind !== 'folder') continue;
    const info = sourceOwningRoot.get(s.id);
    if (!info || !info.relDir || s.id === info.root.id) continue;
    const target = ensureChain(info.root, info.rootRaw, info.relDir);
    if (target.id !== s.id && s.parentSourceId !== target.parentSourceId) {
      // If a duplicate existed for the same relKey, leave target authoritative
      if (byRootAndRel.get(`${info.root.id}::${info.relDirNorm}`)?.id !== s.id) {
        s.parentSourceId = target.parentSourceId;
        changed = true;
      }
    }
  }

  // 2) Assign every photo under a disk root to its exact deepest directory node
  let photosChanged = false;
  const nextPhotos = photos.map((p) => {
    if (p.isSample) return p;
    const rawFile = p.nefPath || p.filePath || p.jpgPath || '';
    const normFile = normPath(rawFile);
    const rootMatch = findRootForNormPath(normFile);
    if (!rootMatch) return p;

    const rawFileForward = rawFile.replace(/\\/g, '/');
    const rootPrefixLen = rootMatch.rawPath.replace(/[\\/]+$/, '').length;
    const relFull = rawFileForward.slice(rootPrefixLen).replace(/^\/+/, '');
    const slashIdx = relFull.lastIndexOf('/');
    const relDir = slashIdx > 0 ? relFull.slice(0, slashIdx) : '';

    const targetNode = relDir
      ? ensureChain(rootMatch.source, rootMatch.rawPath, relDir)
      : rootMatch.source;

    if (p.sourceId === targetNode.id && (!relFull || p.relativePath === relFull)) {
      return p;
    }
    // Never overwrite a photo's virtual folder assignment
    const currentSrc = p.sourceId ? byId.get(p.sourceId) : undefined;
    if (currentSrc?.kind === 'virtual') return p;

    photosChanged = true;
    changed = true;
    return {
      ...p,
      sourceId: targetNode.id,
      sourceLabel: relDir ? `${rootMatch.source.name} / ${targetNode.name}` : rootMatch.source.name,
      relativePath: relFull || p.relativePath,
    };
  });

  // Remove redundant duplicate disk source entries whose exact normalized path collides with an authoritative node
  const finalSources: ProjectSource[] = [];
  const seenAuthoritative = new Set<string>();
  for (const s of nextSources) {
    if (s.kind !== 'folder') {
      finalSources.push(s);
      continue;
    }
    const info = sourceOwningRoot.get(s.id);
    if (!info) {
      finalSources.push(s);
      continue;
    }
    const key = `${info.root.id}::${info.relDirNorm}`;
    const authoritative = byRootAndRel.get(key);
    if (authoritative && authoritative.id !== s.id) {
      changed = true;
      continue;
    }
    if (!seenAuthoritative.has(key)) {
      seenAuthoritative.add(key);
      finalSources.push(s);
    }
  }

  return {
    sources: changed ? finalSources : sources,
    photos: photosChanged ? nextPhotos : photos,
    changed,
  };
}
