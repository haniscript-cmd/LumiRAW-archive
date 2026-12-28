import { PhotoAsset, XmpAdjustments, XmpCropRect } from '../types/studio';

export interface ParsedXmpSidecar {
  crop: XmpCropRect;
  adjustments: XmpAdjustments;
  cssFilter: string;
  hasAnyEdit: boolean;
}

const DEFAULT_CROP: XmpCropRect = {
  top: 0,
  left: 0,
  bottom: 1,
  right: 1,
  angleDeg: 0,
  hasCrop: false,
  hasCustomCrop: false,
};

const DEFAULT_ADJUSTMENTS: XmpAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  clarity: 0,
  vibrance: 0,
  saturation: 0,
  grayscale: false,
  hasSettings: false,
};

function readXmlAttrOrTag(xml: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Attribute form: crs:Exposure2012="+0.55"
  const attrRe = new RegExp(`(?:crs:)?${escaped}\\s*=\\s*"([^"]*)"`, 'i');
  const attrMatch = xml.match(attrRe);
  if (attrMatch && attrMatch[1] !== undefined) {
    return attrMatch[1].trim();
  }
  // Single-quoted attribute fallback
  const attrSingleRe = new RegExp(`(?:crs:)?${escaped}\\s*=\\s*'([^']*)'`, 'i');
  const attrSingleMatch = xml.match(attrSingleRe);
  if (attrSingleMatch && attrSingleMatch[1] !== undefined) {
    return attrSingleMatch[1].trim();
  }
  // Tag form: <crs:Exposure2012>+0.55</crs:Exposure2012>
  const tagRe = new RegExp(`<(?:crs:)?${escaped}[^>]*>([^<]+)</(?:crs:)?${escaped}>`, 'i');
  const tagMatch = xml.match(tagRe);
  if (tagMatch && tagMatch[1] !== undefined) {
    return tagMatch[1].trim();
  }
  return null;
}

function parseXmlNumber(xml: string, keys: string[], fallback = 0): number {
  for (const key of keys) {
    const raw = readXmlAttrOrTag(xml, key);
    if (raw === null || raw === '') continue;
    const val = Number(raw);
    if (Number.isFinite(val)) return val;
  }
  return fallback;
}

function parseXmlBool(xml: string, keys: string[]): boolean {
  for (const key of keys) {
    const raw = readXmlAttrOrTag(xml, key);
    if (raw === null) continue;
    if (raw.toLowerCase() === 'true' || raw === '1') return true;
    if (raw.toLowerCase() === 'false' || raw === '0') return false;
  }
  return false;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function isXmpFilename(filename: string): boolean {
  return filename.trim().toLowerCase().endsWith('.xmp');
}

export function getXmpBasename(filename: string): string {
  const clean = filename.trim();
  const withoutXmp = clean.replace(/\.xmp$/i, '');
  // Handle double extensions like DSC_1234.NEF.xmp as well as DSC_1234.xmp
  return withoutXmp.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase();
}

const RENDERED_EDIT_SUFFIX_RE =
  /(?:[-_](?:edit(?:ed)?|enhanced|final|retouch(?:ed)?|cr|acr|lr|ps|hdr|pano|denoise(?:d)?))(?:\s*\(\d+\)|\s+\d+|-\d+)?$/i;

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|tiff?)$/i;

/**
 * If a filename looks like a rendered edit companion (e.g. `DSC_1234-Edit.jpg`,
 * `IMG_0099_edit.png`, `DSC_0400-Enhanced.jpg`), returns the lowercase base stem
 * (`dsc_1234`, `img_0099`, `dsc_0400`). Otherwise returns null.
 */
export function detectRenderedEditStem(filename: string): string | null {
  const clean = filename.trim();
  if (!IMAGE_EXT_RE.test(clean)) return null;
  const stem = clean.replace(IMAGE_EXT_RE, '');
  if (!RENDERED_EDIT_SUFFIX_RE.test(stem)) return null;
  const base = stem.replace(RENDERED_EDIT_SUFFIX_RE, '').trim();
  if (!base) return null;
  return base.toLowerCase();
}

/**
 * Parses an Adobe Camera Raw / Lightroom `.xmp` sidecar text payload into structured
 * crop/rotation geometry, tonal adjustments, and a best-effort real-time CSS filter.
 */
export function parseXmpSidecarText(xml: string): ParsedXmpSidecar {
  if (!xml || typeof xml !== 'string') {
    return {
      crop: { ...DEFAULT_CROP },
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      cssFilter: 'none',
      hasAnyEdit: false,
    };
  }

  const rawTop = parseXmlNumber(xml, ['CropTop'], 0);
  const rawLeft = parseXmlNumber(xml, ['CropLeft'], 0);
  const rawBottom = parseXmlNumber(xml, ['CropBottom'], 1);
  const rawRight = parseXmlNumber(xml, ['CropRight'], 1);
  const rawAngle = parseXmlNumber(xml, ['CropAngle'], 0);
  const hasCropFlag = parseXmlBool(xml, ['HasCrop']);

  const top = clamp(rawTop, 0, 0.98);
  const left = clamp(rawLeft, 0, 0.98);
  const bottom = clamp(Math.max(top + 0.02, rawBottom), 0.02, 1);
  const right = clamp(Math.max(left + 0.02, rawRight), 0.02, 1);
  const angleDeg = clamp(rawAngle, -45, 45);

  const hasCustomCrop =
    Math.abs(top) > 0.002 ||
    Math.abs(left) > 0.002 ||
    Math.abs(1 - bottom) > 0.002 ||
    Math.abs(1 - right) > 0.002 ||
    Math.abs(angleDeg) > 0.05;

  const crop: XmpCropRect = {
    top,
    left,
    bottom,
    right,
    angleDeg,
    hasCrop: hasCropFlag || hasCustomCrop,
    hasCustomCrop,
  };

  const exposure = clamp(parseXmlNumber(xml, ['Exposure2012', 'Exposure'], 0), -5, 5);
  const contrast = clamp(parseXmlNumber(xml, ['Contrast2012', 'Contrast'], 0), -100, 100);
  const highlights = clamp(parseXmlNumber(xml, ['Highlights2012', 'Highlights'], 0), -100, 100);
  const shadows = clamp(parseXmlNumber(xml, ['Shadows2012', 'Shadows'], 0), -100, 100);
  const whites = clamp(parseXmlNumber(xml, ['Whites2012', 'Whites'], 0), -100, 100);
  const blacks = clamp(parseXmlNumber(xml, ['Blacks2012', 'Blacks'], 0), -100, 100);
  const clarity = clamp(parseXmlNumber(xml, ['Clarity2012', 'Clarity'], 0), -100, 100);
  const vibrance = clamp(parseXmlNumber(xml, ['Vibrance'], 0), -100, 100);
  const saturation = clamp(parseXmlNumber(xml, ['Saturation'], 0), -100, 100);
  const temperatureRaw = readXmlAttrOrTag(xml, 'Temperature');
  const tintRaw = readXmlAttrOrTag(xml, 'Tint');
  const grayscale = parseXmlBool(xml, ['ConvertToGrayscale']);
  const hasSettingsFlag = parseXmlBool(xml, ['HasSettings']);

  const temperature =
    temperatureRaw !== null && Number.isFinite(Number(temperatureRaw))
      ? Number(temperatureRaw)
      : undefined;
  const tint =
    tintRaw !== null && Number.isFinite(Number(tintRaw)) ? Number(tintRaw) : undefined;

  const hasToneChange =
    Math.abs(exposure) > 0.01 ||
    Math.abs(contrast) > 0.5 ||
    Math.abs(highlights) > 0.5 ||
    Math.abs(shadows) > 0.5 ||
    Math.abs(whites) > 0.5 ||
    Math.abs(blacks) > 0.5 ||
    Math.abs(clarity) > 0.5 ||
    Math.abs(vibrance) > 0.5 ||
    Math.abs(saturation) > 0.5 ||
    grayscale;

  const adjustments: XmpAdjustments = {
    exposure,
    contrast,
    highlights,
    shadows,
    whites,
    blacks,
    clarity,
    vibrance,
    saturation,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(tint !== undefined ? { tint } : {}),
    grayscale,
    hasSettings: hasSettingsFlag || hasToneChange,
  };

  const cssFilter = computeXmpCssFilter(adjustments);
  const hasAnyEdit = Boolean(hasToneChange || hasCustomCrop || hasCropFlag || hasSettingsFlag);

  return { crop, adjustments, cssFilter, hasAnyEdit };
}

/**
 * Generates a lightweight, hardware-accelerated CSS filter string approximating
 * Adobe Camera Raw / Lightroom tonal & color edits for instant sidecar preview.
 */
export function computeXmpCssFilter(adjustments?: XmpAdjustments | null): string {
  if (!adjustments) return 'none';
  const parts: string[] = [];

  // Brightness combines exposure stops with gentle highlight/shadow/white lift
  const brightness =
    Math.pow(2, adjustments.exposure * 0.42) *
    (1 + adjustments.shadows * 0.0018 + adjustments.whites * 0.0014 + adjustments.highlights * 0.0008);
  if (Math.abs(brightness - 1) > 0.01) {
    parts.push(`brightness(${clamp(brightness, 0.25, 2.5).toFixed(3)})`);
  }

  // Contrast blends Contrast, Clarity, and Blacks depth
  const contrast =
    1 +
    adjustments.contrast * 0.0065 +
    adjustments.clarity * 0.0022 -
    adjustments.blacks * 0.0018;
  if (Math.abs(contrast - 1) > 0.01) {
    parts.push(`contrast(${clamp(contrast, 0.4, 2.2).toFixed(3)})`);
  }

  if (adjustments.grayscale) {
    parts.push('grayscale(1)');
  } else {
    const sat = 1 + adjustments.saturation * 0.009 + adjustments.vibrance * 0.0055;
    if (Math.abs(sat - 1) > 0.01) {
      parts.push(`saturate(${clamp(sat, 0, 2.4).toFixed(3)})`);
    }
  }

  // Subtle warmth approximation when Temperature deviates from ~5500K daylight
  if (typeof adjustments.temperature === 'number' && adjustments.temperature > 0) {
    const delta = adjustments.temperature - 5500;
    if (Math.abs(delta) > 400) {
      if (delta > 0) {
        const sepiaAmt = clamp(delta / 9500, 0, 0.28);
        parts.push(`sepia(${sepiaAmt.toFixed(3)})`);
      } else {
        const hueShift = clamp((delta / 3500) * 8, -14, -1);
        parts.push(`hue-rotate(${hueShift.toFixed(1)}deg)`);
      }
    }
  }

  return parts.length > 0 ? parts.join(' ') : 'none';
}

export interface CompareCropAlignment {
  /** CSS transform applied to the uncropped layer so its content aligns with the cropped frame */
  transform: string;
  /** CSS transform-origin matching the center of the crop window */
  transformOrigin: string;
  /** Clip-path inset when previewing the cropped region inside a full uncropped viewport */
  clipPath: string;
  /** Scale factor required to fill the cropped viewport with zero empty corners */
  scale: number;
}

/**
 * Computes CSS alignment transform so the Before (original) and After (XMP-cropped/straightened)
 * frames stay pixel-aligned inside the synchronized Loupe Compare container across zoom and
 * Fit/Fill modes.
 */
export function computeCompareCropAlignmentTransform(
  crop?: XmpCropRect | null
): CompareCropAlignment {
  if (!crop || !crop.hasCustomCrop) {
    return {
      transform: 'none',
      transformOrigin: 'center center',
      clipPath: 'inset(0% 0% 0% 0%)',
      scale: 1,
    };
  }

  const cropW = Math.max(0.05, Math.min(1, crop.right - crop.left));
  const cropH = Math.max(0.05, Math.min(1, crop.bottom - crop.top));
  const centerX = (crop.left + crop.right) / 2;
  const centerY = (crop.top + crop.bottom) / 2;

  const scale = clamp(Math.max(1 / cropW, 1 / cropH), 1, 6);
  const translateX = (0.5 - centerX) * 100;
  const translateY = (0.5 - centerY) * 100;
  const angle = Number.isFinite(crop.angleDeg) ? crop.angleDeg : 0;

  const topPct = (crop.top * 100).toFixed(3);
  const rightPct = ((1 - crop.right) * 100).toFixed(3);
  const bottomPct = ((1 - crop.bottom) * 100).toFixed(3);
  const leftPct = (crop.left * 100).toFixed(3);

  const rotatePart = Math.abs(angle) > 0.05 ? ` rotate(${angle.toFixed(2)}deg)` : '';

  return {
    transform: `translate(${translateX.toFixed(3)}%, ${translateY.toFixed(3)}%) scale(${scale.toFixed(4)})${rotatePart}`,
    transformOrigin: `${(centerX * 100).toFixed(2)}% ${(centerY * 100).toFixed(2)}%`,
    clipPath: `inset(${topPct}% ${rightPct}% ${bottomPct}% ${leftPct}%)`,
    scale,
  };
}

/**
 * Returns true if the photo has either a paired rendered edit image or an `.xmp` sidecar
 * with detected ACR/Lightroom edits or custom crop/rotation.
 */
export function isPhotoEdited(photo?: PhotoAsset | null): boolean {
  if (!photo) return false;
  return Boolean(
    photo.isEdited ||
      photo.hasRenderedEdit ||
      photo.editedPreviewUrl ||
      photo.hasXmpSidecar
  );
}

/**
 * Returns a concise human-readable summary badge for a photo's detected edits.
 */
export function formatEditSummaryLabel(photo?: PhotoAsset | null): string {
  if (!photo) return '';
  if (photo.hasRenderedEdit && photo.hasXmpSidecar) return 'Rendered + XMP';
  if (photo.hasRenderedEdit) return 'Rendered Edit';
  if (photo.xmpCrop?.hasCustomCrop && photo.xmpAdjustments?.hasSettings) return 'XMP + Crop';
  if (photo.xmpCrop?.hasCustomCrop) return 'XMP Crop';
  if (photo.hasXmpSidecar) return 'XMP Sidecar';
  return '';
}

export interface CompanionFileEntry {
  name: string;
  size: number;
  lastModified: number;
  file: File;
}

/**
 * Partitions an incoming batch of files into normal photo entries, `.xmp` sidecar files,
 * and paired rendered edit variants (e.g. `DSC_1234-Edit.jpg`).
 */
export function partitionMediaAndSidecars<T extends { name: string }>(
  entries: T[]
): {
  mediaEntries: T[];
  xmpByStem: Map<string, T>;
  renderedEditByStem: Map<string, T>;
} {
  const mediaEntries: T[] = [];
  const xmpByStem = new Map<string, T>();
  const renderedEditByStem = new Map<string, T>();

  // First pass: collect base photo stems so we don't misclassify standalone photos
  const baseStems = new Set<string>();
  for (const entry of entries) {
    if (isXmpFilename(entry.name)) continue;
    const dot = entry.name.lastIndexOf('.');
    if (dot > 0) {
      baseStems.add(entry.name.slice(0, dot).toLowerCase());
    }
  }

  for (const entry of entries) {
    if (isXmpFilename(entry.name)) {
      const stem = getXmpBasename(entry.name);
      if (stem) xmpByStem.set(stem, entry);
      continue;
    }

    const editStem = detectRenderedEditStem(entry.name);
    if (editStem && baseStems.has(editStem)) {
      renderedEditByStem.set(editStem, entry);
      continue;
    }

    mediaEntries.push(entry);
  }

  return { mediaEntries, xmpByStem, renderedEditByStem };
}
