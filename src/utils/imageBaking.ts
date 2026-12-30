/**
 * Pure utilities & browser canvas pipeline to:
 *  1) Bake EXIF / outer TIFF orientation (0x0112) directly into upright JPEG pixels (orientation = 1),
 *     eliminating sideways Nikon .NEF / RAW portrait thumbnails and CSS double-rotation bugs.
 *  2) Downscale Grid & Filmstrip thumbnails to max 420px long edge (~25 KB, <0.5 MB decoded RGBA)
 *     so native/GPU bitmap RAM stays lean (~400–600 MB instead of 1.9 GB).
 */

export const THUMB_MAX_LONG_EDGE = 420;
export const THUMB_JPEG_QUALITY = 0.8;
export const PREVIEW_JPEG_QUALITY = 0.92;

export function orientationTagToDegrees(orientation?: number): 0 | 90 | 180 | 270 {
  switch (orientation) {
    case 3:
    case 4:
      return 180;
    case 6:
    case 5:
      return 90;
    case 8:
    case 7:
      return 270;
    default:
      return 0;
  }
}

/**
 * Inspects a standalone JPEG byte stream for its APP1 EXIF IFD0 Orientation tag (0x0112).
 * Returns 1..8 (defaults to 1 if absent or unreadable).
 */
export function readJpegExifOrientationTag(bytes: Uint8Array): number {
  if (!bytes || bytes.byteLength < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1;
  }
  const len = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 2;
  while (pos + 4 < len) {
    if (bytes[pos] !== 0xff) break;
    while (pos < len && bytes[pos] === 0xff) pos++;
    if (pos + 2 >= len) break;
    const marker = bytes[pos];
    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
    const segLen = view.getUint16(pos + 1, false);
    if (segLen < 2 || pos + 1 + segLen > len) break;

    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      bytes[pos + 3] === 0x45 && // E
      bytes[pos + 4] === 0x78 && // x
      bytes[pos + 5] === 0x69 && // i
      bytes[pos + 6] === 0x66 && // f
      bytes[pos + 7] === 0x00 &&
      bytes[pos + 8] === 0x00
    ) {
      const tiffStart = pos + 9;
      const tiffLen = pos + 1 + segLen - tiffStart;
      if (tiffLen < 8) return 1;
      const b0 = bytes[tiffStart];
      const b1 = bytes[tiffStart + 1];
      const le = b0 === 0x49 && b1 === 0x49;
      const be = b0 === 0x4d && b1 === 0x4d;
      if (!le && !be) return 1;
      const ifdOffset = view.getUint32(tiffStart + 4, le);
      if (ifdOffset < 8 || ifdOffset + 2 > tiffLen) return 1;
      const count = view.getUint16(tiffStart + ifdOffset, le);
      if (count > 256) return 1;
      for (let i = 0; i < count; i++) {
        const entry = tiffStart + ifdOffset + 2 + i * 12;
        if (entry + 12 > tiffStart + tiffLen) break;
        const tag = view.getUint16(entry, le);
        if (tag === 0x0112) {
          const val = view.getUint16(entry + 8, le);
          if (val >= 1 && val <= 8) return val;
        }
      }
      return 1;
    }
    pos += 1 + segLen;
  }
  return 1;
}

/**
 * Pure math computing baked output dimensions after optional rotation and aspect-preserving downscale.
 */
export function computeBakedDimensions(
  srcWidth: number,
  srcHeight: number,
  rotateDegrees: number,
  maxLongEdge = THUMB_MAX_LONG_EDGE
): { width: number; height: number; drawWidth: number; drawHeight: number; swapAxes: boolean } {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const normDeg = ((rotateDegrees % 360) + 360) % 360;
  const swapAxes = normDeg === 90 || normDeg === 270;

  const orientedW = swapAxes ? safeH : safeW;
  const orientedH = swapAxes ? safeW : safeH;

  let scale = 1;
  if (maxLongEdge > 0) {
    const longEdge = Math.max(orientedW, orientedH);
    if (longEdge > maxLongEdge) {
      scale = maxLongEdge / longEdge;
    }
  }

  const width = Math.max(1, Math.round(orientedW * scale));
  const height = Math.max(1, Math.round(orientedH * scale));
  const drawWidth = Math.max(1, Math.round(safeW * scale));
  const drawHeight = Math.max(1, Math.round(safeH * scale));
  return { width, height, drawWidth, drawHeight, swapAxes };
}

export interface BakeUprightOptions {
  /** Outer TIFF / container rotation degrees (0, 90, 180, 270) when JPEG lacks EXIF 0x0112 */
  orientationDegrees?: number;
  /** True if the JPEG buffer itself already carries a matching non-1 EXIF Orientation tag */
  embeddedHasExifOrientation?: boolean;
  /** Max long edge in pixels (e.g. 420 for Grid/Filmstrip thumbs; 0 = keep full resolution) */
  maxLongEdge?: number;
  /** JPEG output quality (0..1) */
  quality?: number;
}

export interface BakedUprightResult {
  blob: Blob;
  width: number;
  height: number;
  didBake: boolean;
}

/**
 * Produces a JPEG Blob whose pixels are permanently upright (`orientation = 1`) and
 * optionally downscaled to `maxLongEdge`. Never double-rotates: if the JPEG carries
 * its own non-1 EXIF Orientation tag, Chromium applies it once during decode
 * (`imageOrientation: 'from-image'`); otherwise we rotate manually on canvas.
 */
export async function bakeUprightImageBlob(
  source: Blob | Uint8Array,
  options: BakeUprightOptions = {}
): Promise<BakedUprightResult> {
  const maxLongEdge =
    typeof options.maxLongEdge === 'number' ? Math.max(0, options.maxLongEdge) : THUMB_MAX_LONG_EDGE;
  const quality =
    typeof options.quality === 'number'
      ? Math.max(0.4, Math.min(0.98, options.quality))
      : maxLongEdge > 0
        ? THUMB_JPEG_QUALITY
        : PREVIEW_JPEG_QUALITY;
  const rawDeg = (((options.orientationDegrees || 0) % 360) + 360) % 360;

  let blob: Blob;
  let embeddedTag = 1;
  if (source instanceof Blob) {
    blob = source;
    if (typeof options.embeddedHasExifOrientation === 'boolean') {
      embeddedTag = options.embeddedHasExifOrientation ? 6 : 1; // Non-1 sentinel
    } else {
      try {
        const head = new Uint8Array(await source.slice(0, 65536).arrayBuffer());
        embeddedTag = readJpegExifOrientationTag(head);
      } catch {
        embeddedTag = 1;
      }
    }
  } else {
    const copy = new Uint8Array(source.byteLength);
    copy.set(source);
    blob = new Blob([copy], { type: 'image/jpeg' });
    embeddedTag =
      typeof options.embeddedHasExifOrientation === 'boolean'
        ? options.embeddedHasExifOrientation
          ? 6
          : 1
        : readJpegExifOrientationTag(source);
  }

  const embeddedHasNon1 = embeddedTag > 1 && embeddedTag <= 8;
  const manualRotateDeg = embeddedHasNon1 ? 0 : rawDeg;

  // Fast skip for full-res mode when pixels are already upright and no downscale is needed
  if (maxLongEdge === 0 && !embeddedHasNon1 && manualRotateDeg === 0) {
    return { blob, width: 0, height: 0, didBake: false };
  }

  if (typeof createImageBitmap !== 'function') {
    return { blob, width: 0, height: 0, didBake: false };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    // If embedded JPEG carries EXIF orientation, let browser orient it once.
    // Otherwise decode unrotated ('none') and rotate explicitly via canvas.
    bitmap = await createImageBitmap(blob, {
      imageOrientation: embeddedHasNon1 ? 'from-image' : 'none',
    });

    const dims = computeBakedDimensions(bitmap.width, bitmap.height, manualRotateDeg, maxLongEdge);
    // In full-res mode, if bitmap is already upright and no rotation needed, return original blob untouched
    if (maxLongEdge === 0 && manualRotateDeg === 0 && !embeddedHasNon1) {
      return { blob, width: bitmap.width, height: bitmap.height, didBake: false };
    }

    const drawToCtx = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
      ctx.save();
      ctx.translate(dims.width / 2, dims.height / 2);
      if (manualRotateDeg !== 0) {
        ctx.rotate((manualRotateDeg * Math.PI) / 180);
      }
      ctx.drawImage(bitmap!, -dims.drawWidth / 2, -dims.drawHeight / 2, dims.drawWidth, dims.drawHeight);
      ctx.restore();
    };

    let outBlob: Blob;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(dims.width, dims.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob, width: dims.width, height: dims.height, didBake: false };
      drawToCtx(ctx);
      outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } else if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob, width: dims.width, height: dims.height, didBake: false };
      drawToCtx(ctx);
      outBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Canvas JPEG encode failed'))),
          'image/jpeg',
          quality
        );
      });
    } else {
      return { blob, width: dims.width, height: dims.height, didBake: false };
    }

    return {
      blob: outBlob,
      width: dims.width,
      height: dims.height,
      didBake: true,
    };
  } catch {
    return { blob, width: 0, height: 0, didBake: false };
  } finally {
    try {
      bitmap?.close();
    } catch {
      // Ignore already-closed bitmap
    }
  }
}
