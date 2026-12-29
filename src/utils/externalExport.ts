import { PhotoAsset, ProjectSource, StudioSettings } from '../types/studio';
import {
  getExeNativeBridgePort,
  isNativeBridgeAlive,
  setNativeBridgeHealth,
} from './folderOpener';
import { getLumiNative, resolvePhotoDiskPath } from './nativeBridge';

// Track temporary blob URLs created for external DownloadURL drags so we can reuse/revoke them cleanly
const dragBlobUrlCache = new Map<string, { url: string; refKey: string }>();
const MAX_DRAG_BLOB_CACHE = 40;

/**
 * Strips characters forbidden in Windows filenames and in Chrome/Edge `DownloadURL` colons.
 */
export function sanitizeDownloadFilename(name: string): string {
  const cleaned = (name || 'photo.jpg')
    .replace(/[:/\\*?"<>|\u0000-\u001f]+/g, '_')
    .trim();
  return cleaned.length > 0 ? cleaned : 'photo.jpg';
}

/**
 * Infers an accurate MIME type from a filename and optional existing MIME.
 */
export function inferMimeFromFilename(filename: string, fallbackMime?: string): string {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (fallbackMime && fallbackMime !== 'application/octet-stream') return fallbackMime;
  return 'application/octet-stream';
}

/**
 * Builds a valid Chrome/Edge/Electron `DownloadURL` payload (`<mime>:<safeFilename>:<url>`).
 * Returns null if the URL cannot safely be used by DownloadURL (e.g. relative, file://, huge data:).
 */
export function buildDownloadUrlPayload(
  mime: string,
  filename: string,
  url: string
): string | null {
  if (!url) return null;
  const isAllowed =
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('blob:') ||
    (url.startsWith('data:') && !url.startsWith('data:image/svg') && url.length < 2_000_000);
  if (!isAllowed) return null;
  const safeName = sanitizeDownloadFilename(filename);
  const safeMime = (mime || inferMimeFromFilename(safeName)).replace(/:/g, '').trim() || 'application/octet-stream';
  return `${safeMime}:${safeName}:${url}`;
}

/**
 * Determines whether `text/plain` filenames should be bundled alongside `image/png` in a ClipboardItem.
 * Chat/social apps (Telegram, Discord, WhatsApp) often prioritize `text/plain` and paste text instead
 * of the photo when both are present, so only include text when explicitly requested by user setting.
 */
export function shouldAttachPlainTextInClipboard(includeFilenamesText: boolean): boolean {
  return Boolean(includeFilenamesText);
}

/**
 * Resolves the best real `File` or `Blob` for a photo asset when exporting, copying, or dragging externally.
 */
async function resolveBestBlobForPhoto(
  photo: PhotoAsset,
  prefer: 'image' | 'jpg' | 'raw' = 'image'
): Promise<{ blob: Blob; filename: string; mime: string } | null> {
  if (prefer === 'raw') {
    const rawFile = photo.nefFile || (photo.nefHandle ? await safeGetFile(photo.nefHandle) : null);
    if (rawFile) {
      const filename = photo.nefFilename || photo.displayFilename;
      return {
        blob: rawFile,
        filename,
        mime: inferMimeFromFilename(filename, rawFile.type),
      };
    }
  }

  if (prefer === 'jpg' || prefer === 'image') {
    const jpgFile = photo.jpgFile || (photo.jpgHandle ? await safeGetFile(photo.jpgHandle) : null);
    if (jpgFile) {
      const filename = photo.jpgFilename || photo.displayFilename;
      return {
        blob: jpgFile,
        filename,
        mime: inferMimeFromFilename(filename, jpgFile.type),
      };
    }
  }

  if (photo.fullBlob) {
    const ext = photo.fullBlob.type.includes('png') ? 'png' : 'jpg';
    const base = photo.displayFilename.replace(/\.[^.]+$/, '');
    const filename = `${base}.${ext}`;
    return {
      blob: photo.fullBlob,
      filename,
      mime: inferMimeFromFilename(filename, photo.fullBlob.type),
    };
  }

  if (photo.thumbBlob) {
    const base = photo.displayFilename.replace(/\.[^.]+$/, '');
    const filename = `${base}.jpg`;
    return {
      blob: photo.thumbBlob,
      filename,
      mime: inferMimeFromFilename(filename, photo.thumbBlob.type),
    };
  }

  if (photo.nefFile) {
    const filename = photo.nefFilename || photo.displayFilename;
    return {
      blob: photo.nefFile,
      filename,
      mime: inferMimeFromFilename(filename, photo.nefFile.type),
    };
  }

  if (photo.nefHandle) {
    const rawFile = await safeGetFile(photo.nefHandle);
    if (rawFile) {
      const filename = photo.nefFilename || photo.displayFilename;
      return {
        blob: rawFile,
        filename,
        mime: inferMimeFromFilename(filename, rawFile.type),
      };
    }
  }

  // Fallback for sample/data-URL assets
  const url = photo.fullResUrl || photo.thumbnailUrl;
  if (url) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        const ext = blob.type.includes('svg') ? 'png' : blob.type.includes('png') ? 'png' : 'jpg';
        const base = photo.displayFilename.replace(/\.[^.]+$/, '');
        if (blob.type.includes('svg')) {
          const pngBlob = await rasterizeUrlToBlob(url, 'image/png');
          if (pngBlob) {
            return { blob: pngBlob, filename: `${base}.png`, mime: 'image/png' };
          }
        }
        const filename = `${base}.${ext}`;
        return {
          blob,
          filename,
          mime: inferMimeFromFilename(filename, blob.type),
        };
      }
    } catch {
      // Ignore fetch failure
    }
  }

  return null;
}

/**
 * Synchronously resolves an in-memory `File` for dragstart (`dt.items.add`).
 */
function resolveSyncFileForDrag(photo: PhotoAsset): File | null {
  if (photo.jpgFile) {
    return photo.jpgFile;
  }
  if (photo.fullBlob) {
    const ext = photo.fullBlob.type.includes('png') ? 'png' : 'jpg';
    const base = photo.displayFilename.replace(/\.[^.]+$/, '');
    const filename = sanitizeDownloadFilename(`${base}.${ext}`);
    const mime = inferMimeFromFilename(filename, photo.fullBlob.type);
    return new File([photo.fullBlob], filename, { type: mime });
  }
  if (photo.nefFile) {
    return photo.nefFile;
  }
  if (photo.thumbBlob) {
    const base = photo.displayFilename.replace(/\.[^.]+$/, '');
    const filename = sanitizeDownloadFilename(`${base}.jpg`);
    const mime = inferMimeFromFilename(filename, photo.thumbBlob.type);
    return new File([photo.thumbBlob], filename, { type: mime });
  }
  return null;
}

function getOrCreateDragBlobUrl(photoId: string, file: File): string {
  const refKey = `${file.name}:${file.size}:${file.lastModified}`;
  const existing = dragBlobUrlCache.get(photoId);
  if (existing && existing.refKey === refKey) {
    return existing.url;
  }
  if (existing) {
    try {
      URL.revokeObjectURL(existing.url);
    } catch {
      // Ignore
    }
  }
  const url = URL.createObjectURL(file);
  dragBlobUrlCache.set(photoId, { url, refKey });
  if (dragBlobUrlCache.size > MAX_DRAG_BLOB_CACHE) {
    const oldestKey = dragBlobUrlCache.keys().next().value;
    if (oldestKey) {
      const oldest = dragBlobUrlCache.get(oldestKey);
      if (oldest) {
        try {
          URL.revokeObjectURL(oldest.url);
        } catch {
          // Ignore
        }
      }
      dragBlobUrlCache.delete(oldestKey);
    }
  }
  return url;
}

function makeUniqueFilenameSet(): (desired: string) => string {
  const used = new Set<string>();
  return (desired: string) => {
    const safe = sanitizeDownloadFilename(desired);
    const key = safe.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      return safe;
    }
    const dot = safe.lastIndexOf('.');
    const base = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : '';
    let i = 1;
    while (used.has(`${base}_${String(i).padStart(2, '0')}${ext}`.toLowerCase())) {
      i++;
    }
    const next = `${base}_${String(i).padStart(2, '0')}${ext}`;
    used.add(next.toLowerCase());
    return next;
  };
}

function makeBridgeToken(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

async function safeGetFile(handle: any): Promise<File | null> {
  try {
    if (handle && typeof handle.getFile === 'function') {
      return await handle.getFile();
    }
  } catch {
    // Ignore permission errors
  }
  return null;
}

async function rasterizeUrlToBlob(url: string, mime: 'image/png' | 'image/jpeg'): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth || 960);
        canvas.height = Math.max(1, img.naturalHeight || 640);
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((b) => resolve(b), mime, mime === 'image/jpeg' ? 0.94 : undefined);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function convertBlobToPngBlob(blob: Blob): Promise<Blob | null> {
  if (blob.type === 'image/png') return blob;
  const objUrl = URL.createObjectURL(blob);
  try {
    return await rasterizeUrlToBlob(objUrl, 'image/png');
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * Stages a single photo's real binary bytes into the Windows `.EXE` native localhost bridge.
 */
async function stageBlobToNativeBridge(
  bridgePort: string,
  params: { token?: string; session?: string; filename: string; mime: string; blob: Blob }
): Promise<boolean> {
  const safeName = sanitizeDownloadFilename(params.filename);
  const parts: string[] = [];
  if (params.token) parts.push(`token=${encodeURIComponent(params.token)}`);
  if (params.session) parts.push(`session=${encodeURIComponent(params.session)}`);
  parts.push(`name=${encodeURIComponent(safeName)}`);
  parts.push(`mime=${encodeURIComponent(params.mime || 'application/octet-stream')}`);
  try {
    const res = await fetch(`http://127.0.0.1:${bridgePort}/stage-file?${parts.join('&')}`, {
      method: 'POST',
      headers: {
        'Content-Type': params.mime || 'application/octet-stream',
        'X-Filename': encodeURIComponent(safeName),
      },
      body: params.blob,
    });
    if (res.ok) setNativeBridgeHealth(bridgePort, true);
    return res.ok;
  } catch {
    setNativeBridgeHealth(bridgePort, false);
    return false;
  }
}

/**
 * Populates `DataTransfer` during photo dragstart so selected photos can be dragged
 * OUT of the app onto Desktop, Windows Explorer, browser upload inputs, or chat apps.
 *
 * IMPORTANT: Intentionally does NOT write `text/plain` filenames or `blob:` `text/uri-list`
 * when real File/DownloadURL data is attached — otherwise Telegram, Discord, Explorer, and
 * browsers paste/drop the filename text instead of the actual image file.
 */
export function populateExternalDragData(
  dt: DataTransfer,
  photos: PhotoAsset[]
): void {
  if (!photos || photos.length === 0) return;

  let attachedRealFile = false;
  let attachedDownloadUrl = false;
  let primarySyncFile: File | null = null;

  // 1) Synchronously attach real File objects (from File or in-memory fullBlob/thumbBlob)
  //    so browser drop targets (Telegram Web, Discord Web, Gmail, file inputs) get real Files.
  for (const photo of photos.slice(0, 25)) {
    const fileObj = resolveSyncFileForDrag(photo);
    if (fileObj) {
      if (!primarySyncFile) primarySyncFile = fileObj;
      if (dt.items && typeof dt.items.add === 'function') {
        try {
          dt.items.add(fileObj);
          attachedRealFile = true;
        } catch {
          // Some browsers disallow adding File items during synthetic drag
        }
      }
    }
  }

  const primary = photos[0];
  const fallbackName = sanitizeDownloadFilename(
    primarySyncFile?.name || primary.jpgFilename || primary.nefFilename || primary.displayFilename
  );
  const fallbackMime = inferMimeFromFilename(fallbackName, primarySyncFile?.type);
  const bridgePort = getExeNativeBridgePort();
  const bridgeAlive = Boolean(bridgePort && isNativeBridgeAlive());

  // 2) Inside Windows standalone .EXE launcher (only when bridge is confirmed alive!), register a
  //    real localhost HTTP DownloadURL immediately and stream the photo bytes asynchronously.
  if (bridgePort && bridgeAlive) {
    const token = makeBridgeToken('drag');
    const session = makeBridgeToken('dragsess');
    const bridgeUrl = `http://127.0.0.1:${bridgePort}/drag-file/${token}/${encodeURIComponent(fallbackName)}`;
    const payload = buildDownloadUrlPayload(fallbackMime, fallbackName, bridgeUrl);
    if (payload) {
      try {
        dt.setData('DownloadURL', payload);
        attachedDownloadUrl = true;
      } catch {
        // Ignore restriction
      }
    }

    // Stream real file bytes right away (prioritizing primary photo for fastest drop response)
    (async () => {
      try {
        const primaryBlob = primarySyncFile
          ? { blob: primarySyncFile, filename: primarySyncFile.name, mime: fallbackMime }
          : await resolveBestBlobForPhoto(primary, 'image');
        if (primaryBlob) {
          await stageBlobToNativeBridge(bridgePort, {
            token,
            session,
            filename: fallbackName,
            mime: primaryBlob.mime || fallbackMime,
            blob: primaryBlob.blob,
          });
        }
      } catch {
        // Bridge unavailable or unreachable — ignore gracefully
      }
    })();
  } else {
    // 3) Standard web browser (http/https): use Chrome/Edge `DownloadURL` backed by a real blob/http URL
    let downloadUrl = '';
    if (primarySyncFile) {
      downloadUrl = getOrCreateDragBlobUrl(primary.id, primarySyncFile);
    } else {
      const rawUrl = primary.fullResUrl || primary.thumbnailUrl || '';
      if (rawUrl.startsWith('/') || rawUrl.startsWith('./')) {
        downloadUrl = `${window.location.origin}${rawUrl.startsWith('.') ? rawUrl.slice(1) : rawUrl}`;
      } else {
        downloadUrl = rawUrl;
      }
    }

    const payload = buildDownloadUrlPayload(fallbackMime, fallbackName, downloadUrl);
    if (payload) {
      try {
        dt.setData('DownloadURL', payload);
        attachedDownloadUrl = true;
      } catch {
        // Ignore browser restriction
      }
    }
  }

  // 4) Last-resort text/plain fallback ONLY when we have neither a real File nor a DownloadURL
  if (!attachedRealFile && !attachedDownloadUrl) {
    try {
      dt.setData('text/plain', photos.map((p) => p.displayFilename).join('\n'));
    } catch {
      // Ignore
    }
  }
}

export interface ClipboardCopyResult {
  success: boolean;
  copiedImage: boolean;
  copiedFiles: boolean;
  copiedText: boolean;
  count: number;
  message: string;
}

/**
 * Copies selected photo(s) to the system clipboard so users can paste/upload
 * directly into Windows Explorer, Desktop, Telegram, browsers, Discord, or Photoshop.
 *
 * - Inside Windows `.EXE` (`bridgePort`): stages real file bytes and writes Windows `CF_HDROP`
 *   (`DataFormats.FileDrop` for ALL selected files) + detached `Bitmap` (for single image).
 * - Inside browsers: calls `navigator.clipboard.write([new ClipboardItem({ 'image/png': Promise<Blob> })])`
 *   synchronously within the user gesture so Chromium never loses activation and never falls back
 *   to filename text.
 */
export async function copyPhotosToClipboard(
  photos: PhotoAsset[],
  includeFilenamesText = false,
  sources?: ProjectSource[]
): Promise<ClipboardCopyResult> {
  if (photos.length === 0) {
    return {
      success: false,
      copiedImage: false,
      copiedFiles: false,
      copiedText: false,
      count: 0,
      message: 'No photos selected to copy.',
    };
  }

  const electronNative = getLumiNative();
  if (electronNative) {
    const diskPaths = photos
      .slice(0, 100)
      .map((p) => resolvePhotoDiskPath(p, 'jpg', sources) || resolvePhotoDiskPath(p, 'any', sources))
      .filter((p): p is string => typeof p === 'string' && p.length > 0);
    if (diskPaths.length > 0) {
      try {
        const res = await electronNative.clipboard.copyFiles(diskPaths);
        if (res.ok) {
          return {
            success: true,
            copiedImage: true,
            copiedFiles: true,
            copiedText: false,
            count: res.count,
            message:
              res.count === 1
                ? `Copied "${photos[0].displayFilename}" file to Windows clipboard — Ctrl+V anywhere.`
                : `Copied ${res.count} photo files to Windows clipboard — Ctrl+V into Explorer, Telegram, or apps.`,
          };
        }
      } catch {
        // Fall through to browser Clipboard API
      }
    }
  }

  const bridgePort = getExeNativeBridgePort();
  const bridgeAlive = Boolean(bridgePort && isNativeBridgeAlive());

  // 1) Native Windows `.EXE` Clipboard Bridge: ONLY enter when bridge is confirmed alive so a
  //    dead port never waits for TCP timeout and expires Chromium's user-activation gesture!
  if (bridgePort && bridgeAlive) {
    try {
      const session = makeBridgeToken('clip');
      const uniqueName = makeUniqueFilenameSet();
      const targetList = photos.slice(0, 50);
      let stagedCount = 0;

      for (const photo of targetList) {
        const resolved = await resolveBestBlobForPhoto(photo, 'image');
        if (!resolved) continue;
        const safeName = uniqueName(resolved.filename);
        const ok = await stageBlobToNativeBridge(bridgePort, {
          session,
          filename: safeName,
          mime: resolved.mime,
          blob: resolved.blob,
        });
        if (ok) stagedCount++;
        else if (!isNativeBridgeAlive()) break;
      }

      if (stagedCount > 0 && isNativeBridgeAlive()) {
        const commitRes = await fetch(
          `http://127.0.0.1:${bridgePort}/copy-commit?session=${encodeURIComponent(session)}`,
          { method: 'POST' }
        );
        if (commitRes.ok) {
          return {
            success: true,
            copiedImage: true,
            copiedFiles: true,
            copiedText: false,
            count: stagedCount,
            message:
              stagedCount === 1
                ? `Copied "${photos[0].displayFilename}" file to Windows clipboard — Ctrl+V anywhere.`
                : `Copied ${stagedCount} photo files to Windows clipboard — Ctrl+V into Explorer, Telegram, or apps.`,
          };
        }
      }
    } catch {
      setNativeBridgeHealth(bridgePort, false);
      // Fall through to browser Clipboard API
    }
  }

  const filenamesText = photos.map((p) => p.displayFilename).join('\n');
  const attachText = shouldAttachPlainTextInClipboard(includeFilenamesText);

  // 2) Browser Clipboard API: pass a Promise<Blob> directly inside `new ClipboardItem(...)`
  //    so `navigator.clipboard.write` is invoked SYNCHRONOUSLY while user activation is valid!
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      const pngBlobPromise = (async () => {
        const resolved = await resolveBestBlobForPhoto(photos[0], 'image');
        if (!resolved) throw new Error('No image bytes available');
        const pngBlob = await convertBlobToPngBlob(resolved.blob);
        if (!pngBlob) throw new Error('Could not convert photo to PNG');
        return pngBlob;
      })();

      const itemData: Record<string, Blob | Promise<Blob>> = {
        'image/png': pngBlobPromise,
      };
      if (attachText) {
        itemData['text/plain'] = new Blob([filenamesText], { type: 'text/plain' });
      }

      await navigator.clipboard.write([new ClipboardItem(itemData)]);
      return {
        success: true,
        copiedImage: true,
        copiedFiles: false,
        copiedText: attachText,
        count: photos.length,
        message:
          photos.length === 1
            ? `Copied "${photos[0].displayFilename}" image to clipboard — ready to paste/upload.`
            : `Copied "${photos[0].displayFilename}" image to clipboard (use Ctrl+E or Windows .EXE for all ${photos.length} files).`,
      };
    } catch {
      // Retry with awaited blob for older browsers that reject Promise<Blob> inside ClipboardItem
      try {
        const resolved = await resolveBestBlobForPhoto(photos[0], 'image');
        if (resolved) {
          const pngBlob = await convertBlobToPngBlob(resolved.blob);
          if (pngBlob) {
            const itemData: Record<string, Blob> = { 'image/png': pngBlob };
            if (attachText) {
              itemData['text/plain'] = new Blob([filenamesText], { type: 'text/plain' });
            }
            await navigator.clipboard.write([new ClipboardItem(itemData)]);
            return {
              success: true,
              copiedImage: true,
              copiedFiles: false,
              copiedText: attachText,
              count: photos.length,
              message:
                photos.length === 1
                  ? `Copied "${photos[0].displayFilename}" image to clipboard — ready to paste/upload.`
                  : `Copied "${photos[0].displayFilename}" image to clipboard (use Ctrl+E or Windows .EXE for all ${photos.length} files).`,
            };
          }
        }
      } catch {
        // Both image clipboard strategies failed
      }
    }
  }

  // 3) Filename-only fallback ONLY if explicitly requested or image copy completely unsupported
  if (attachText && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(filenamesText);
      return {
        success: true,
        copiedImage: false,
        copiedFiles: false,
        copiedText: true,
        count: photos.length,
        message: `Image copy blocked — copied ${photos.length} filename${photos.length === 1 ? '' : 's'} only.`,
      };
    } catch {
      // Ignore
    }
  }

  return {
    success: false,
    copiedImage: false,
    copiedFiles: false,
    copiedText: false,
    count: photos.length,
    message: bridgePort
      ? bridgeAlive
        ? 'Native clipboard bridge failed — rebuild LuminanceRAW.exe (v3.3) to enable Windows file copy.'
        : 'LuminanceRAW.exe bridge is offline — rebuild & relaunch via LuminanceRAW.exe (v3.3), or use Ctrl+E Export.'
      : 'Browser blocked image clipboard copy — use Ctrl+E Export or run via LuminanceRAW.exe.',
  };
}

/**
 * Generates a unique filename inside a directory so existing files are never overwritten.
 */
async function getUniqueFileHandle(dirHandle: any, desiredName: string): Promise<{ handle: any; finalName: string }> {
  const dotIdx = desiredName.lastIndexOf('.');
  const base = dotIdx > 0 ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = dotIdx > 0 ? desiredName.slice(dotIdx) : '';

  const exists = async (name: string) => {
    try {
      await dirHandle.getFileHandle(name);
      return true;
    } catch {
      return false;
    }
  };

  let candidate = desiredName;
  let counter = 1;
  while (await exists(candidate)) {
    candidate = `${base}_${String(counter).padStart(2, '0')}${ext}`;
    counter++;
  }
  const handle = await dirHandle.getFileHandle(candidate, { create: true });
  return { handle, finalName: candidate };
}

/**
 * Quick-exports selected photos directly into a single directory chosen by the user,
 * respecting `quickExportRawPairMode` and preventing overwrites via automatic numbering.
 */
export async function exportPhotosToDirectory(
  photos: PhotoAsset[],
  dirHandle: any | null,
  pairMode: StudioSettings['quickExportRawPairMode'] = 'both'
): Promise<{ exportedCount: number; method: 'disk' | 'download'; folderName: string }> {
  if (photos.length === 0) {
    return { exportedCount: 0, method: dirHandle ? 'disk' : 'download', folderName: '' };
  }

  // Collect concrete files to export per photo according to pairMode
  const tasks: Array<{ blob: Blob; filename: string }> = [];
  for (const photo of photos) {
    if (photo.format === 'RAW+JPG' && pairMode === 'both') {
      const jpg = await resolveBestBlobForPhoto(photo, 'jpg');
      const raw = await resolveBestBlobForPhoto(photo, 'raw');
      if (jpg) tasks.push({ blob: jpg.blob, filename: jpg.filename });
      if (raw && (!jpg || raw.filename !== jpg.filename)) {
        tasks.push({ blob: raw.blob, filename: raw.filename });
      }
    } else if (pairMode === 'raw_only') {
      const raw = await resolveBestBlobForPhoto(photo, 'raw');
      if (raw) tasks.push({ blob: raw.blob, filename: raw.filename });
    } else {
      const img = await resolveBestBlobForPhoto(photo, 'jpg');
      if (img) tasks.push({ blob: img.blob, filename: img.filename });
    }
  }

  if (dirHandle && typeof dirHandle.getFileHandle === 'function') {
    let written = 0;
    for (const task of tasks) {
      try {
        const { handle } = await getUniqueFileHandle(dirHandle, task.filename);
        const writable = await handle.createWritable();
        await writable.write(task.blob);
        await writable.close();
        written++;
      } catch {
        // Skip failed file
      }
    }
    return {
      exportedCount: written,
      method: 'disk',
      folderName: dirHandle.name || 'Exported Folder',
    };
  }

  // Browser fallback when showDirectoryPicker is unavailable
  let downloaded = 0;
  for (const task of tasks) {
    try {
      const url = URL.createObjectURL(task.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = task.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      downloaded++;
    } catch {
      // Ignore
    }
  }
  return {
    exportedCount: downloaded,
    method: 'download',
    folderName: 'Downloads',
  };
}
