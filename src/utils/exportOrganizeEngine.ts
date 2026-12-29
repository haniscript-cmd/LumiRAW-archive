import type { Category, PhotoAsset, ProjectSource } from '../types/studio';
import {
  computeRelativePathFromRoot,
  getSourceRootPath,
  isAbsoluteDiskPath,
  joinDiskPaths,
  normalizeDiskPath,
  normalizeRelativePath,
} from './pathRehydration';
import { getVirtualFolderPath } from './projectSources';

export type ExportSourceScope = 'selected' | 'filtered' | 'tag' | 'folder' | 'all';
export type ExportOutputFormat = 'originals' | 'jpeg' | 'raw_plus_jpeg';
export type ExportFileAction = 'copy' | 'move';
export type ExportJpegPlacement = 'alongside' | 'subfolder';
export type ExportOrgMode = 'flat' | 'rules' | 'mirror';
export type ExportRuleField =
  | 'tag'
  | 'rating'
  | 'date_day'
  | 'date_month'
  | 'camera'
  | 'lens'
  | 'file_type';
export type ExportMultiTagMode = 'primary' | 'each';
export type ExportRenameMode = 'keep' | 'pattern';
export type ExportResizePreset = 'original' | '2048' | '3000' | '4000' | 'custom';

export interface ExportOrganizeConfig {
  sourceScope: ExportSourceScope;
  scopeTagId: string;
  scopeFolderId: string;
  destinationDir: string;
  outputFormat: ExportOutputFormat;
  fileAction: ExportFileAction;
  jpegPlacement: ExportJpegPlacement;
  orgMode: ExportOrgMode;
  ruleLevels: ExportRuleField[];
  multiTagMode: ExportMultiTagMode;
  untaggedFolderName: string;
  renameMode: ExportRenameMode;
  renamePattern: string;
  sequenceStart: number;
  jpegQuality: number; // 60..100
  resizePreset: ExportResizePreset;
  customMaxLongEdge: number;
  preserveExifAndDate: boolean;
}

export const DEFAULT_EXPORT_ORGANIZE_CONFIG: ExportOrganizeConfig = {
  sourceScope: 'all',
  scopeTagId: '',
  scopeFolderId: '',
  destinationDir: '',
  outputFormat: 'originals',
  fileAction: 'copy',
  jpegPlacement: 'alongside',
  orgMode: 'rules',
  ruleLevels: ['tag'],
  multiTagMode: 'primary',
  untaggedFolderName: 'Untagged',
  renameMode: 'keep',
  renamePattern: '{Category}_{Seq:001}',
  sequenceStart: 1,
  jpegQuality: 92,
  resizePreset: 'original',
  customMaxLongEdge: 3000,
  preserveExifAndDate: true,
};

export const EXPORT_RULE_OPTIONS: ReadonlyArray<{
  id: ExportRuleField;
  label: string;
  shortLabel: string;
}> = [
  { id: 'tag', label: 'Tag / Person', shortLabel: 'Tag' },
  { id: 'rating', label: 'Star Rating', shortLabel: 'Rating' },
  { id: 'date_day', label: 'Date (YYYY-MM-DD)', shortLabel: 'Date (Day)' },
  { id: 'date_month', label: 'Date (YYYY-MM)', shortLabel: 'Date (Month)' },
  { id: 'camera', label: 'Camera Model', shortLabel: 'Camera' },
  { id: 'lens', label: 'Lens', shortLabel: 'Lens' },
  { id: 'file_type', label: 'File Type (RAW/JPEG)', shortLabel: 'File Type' },
];

export const RENAME_TOKEN_PILLS: ReadonlyArray<{ token: string; label: string }> = [
  { token: '{Category}', label: 'Category' },
  { token: '{Tag}', label: 'Tag' },
  { token: '{Rating}', label: 'Rating' },
  { token: '{Date}', label: 'Date' },
  { token: '{Camera}', label: 'Camera' },
  { token: '{Original}', label: 'Original' },
  { token: '{Seq:001}', label: 'Seq:001' },
];

export const LAST_EXPORT_DIR_STORAGE_KEY = 'lumiraw_last_export_dir_v1';

export function loadLastExportDir(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return window.localStorage.getItem(LAST_EXPORT_DIR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastExportDir(dir: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = (dir || '').trim();
    if (clean) {
      window.localStorage.setItem(LAST_EXPORT_DIR_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeSegment(raw: string, fallback = 'Uncategorized'): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function getPhotoDateParts(photo: PhotoAsset): { day: string; month: string } {
  const ts =
    typeof photo.lastModified === 'number' && Number.isFinite(photo.lastModified) && photo.lastModified > 0
      ? photo.lastModified
      : Date.now();
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return {
    day: `${y}-${m}-${day}`,
    month: `${y}-${m}`,
  };
}

export function isPhotoRawAsset(photo: PhotoAsset): boolean {
  return Boolean(
    photo.format === 'RAW' ||
      photo.format === 'NEF' ||
      photo.format === 'RAW+JPG' ||
      photo.rawExtension ||
      photo.nefFilename ||
      photo.nefPath
  );
}

export function resolveScopedPhotos(
  scope: ExportSourceScope,
  allPhotos: PhotoAsset[],
  selectedPhotoIds: Set<string>,
  filteredPhotos: PhotoAsset[],
  scopeTagId: string,
  scopeFolderId: string,
  sources: ProjectSource[] = []
): PhotoAsset[] {
  if (scope === 'selected') {
    if (selectedPhotoIds.size === 0) return [];
    return allPhotos.filter((p) => selectedPhotoIds.has(p.id));
  }
  if (scope === 'filtered') {
    return filteredPhotos;
  }
  if (scope === 'tag') {
    if (!scopeTagId) return [];
    return allPhotos.filter((p) => p.categoryIds.includes(scopeTagId));
  }
  if (scope === 'folder') {
    if (!scopeFolderId) return [];
    const targetIds = new Set<string>([scopeFolderId]);
    // Include descendant subfolders automatically (works for both real & virtual folders)
    let added = true;
    while (added) {
      added = false;
      for (const s of sources) {
        if (s.parentSourceId && targetIds.has(s.parentSourceId) && !targetIds.has(s.id)) {
          targetIds.add(s.id);
          added = true;
        }
      }
    }
    const scopedSource = sources.find((s) => s.id === scopeFolderId);
    if (scopedSource?.kind === 'virtual') {
      return allPhotos.filter((p) => p.virtualFolderIds?.some((vid) => targetIds.has(vid)));
    }
    return allPhotos.filter((p) => Boolean(p.sourceId && targetIds.has(p.sourceId)));
  }
  return allPhotos;
}

function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(dot + 1) : '';
}

function getFileBasename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

function getPhotoRuleValue(
  photo: PhotoAsset,
  field: ExportRuleField,
  categoryMap: Map<string, Category>,
  untaggedFallback: string,
  tagOverride?: string
): string {
  if (field === 'tag') {
    if (tagOverride) return sanitizeSegment(tagOverride, untaggedFallback);
    const firstCat = photo.categoryIds.map((id) => categoryMap.get(id)).find(Boolean);
    return sanitizeSegment(firstCat?.name || '', untaggedFallback);
  }
  if (field === 'rating') {
    return photo.rating > 0 ? `${photo.rating} Star${photo.rating === 1 ? '' : 's'}` : 'Unrated';
  }
  if (field === 'date_day') {
    return getPhotoDateParts(photo).day;
  }
  if (field === 'date_month') {
    return getPhotoDateParts(photo).month;
  }
  if (field === 'camera') {
    const cam = (photo.exif?.camera || '').trim();
    return sanitizeSegment(cam === '—' ? '' : cam, 'Unknown Camera');
  }
  if (field === 'lens') {
    const lens = (photo.exif?.lens || '').trim();
    return sanitizeSegment(lens === '—' ? '' : lens, 'Unknown Lens');
  }
  if (field === 'file_type') {
    return isPhotoRawAsset(photo) ? 'RAW' : 'JPEG';
  }
  return sanitizeSegment(untaggedFallback, 'Untagged');
}

export function resolveRenameStem(
  pattern: string,
  photo: PhotoAsset,
  categoryName: string,
  seqNumber: number,
  originalStem: string
): string {
  const cleanPattern = (pattern || '').trim() || '{Original}';
  const dateDay = getPhotoDateParts(photo).day;
  const ratingText = photo.rating > 0 ? `${photo.rating}star` : 'unrated';
  const cameraText = sanitizeSegment(
    photo.exif?.camera && photo.exif.camera !== '—' ? photo.exif.camera : 'Camera',
    'Camera'
  );
  const tagText = sanitizeSegment(categoryName, 'Untagged');

  let out = cleanPattern
    .replace(/\{Category\}/gi, tagText)
    .replace(/\{Tag\}/gi, tagText)
    .replace(/\{Rating\}/gi, ratingText)
    .replace(/\{Date\}/gi, dateDay)
    .replace(/\{Camera\}/gi, cameraText)
    .replace(/\{Original\}/gi, sanitizeSegment(originalStem, 'photo'));

  out = out.replace(/\{Seq(?::(\d+))?\}/gi, (_match, fmt?: string) => {
    const padLen = fmt ? fmt.length : 1;
    return String(seqNumber).padStart(padLen, '0');
  });

  return sanitizeSegment(out, sanitizeSegment(originalStem, 'photo'));
}

export function getResizeMaxLongEdge(config: Pick<ExportOrganizeConfig, 'resizePreset' | 'customMaxLongEdge'>): number | null {
  if (config.resizePreset === 'original') return null;
  if (config.resizePreset === 'custom') {
    const n = Number(config.customMaxLongEdge);
    return Number.isFinite(n) && n >= 200 ? Math.min(12000, Math.round(n)) : 3000;
  }
  const preset = parseInt(config.resizePreset, 10);
  return Number.isFinite(preset) ? preset : null;
}

export interface ExportPlannedOperation {
  id: string;
  photo: PhotoAsset;
  kind: 'copy_original' | 'move_original' | 'convert_jpeg';
  /** Original filename being copied/moved or converted */
  sourceFilename: string;
  /** Relative folder path inside destination (empty string means root) */
  relativeFolder: string;
  /** Output filename (without directory) */
  outputFilename: string;
  /** Relative path from destination root (forward slashes) */
  relativeOutputPath: string;
  /** Whether this is a duplicate extra copy triggered by multi-tag "each" mode */
  isExtraTagCopy: boolean;
  /** Primary category label used for naming */
  categoryLabel: string;
}

export interface ExportPreviewTreeNode {
  path: string;
  name: string;
  count: number;
  sampleFiles: string[];
  children: ExportPreviewTreeNode[];
}

export interface ExportExecutionPlan {
  operations: ExportPlannedOperation[];
  totalFiles: number;
  totalPhotos: number;
  originalOpsCount: number;
  convertOpsCount: number;
  createdFolders: string[];
  tree: ExportPreviewTreeNode[];
  hasMoveAction: boolean;
}

export function buildExportExecutionPlan(
  photos: PhotoAsset[],
  categories: Category[],
  sources: ProjectSource[],
  config: ExportOrganizeConfig
): ExportExecutionPlan {
  const categoryMap = new Map<string, Category>();
  for (const c of categories) categoryMap.set(c.id, c);

  const sourceMap = new Map<string, ProjectSource>();
  for (const s of sources) sourceMap.set(s.id, s);

  const untaggedFallback = sanitizeSegment(config.untaggedFolderName, 'Untagged');
  const operations: ExportPlannedOperation[] = [];
  const usedRelPaths = new Set<string>();
  const folderSet = new Set<string>();

  const reserveUniqueFilename = (relFolder: string, desiredFilename: string): string => {
    const ext = getFileExtension(desiredFilename);
    const stem = getFileBasename(desiredFilename);
    let candidate = desiredFilename;
    let attempt = 1;
    const makeKey = (name: string) =>
      `${relFolder ? relFolder + '/' : ''}${name}`.toLowerCase();

    while (usedRelPaths.has(makeKey(candidate))) {
      candidate = ext ? `${stem}_${attempt++}.${ext}` : `${stem}_${attempt++}`;
    }
    usedRelPaths.add(makeKey(candidate));
    return candidate;
  };

  let seq = Math.max(1, Math.floor(config.sequenceStart || 1));

  const getFolderVariants = (photo: PhotoAsset): Array<{ relFolder: string; categoryLabel: string; isExtra: boolean }> => {
    const firstCat = photo.categoryIds.map((id) => categoryMap.get(id)).find(Boolean);
    const primaryLabel = sanitizeSegment(firstCat?.name || '', untaggedFallback);

    if (config.orgMode === 'flat') {
      return [{ relFolder: '', categoryLabel: primaryLabel, isExtra: false }];
    }

    if (config.orgMode === 'mirror') {
      // 1. Prioritize Virtual Folder hierarchy if the photo belongs to any virtual folder(s)
      const assignedVirtuals = (photo.virtualFolderIds || [])
        .map((vid) => sourceMap.get(vid))
        .filter((s): s is ProjectSource => Boolean(s && s.kind === 'virtual'));

      if (assignedVirtuals.length > 0) {
        let preferredVirtual: ProjectSource | undefined;
        if (config.sourceScope === 'folder' && config.scopeFolderId) {
          const scopedSrc = sourceMap.get(config.scopeFolderId);
          if (scopedSrc?.kind === 'virtual') {
            // Prefer the deepest virtual folder inside the currently scoped subtree
            const scopedPath = normalizeRelativePath(getVirtualFolderPath(scopedSrc, sources));
            const matching = assignedVirtuals.filter((vs) => {
              const vp = normalizeRelativePath(getVirtualFolderPath(vs, sources));
              return vp === scopedPath || vp.startsWith(scopedPath + '/');
            });
            if (matching.length > 0) {
              matching.sort(
                (a, b) =>
                  getVirtualFolderPath(b, sources).split('/').length -
                  getVirtualFolderPath(a, sources).split('/').length
              );
              preferredVirtual = matching[0];
            }
          }
        }
        const chosenVirtual = preferredVirtual || assignedVirtuals[0];
        const vPath = getVirtualFolderPath(chosenVirtual, sources)
          .split('/')
          .filter(Boolean)
          .map((seg) => sanitizeSegment(seg, 'Virtual Folder'))
          .join('/');
        if (vPath) {
          return [{ relFolder: vPath, categoryLabel: primaryLabel, isExtra: false }];
        }
      }

      // 2. Fall back to the photo's real relative subfolder or source root
      const src = photo.sourceId ? sourceMap.get(photo.sourceId) : undefined;
      const srcRel = normalizeRelativePath(photo.relativePath);
      let relDir = '';
      if (srcRel && srcRel.includes('/')) {
        relDir = srcRel.slice(0, srcRel.lastIndexOf('/'));
      } else if (src?.relativePath) {
        relDir = normalizeRelativePath(src.relativePath);
      } else if (src?.name) {
        relDir = sanitizeSegment(src.name, 'Source');
      }
      return [{ relFolder: relDir, categoryLabel: primaryLabel, isExtra: false }];
    }

    // By Category / Rules
    const levels = config.ruleLevels.length > 0 ? config.ruleLevels : (['tag'] as ExportRuleField[]);
    const hasTagLevel = levels.includes('tag');

    if (hasTagLevel && config.multiTagMode === 'each') {
      const matchedCats = photo.categoryIds
        .map((id) => categoryMap.get(id))
        .filter((c): c is Category => Boolean(c));
      if (matchedCats.length > 1) {
        return matchedCats.map((cat, idx) => {
          const segments = levels.map((lvl) =>
            getPhotoRuleValue(photo, lvl, categoryMap, untaggedFallback, lvl === 'tag' ? cat.name : undefined)
          );
          return {
            relFolder: segments.join('/'),
            categoryLabel: sanitizeSegment(cat.name, untaggedFallback),
            isExtra: idx > 0,
          };
        });
      }
    }

    const segments = levels.map((lvl) =>
      getPhotoRuleValue(photo, lvl, categoryMap, untaggedFallback)
    );
    return [{ relFolder: segments.join('/'), categoryLabel: primaryLabel, isExtra: false }];
  };

  for (const photo of photos) {
    const variants = getFolderVariants(photo);
    const hasRaw = isPhotoRawAsset(photo);
    const primaryOriginalName = photo.nefFilename || photo.displayFilename || photo.jpgFilename || `${photo.basename}.NEF`;
    const primaryOriginalStem = getFileBasename(primaryOriginalName);

    for (const variant of variants) {
      const currentSeq = seq++;
      const renamedStem =
        config.renameMode === 'pattern'
          ? resolveRenameStem(config.renamePattern, photo, variant.categoryLabel, currentSeq, primaryOriginalStem)
          : primaryOriginalStem;

      const baseFolder = normalizeRelativePath(variant.relFolder);
      if (baseFolder) folderSet.add(baseFolder);

      // Action for extra tag copies must ALWAYS be copy (never move the original twice!)
      const effectiveOriginalAction: 'copy_original' | 'move_original' =
        config.fileAction === 'move' && !variant.isExtra ? 'move_original' : 'copy_original';

      if (config.outputFormat === 'originals' || config.outputFormat === 'raw_plus_jpeg') {
        const origExt = getFileExtension(primaryOriginalName) || 'jpg';
        const outOrigName = reserveUniqueFilename(
          baseFolder,
          `${renamedStem}.${origExt}`
        );
        const relOut = baseFolder ? `${baseFolder}/${outOrigName}` : outOrigName;
        operations.push({
          id: `${photo.id}::orig::${variant.categoryLabel}::${operations.length}`,
          photo,
          kind: effectiveOriginalAction,
          sourceFilename: primaryOriginalName,
          relativeFolder: baseFolder,
          outputFilename: outOrigName,
          relativeOutputPath: relOut,
          isExtraTagCopy: variant.isExtra,
          categoryLabel: variant.categoryLabel,
        });

        // If RAW+JPG pair and user chose Originals Only, keep paired JPEG alongside original
        if (config.outputFormat === 'originals' && photo.jpgFilename && photo.nefFilename && photo.jpgFilename !== photo.nefFilename) {
          const jpgExt = getFileExtension(photo.jpgFilename) || 'JPG';
          const outPairName = reserveUniqueFilename(baseFolder, `${renamedStem}.${jpgExt}`);
          const relPairOut = baseFolder ? `${baseFolder}/${outPairName}` : outPairName;
          operations.push({
            id: `${photo.id}::pairjpg::${variant.categoryLabel}::${operations.length}`,
            photo,
            kind: effectiveOriginalAction,
            sourceFilename: photo.jpgFilename,
            relativeFolder: baseFolder,
            outputFilename: outPairName,
            relativeOutputPath: relPairOut,
            isExtraTagCopy: variant.isExtra,
            categoryLabel: variant.categoryLabel,
          });
        }
      }

      if (config.outputFormat === 'jpeg' || (config.outputFormat === 'raw_plus_jpeg' && hasRaw)) {
        const jpegFolder =
          config.outputFormat === 'raw_plus_jpeg' && config.jpegPlacement === 'subfolder'
            ? normalizeRelativePath(baseFolder ? `${baseFolder}/JPEG` : 'JPEG')
            : baseFolder;
        if (jpegFolder) folderSet.add(jpegFolder);
        const outJpegName = reserveUniqueFilename(jpegFolder, `${renamedStem}.jpg`);
        const relJpegOut = jpegFolder ? `${jpegFolder}/${outJpegName}` : outJpegName;
        operations.push({
          id: `${photo.id}::jpg::${variant.categoryLabel}::${operations.length}`,
          photo,
          kind: 'convert_jpeg',
          sourceFilename: primaryOriginalName,
          relativeFolder: jpegFolder,
          outputFilename: outJpegName,
          relativeOutputPath: relJpegOut,
          isExtraTagCopy: variant.isExtra,
          categoryLabel: variant.categoryLabel,
        });
      }
    }
  }

  // Build hierarchical tree preview
  const nodeMap = new Map<string, ExportPreviewTreeNode>();
  const rootChildren: ExportPreviewTreeNode[] = [];

  const getOrCreateFolderNode = (folderPath: string): ExportPreviewTreeNode => {
    const clean = normalizeRelativePath(folderPath);
    const existing = nodeMap.get(clean);
    if (existing) return existing;

    const parts = clean ? clean.split('/') : [];
    const name = parts.length > 0 ? parts[parts.length - 1] : 'Destination Root';
    const node: ExportPreviewTreeNode = {
      path: clean,
      name,
      count: 0,
      sampleFiles: [],
      children: [],
    };
    nodeMap.set(clean, node);

    if (parts.length <= 1) {
      rootChildren.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      const parentNode = getOrCreateFolderNode(parentPath);
      parentNode.children.push(node);
    }
    return node;
  };

  for (const op of operations) {
    const node = getOrCreateFolderNode(op.relativeFolder);
    node.count++;
    if (node.sampleFiles.length < 3) {
      node.sampleFiles.push(op.outputFilename);
    }
  }

  // Roll up counts for parent folders without duplicating leaf totals
  const sortTree = (nodes: ExportPreviewTreeNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const n of nodes) sortTree(n.children);
  };
  sortTree(rootChildren);

  const originalOpsCount = operations.filter((o) => o.kind !== 'convert_jpeg').length;
  const convertOpsCount = operations.filter((o) => o.kind === 'convert_jpeg').length;

  return {
    operations,
    totalFiles: operations.length,
    totalPhotos: photos.length,
    originalOpsCount,
    convertOpsCount,
    createdFolders: Array.from(folderSet).sort((a, b) => a.localeCompare(b)),
    tree: rootChildren,
    hasMoveAction: operations.some((o) => o.kind === 'move_original'),
  };
}

/**
 * Checks whether an export destination directory lives inside (or equals) any active project source root.
 */
export function isDestinationInsideProjectSources(
  destinationDir: string,
  sources: ProjectSource[]
): ProjectSource | null {
  const cleanDest = normalizeDiskPath(destinationDir);
  if (!cleanDest || !isAbsoluteDiskPath(cleanDest)) return null;
  const destCmp = cleanDest.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '');

  for (const src of sources) {
    const root = getSourceRootPath(src, sources);
    if (!root || !isAbsoluteDiskPath(root)) continue;
    const rootCmp = root.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '');
    if (destCmp === rootCmp || destCmp.startsWith(rootCmp + '/')) {
      return src;
    }
  }
  return null;
}

export interface MovedPhotoPathUpdate {
  photoId: string;
  newFilePath: string;
  newNefPath?: string;
  newJpgPath?: string;
  newRelativePath?: string;
}

/**
 * Computes updated absolute/relative paths for catalog photos whose originals were moved during Export & Organize.
 */
export function applyMovedPhotoPathUpdates(
  photos: PhotoAsset[],
  updates: MovedPhotoPathUpdate[]
): PhotoAsset[] {
  if (updates.length === 0) return photos;
  const byId = new Map<string, MovedPhotoPathUpdate>();
  for (const u of updates) byId.set(u.photoId, u);
  return photos.map((p) => {
    const upd = byId.get(p.id);
    if (!upd) return p;
    return {
      ...p,
      filePath: normalizeDiskPath(upd.newFilePath),
      ...(upd.newNefPath ? { nefPath: normalizeDiskPath(upd.newNefPath) } : {}),
      ...(upd.newJpgPath ? { jpgPath: normalizeDiskPath(upd.newJpgPath) } : {}),
      ...(upd.newRelativePath ? { relativePath: normalizeRelativePath(upd.newRelativePath) } : {}),
    };
  });
}

export function buildAbsoluteDestinationPath(
  destinationDir: string,
  relativeFolder: string,
  outputFilename: string,
  owningSourceRoot?: string
): { absPath: string; relToSource: string } {
  const rel = normalizeRelativePath(relativeFolder ? `${relativeFolder}/${outputFilename}` : outputFilename);
  const absPath = joinDiskPaths(destinationDir, rel);
  const relToSource = owningSourceRoot ? computeRelativePathFromRoot(owningSourceRoot, absPath) : '';
  return { absPath, relToSource };
}
