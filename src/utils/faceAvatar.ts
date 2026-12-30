import { CategoryAvatarCrop, PhotoAsset } from '../types/studio';

export interface NormalizedAvatarCrop {
  cx: number;
  cy: number;
  zoom: number;
}

export interface SquareSourceRect {
  sx: number;
  sy: number;
  sSize: number;
}

export function clampAvatarCrop(crop: NormalizedAvatarCrop): NormalizedAvatarCrop {
  const zoom = Number.isFinite(crop.zoom) ? Math.max(1, Math.min(5, crop.zoom)) : 1.35;
  const cx = Number.isFinite(crop.cx) ? Math.max(0, Math.min(1, crop.cx)) : 0.5;
  const cy = Number.isFinite(crop.cy) ? Math.max(0, Math.min(1, crop.cy)) : 0.34;
  return { cx, cy, zoom };
}

/**
 * Smart center-top portrait crop fallback when browser FaceDetector is unavailable
 * or detects no face in the frame.
 */
export function computeSmartPortraitCrop(
  imgWidth: number,
  imgHeight: number
): NormalizedAvatarCrop {
  if (imgWidth <= 0 || imgHeight <= 0) {
    return { cx: 0.5, cy: 0.35, zoom: 1.35 };
  }
  const aspect = imgWidth / imgHeight;
  if (aspect < 0.85) {
    // Tall portrait photo — focus upper-third where head/shoulders sit
    return { cx: 0.5, cy: 0.32, zoom: 1.55 };
  }
  if (aspect > 1.3) {
    // Wide landscape photo — slightly higher than dead center
    return { cx: 0.5, cy: 0.36, zoom: 1.25 };
  }
  return { cx: 0.5, cy: 0.34, zoom: 1.35 };
}

/**
 * Convert a detected face bounding box into a normalized square crop with
 * comfortable headroom padding around the face.
 */
export function computeFaceBoundingBoxCrop(
  box: { x: number; y: number; width: number; height: number },
  imgWidth: number,
  imgHeight: number
): NormalizedAvatarCrop {
  if (imgWidth <= 0 || imgHeight <= 0 || box.width <= 0 || box.height <= 0) {
    return computeSmartPortraitCrop(imgWidth, imgHeight);
  }
  const baseSide = Math.min(imgWidth, imgHeight);
  // Tight 1.55x framing around the detected face so it fills ~60-70% of the circular avatar
  const desiredFaceSide = Math.max(box.width, box.height) * 1.55;
  const rawZoom = baseSide / Math.max(1, desiredFaceSide);
  const cx = (box.x + box.width * 0.5) / imgWidth;
  // Bias slightly upward (~7%) toward eyes/forehead so the face sits centered in the circle
  const cy = (box.y + box.height * 0.43) / imgHeight;
  return clampAvatarCrop({ cx, cy, zoom: rawZoom });
}

/**
 * Compute pixel-space square crop rectangle strictly bounded inside [0, imgWidth] x [0, imgHeight].
 */
export function computeSquareSourceRect(
  imgWidth: number,
  imgHeight: number,
  crop: NormalizedAvatarCrop
): SquareSourceRect {
  const safeW = Math.max(1, imgWidth);
  const safeH = Math.max(1, imgHeight);
  const clamped = clampAvatarCrop(crop);
  const baseSide = Math.min(safeW, safeH);
  const sSize = Math.max(1, Math.min(baseSide, baseSide / clamped.zoom));

  const maxSx = Math.max(0, safeW - sSize);
  const maxSy = Math.max(0, safeH - sSize);
  const sx = Math.max(0, Math.min(maxSx, clamped.cx * safeW - sSize / 2));
  const sy = Math.max(0, Math.min(maxSy, clamped.cy * safeH - sSize / 2));

  return { sx, sy, sSize };
}

/**
 * Pick the best candidate photo for a tag's default face avatar.
 * Prefers non-rejected photos with a thumbnail URL, favoring higher star ratings.
 */
export function pickDefaultTagAvatarPhoto(
  categoryId: string,
  photos: PhotoAsset[]
): PhotoAsset | null {
  let best: PhotoAsset | null = null;
  let bestScore = -1;

  for (const p of photos) {
    if (p.rejected || !p.categoryIds.includes(categoryId)) continue;
    const url = p.thumbnailUrl || p.fullResUrl;
    if (!url) continue;
    const score = (p.rating || 0) * 10 + (p.thumbnailUrl ? 2 : 0) + (p.isSample ? 0 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for avatar crop'));
    img.src = src;
  });
}

function drawRotatedSourceToCanvas(
  img: HTMLImageElement,
  rotation: number
): HTMLCanvasElement {
  const rot = ((rotation || 0) % 360 + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const natW = img.naturalWidth || img.width || 1;
  const natH = img.naturalHeight || img.height || 1;
  const cw = swap ? natH : natW;
  const ch = swap ? natW : natH;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.save();
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
    ctx.restore();
  }
  return canvas;
}

interface DetectedFaceLike {
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface FaceDetectorConstructorLike {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): {
    detect: (source: CanvasImageSource) => Promise<DetectedFaceLike[]>;
  };
}

/**
 * Attempt browser-native FaceDetector API on the image/canvas; fall back cleanly
 * to the smart center-top portrait crop when unavailable or no face is found.
 */
export async function detectFaceCropOnSource(
  source: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number
): Promise<NormalizedAvatarCrop> {
  const ctor = (
    typeof window !== 'undefined'
      ? (window as unknown as { FaceDetector?: FaceDetectorConstructorLike }).FaceDetector
      : undefined
  );

  if (typeof ctor === 'function') {
    try {
      const detector = new ctor({ fastMode: true, maxDetectedFaces: 3 });
      const faces = await detector.detect(source);
      if (Array.isArray(faces) && faces.length > 0) {
        let largest: { x: number; y: number; width: number; height: number } | null = null;
        let maxArea = 0;
        for (const f of faces) {
          const b = f?.boundingBox;
          if (!b) continue;
          const area = b.width * b.height;
          if (area > maxArea) {
            maxArea = area;
            largest = b;
          }
        }
        if (largest) {
          return computeFaceBoundingBoxCrop(largest, width, height);
        }
      }
    } catch {
      // FaceDetector unavailable/unsupported on this platform — fall back cleanly
    }
  }

  return computeSmartPortraitCrop(width, height);
}

/**
 * Render a crisp square JPEG data URL avatar (default 96x96) from a source image/canvas.
 */
export function renderAvatarDataUrl(
  source: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
  crop: NormalizedAvatarCrop,
  outputSize = 96
): string {
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const rect = computeSquareSourceRect(width, height, crop);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, rect.sx, rect.sy, rect.sSize, rect.sSize, 0, 0, outputSize, outputSize);
  try {
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    return '';
  }
}

async function loadScaledDrawableForAvatar(
  photo: PhotoAsset,
  maxDim = 640
): Promise<{ source: HTMLImageElement | HTMLCanvasElement; width: number; height: number } | null> {
  const rot = ((photo.rotation || 0) % 360 + 360) % 360;
  const blob = photo.thumbBlob || photo.fullBlob || photo.jpgFile;
  if (blob && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const natW = bitmap.width || 1;
      const natH = bitmap.height || 1;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const dw = Math.max(1, Math.round(natW * scale));
      const dh = Math.max(1, Math.round(natH * scale));
      const swap = rot === 90 || rot === 270;
      const cw = swap ? dh : dw;
      const ch = swap ? dw : dh;
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.translate(cw / 2, ch / 2);
        if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      }
      bitmap.close();
      return { source: canvas, width: cw, height: ch };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const src = photo.thumbnailUrl || photo.fullResUrl;
  if (!src) return null;
  const img = await loadHtmlImage(src);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) return null;

  if (rot === 0 && Math.max(natW, natH) <= maxDim) {
    return { source: img, width: natW, height: natH };
  }

  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const dw = Math.max(1, Math.round(natW * scale));
  const dh = Math.max(1, Math.round(natH * scale));
  const swap = rot === 90 || rot === 270;
  const cw = swap ? dh : dw;
  const ch = swap ? dw : dh;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.save();
    ctx.translate(cw / 2, ch / 2);
    if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
  return { source: canvas, width: cw, height: ch };
}

/**
 * Generate a tag avatar automatically from a PhotoAsset using FaceDetector
 * with smart center-top portrait fallback.
 */
export async function generateAutoTagAvatarFromPhoto(
  photo: PhotoAsset,
  outputSize = 96
): Promise<{ avatarUrl: string; avatarCrop: CategoryAvatarCrop } | null> {
  if (typeof document === 'undefined') return null;

  try {
    const loaded = await loadScaledDrawableForAvatar(photo, 512);
    if (!loaded) return null;

    const crop = await detectFaceCropOnSource(loaded.source, loaded.width, loaded.height);
    const avatarUrl = renderAvatarDataUrl(loaded.source, loaded.width, loaded.height, crop, outputSize);
    if (!avatarUrl) return null;

    return {
      avatarUrl,
      avatarCrop: {
        ...crop,
        photoId: photo.id,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Generate a square avatar from a user-selected manual crop.
 */
export async function generateManualTagAvatarFromPhoto(
  photo: PhotoAsset,
  crop: NormalizedAvatarCrop,
  outputSize = 112
): Promise<{ avatarUrl: string; avatarCrop: CategoryAvatarCrop } | null> {
  const src = photo.thumbnailUrl || photo.fullResUrl;
  if (!src || typeof document === 'undefined') return null;

  try {
    const img = await loadHtmlImage(src);
    const rot = ((photo.rotation || 0) % 360 + 360) % 360;
    const source: HTMLImageElement | HTMLCanvasElement =
      rot !== 0 ? drawRotatedSourceToCanvas(img, rot) : img;
    const width = source instanceof HTMLCanvasElement ? source.width : img.naturalWidth || img.width;
    const height =
      source instanceof HTMLCanvasElement ? source.height : img.naturalHeight || img.height;
    if (!width || !height) return null;

    const clamped = clampAvatarCrop(crop);
    const avatarUrl = renderAvatarDataUrl(source, width, height, clamped, outputSize);
    if (!avatarUrl) return null;

    return {
      avatarUrl,
      avatarCrop: {
        ...clamped,
        photoId: photo.id,
      },
    };
  } catch {
    return null;
  }
}
