import type { PhotoAsset, ProjectSource } from '../types/studio';

/**
 * Pure, cross-platform (Windows & POSIX) disk path helpers used to persist,
 * normalize, and synchronously rehydrate absolute paths across app restarts,
 * updates, and `.lumiraw` project reloads without relying on Node's `path` module.
 */

export function isWindowsStylePath(raw: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\') || (raw.includes('\\') && !raw.includes('/'));
}

export function isAbsoluteDiskPath(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Windows drive path (e.g. C:\ or C:/)
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return true;
  // Windows UNC path (e.g. \\server\share\...)
  if (/^\\\\[^\\]+\\[^\\]+/.test(trimmed)) return true;
  // POSIX absolute path
  if (trimmed.startsWith('/')) return true;
  return false;
}

export function normalizeDiskPath(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';

  const isWin = isWindowsStylePath(s);
  if (isWin) {
    const isUnc = s.startsWith('\\\\');
    s = s.replace(/\//g, '\\');
    if (isUnc) {
      s = '\\\\' + s.slice(2).replace(/\\+/g, '\\');
    } else {
      s = s.replace(/\\+/g, '\\');
    }
    // Strip trailing backslash except for drive root like "C:\"
    if (s.length > 3 && s.endsWith('\\')) {
      s = s.replace(/\\+$/, '');
    }
    return s;
  }

  s = s.replace(/\/+/g, '/');
  if (s.length > 1 && s.endsWith('/')) {
    s = s.replace(/\/+$/, '');
  }
  return s;
}

export function normalizeRelativePath(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/|\/)+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

export function joinDiskPaths(rootPath: string, relativePath: string): string {
  const cleanRoot = normalizeDiskPath(rootPath);
  const cleanRel = normalizeRelativePath(relativePath);
  if (!cleanRoot) return cleanRel;
  if (!cleanRel) return cleanRoot;

  // If caller accidentally passed an absolute path as relativePath, keep it normalized
  if (isAbsoluteDiskPath(relativePath)) {
    return normalizeDiskPath(relativePath);
  }

  const sep = isWindowsStylePath(cleanRoot) ? '\\' : '/';
  const relWithSep = cleanRel.replace(/\//g, sep);
  const rootNoTrail = cleanRoot.endsWith(sep) ? cleanRoot.slice(0, -1) : cleanRoot;
  return `${rootNoTrail}${sep}${relWithSep}`;
}

export function computeRelativePathFromRoot(
  rootPath?: string | null,
  absPath?: string | null
): string {
  if (!absPath || typeof absPath !== 'string') return '';
  const cleanAbs = normalizeDiskPath(absPath);
  if (!cleanAbs) return '';
  if (!rootPath || typeof rootPath !== 'string') {
    return normalizeRelativePath(cleanAbs.split(/[\\/]/).pop() || cleanAbs);
  }
  const cleanRoot = normalizeDiskPath(rootPath);
  if (!cleanRoot) return '';

  const isWin = isWindowsStylePath(cleanRoot) || isWindowsStylePath(cleanAbs);
  const absSlash = cleanAbs.replace(/\\/g, '/');
  const rootSlash = cleanRoot.replace(/\\/g, '/').replace(/\/$/, '');

  const absCmp = isWin ? absSlash.toLowerCase() : absSlash;
  const rootCmp = isWin ? rootSlash.toLowerCase() : rootSlash;

  if (absCmp === rootCmp) return '';
  if (absCmp.startsWith(rootCmp + '/')) {
    return normalizeRelativePath(absSlash.slice(rootSlash.length + 1));
  }
  return '';
}

export function getFilenameFromPath(filePath?: string | null): string {
  if (!filePath || typeof filePath !== 'string') return '';
  const parts = filePath.trim().split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/**
 * Resolves the canonical absolute root folder path for a `ProjectSource`,
 * checking `rootPath`, `diskPath`, and recursively walking parent sources.
 */
export function getSourceRootPath(
  source: ProjectSource | undefined | null,
  allSources: ProjectSource[] = [],
  visited = new Set<string>()
): string {
  if (!source) return '';
  const direct = normalizeDiskPath(source.rootPath || source.diskPath);
  if (direct && isAbsoluteDiskPath(direct)) return direct;

  if (source.parentSourceId && !visited.has(source.id)) {
    visited.add(source.id);
    const parent = allSources.find((s) => s.id === source.parentSourceId);
    if (parent) {
      const parentRoot = getSourceRootPath(parent, allSources, visited);
      if (parentRoot) {
        const subRel = normalizeRelativePath(source.relativePath || source.name);
        return subRel ? joinDiskPaths(parentRoot, subRel) : parentRoot;
      }
    }
  }
  return direct || '';
}

/**
 * Resolves a single photo's absolute on-disk path using direct path fields first,
 * falling back to `path.join(source.rootPath, photo.relativePath || photo.displayFilename)`
 * when direct paths are missing, empty, or relative.
 */
export function reconstructPhotoDiskPathFromSources(
  photo: {
    sourceId?: string;
    relativePath?: string;
    displayFilename?: string;
    nefFilename?: string;
    jpgFilename?: string;
    filePath?: string;
    nefPath?: string;
    jpgPath?: string;
  },
  sources: ProjectSource[] = [],
  prefer: 'jpg' | 'raw' | 'any' = 'any'
): string {
  if (!photo || sources.length === 0) return '';
  const matchingSource = photo.sourceId
    ? sources.find((s) => s.id === photo.sourceId)
    : undefined;
  if (!matchingSource) return '';
  const root = getSourceRootPath(matchingSource, sources);
  if (!root || !isAbsoluteDiskPath(root)) return '';

  const relDir = (() => {
    const rel = normalizeRelativePath(photo.relativePath);
    if (!rel) return '';
    const idx = rel.lastIndexOf('/');
    return idx >= 0 ? rel.slice(0, idx) : '';
  })();

  const joinCandidate = (nameOrRel?: string): string => {
    const clean = (nameOrRel || '').trim();
    if (!clean) return '';
    if (isAbsoluteDiskPath(clean)) return normalizeDiskPath(clean);
    const fullRel = clean.includes('/') || clean.includes('\\')
      ? clean
      : relDir
      ? `${relDir}/${clean}`
      : clean;
    return joinDiskPaths(root, fullRel);
  };

  if (prefer === 'jpg') {
    return (
      joinCandidate(photo.jpgFilename) ||
      joinCandidate(photo.relativePath) ||
      joinCandidate(photo.displayFilename) ||
      joinCandidate(photo.nefFilename)
    );
  }
  if (prefer === 'raw') {
    return (
      joinCandidate(photo.nefFilename) ||
      joinCandidate(photo.relativePath) ||
      joinCandidate(photo.displayFilename) ||
      joinCandidate(photo.jpgFilename)
    );
  }
  return (
    joinCandidate(photo.relativePath) ||
    joinCandidate(photo.nefFilename) ||
    joinCandidate(photo.displayFilename) ||
    joinCandidate(photo.jpgFilename)
  );
}

/**
 * Synchronously normalizes all source roots (`rootPath` / `diskPath`) and rehydrates
 * missing, malformed, or relative `filePath` / `nefPath` / `jpgPath` / `relativePath`
 * fields on every photo in a project.
 */
export function rehydrateProjectPaths(input: {
  sources?: ProjectSource[];
  photos: PhotoAsset[];
}): {
  sources: ProjectSource[];
  photos: PhotoAsset[];
  repairedCount: number;
} {
  const rawSources = Array.isArray(input.sources) ? input.sources : [];
  let repairedCount = 0;

  const sources: ProjectSource[] = rawSources.map((s) => {
    const resolvedRoot = getSourceRootPath(s, rawSources);
    const normalizedRoot = resolvedRoot ? normalizeDiskPath(resolvedRoot) : undefined;
    const prevDisk = s.diskPath;
    const prevRoot = s.rootPath;
    if (normalizedRoot && (prevDisk !== normalizedRoot || prevRoot !== normalizedRoot)) {
      repairedCount++;
      return {
        ...s,
        rootPath: normalizedRoot,
        diskPath: normalizedRoot,
      };
    }
    return s;
  });

  const sourceMap = new Map<string, ProjectSource>();
  for (const s of sources) {
    sourceMap.set(s.id, s);
  }

  const photos = (input.photos || []).map((photo) => {
    if (photo.isSample) return photo;
    const source = photo.sourceId ? sourceMap.get(photo.sourceId) : undefined;
    const sourceRoot = source ? getSourceRootPath(source, sources) : '';

    let nextFilePath = photo.filePath ? normalizeDiskPath(photo.filePath) : '';
    let nextNefPath = photo.nefPath ? normalizeDiskPath(photo.nefPath) : '';
    let nextJpgPath = photo.jpgPath ? normalizeDiskPath(photo.jpgPath) : '';
    let nextEditedPath = photo.editedPath ? normalizeDiskPath(photo.editedPath) : '';
    let nextRel = normalizeRelativePath(photo.relativePath);
    let changed = false;

    const rebuildFromRoot = (candidate?: string): string => {
      if (!sourceRoot || !isAbsoluteDiskPath(sourceRoot)) return '';
      const clean = (candidate || '').trim();
      if (!clean) return '';
      if (isAbsoluteDiskPath(clean)) return normalizeDiskPath(clean);
      return joinDiskPaths(sourceRoot, clean);
    };

    // Repair main filePath
    if (!nextFilePath || !isAbsoluteDiskPath(nextFilePath)) {
      const rebuilt =
        (nextNefPath && isAbsoluteDiskPath(nextNefPath) ? nextNefPath : '') ||
        (nextJpgPath && isAbsoluteDiskPath(nextJpgPath) ? nextJpgPath : '') ||
        rebuildFromRoot(nextFilePath) ||
        rebuildFromRoot(nextRel) ||
        rebuildFromRoot(photo.nefFilename || photo.displayFilename || photo.jpgFilename);
      if (rebuilt && rebuilt !== nextFilePath) {
        nextFilePath = rebuilt;
        changed = true;
      }
    }

    // Repair nefPath if photo has RAW side/file
    if (photo.nefFilename && (!nextNefPath || !isAbsoluteDiskPath(nextNefPath))) {
      const relDir = nextRel.includes('/') ? nextRel.slice(0, nextRel.lastIndexOf('/')) : '';
      const candidate = relDir ? `${relDir}/${photo.nefFilename}` : photo.nefFilename;
      const rebuilt = rebuildFromRoot(nextNefPath || candidate);
      if (rebuilt && rebuilt !== nextNefPath) {
        nextNefPath = rebuilt;
        changed = true;
      }
    }

    // Repair jpgPath if photo has JPEG side/file
    if (photo.jpgFilename && (!nextJpgPath || !isAbsoluteDiskPath(nextJpgPath))) {
      const relDir = nextRel.includes('/') ? nextRel.slice(0, nextRel.lastIndexOf('/')) : '';
      const candidate = relDir ? `${relDir}/${photo.jpgFilename}` : photo.jpgFilename;
      const rebuilt = rebuildFromRoot(nextJpgPath || candidate);
      if (rebuilt && rebuilt !== nextJpgPath) {
        nextJpgPath = rebuilt;
        changed = true;
      }
    }

    // Backfill relativePath when we have both sourceRoot and an absolute path
    if (!nextRel && sourceRoot && isAbsoluteDiskPath(sourceRoot)) {
      const computed =
        computeRelativePathFromRoot(sourceRoot, nextFilePath) ||
        computeRelativePathFromRoot(sourceRoot, nextNefPath) ||
        computeRelativePathFromRoot(sourceRoot, nextJpgPath) ||
        normalizeRelativePath(photo.displayFilename);
      if (computed) {
        nextRel = computed;
        changed = true;
      }
    }

    // Ensure normalization differences are also captured
    if (
      nextFilePath !== (photo.filePath || '') ||
      nextNefPath !== (photo.nefPath || '') ||
      nextJpgPath !== (photo.jpgPath || '') ||
      nextEditedPath !== (photo.editedPath || '') ||
      nextRel !== (photo.relativePath || '')
    ) {
      changed = true;
    }

    if (!changed) return photo;
    repairedCount++;
    return {
      ...photo,
      ...(nextFilePath ? { filePath: nextFilePath } : {}),
      ...(nextNefPath ? { nefPath: nextNefPath } : {}),
      ...(nextJpgPath ? { jpgPath: nextJpgPath } : {}),
      ...(nextEditedPath ? { editedPath: nextEditedPath } : {}),
      ...(nextRel ? { relativePath: nextRel } : {}),
    };
  });

  return { sources, photos, repairedCount };
}
