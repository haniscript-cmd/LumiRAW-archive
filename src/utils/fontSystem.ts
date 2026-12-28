import { FontRoleId, StudioFontSettings } from '../types/studio';
import { getExeNativeBridgePort } from './folderOpener';

export interface FontRoleMeta {
  id: FontRoleId;
  label: string;
  description: string;
  cssVar: '--font-brand' | '--font-sans' | '--font-mono';
  defaultFamily: string;
  fallbackStack: string;
  sampleText: string;
  sampleStyle?: { fontStyle?: 'italic' | 'normal'; fontWeight?: number };
}

export const FONT_ROLE_METADATA: FontRoleMeta[] = [
  {
    id: 'brand',
    label: 'Brand Logo',
    description: 'Exclusively applied to the LumiRaw wordmark in the top-left header (italic, 600).',
    cssVar: '--font-brand',
    defaultFamily: 'Playfair Display',
    fallbackStack: 'Georgia, serif',
    sampleText: 'LumiRaw',
    sampleStyle: { fontStyle: 'italic', fontWeight: 600 },
  },
  {
    id: 'sans',
    label: 'UI Body, Headings & Labels',
    description: 'Workspace & modal titles, sidebar items, buttons, tabs, tooltips, and descriptions.',
    cssVar: '--font-sans',
    defaultFamily: 'Plus Jakarta Sans',
    fallbackStack: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    sampleText: 'Contact Sheet Studio · Catalog & People · Import RAW / .JPG',
    sampleStyle: { fontStyle: 'normal', fontWeight: 500 },
  },
  {
    id: 'mono',
    label: 'Numbers, Filenames & EXIF',
    description: 'Image filenames, counters, shortcuts, badges, and exposure metadata (tabular-nums).',
    cssVar: '--font-mono',
    defaultFamily: 'Segoe UI',
    fallbackStack: 'system-ui, -apple-system, sans-serif',
    sampleText: 'DSC_1814.NEF · 105mm · f/2.8 · 1/50s · ISO 1600 · 7 of 166',
    sampleStyle: { fontStyle: 'normal', fontWeight: 400 },
  },
];

export const DEFAULT_FONT_SETTINGS: StudioFontSettings = {
  brand: 'Playfair Display',
  sans: 'Plus Jakarta Sans',
  mono: 'Segoe UI',
};

export const CURATED_FALLBACK_FONTS: string[] = [
  'Playfair Display',
  'Plus Jakarta Sans',
  'Segoe UI',
  'Segoe UI Variable Text',
  'Segoe UI Variable Display',
  'Inter',
  'Roboto',
  'Outfit',
  'JetBrains Mono',
  'SF Pro Display',
  'SF Pro Text',
  'IBM Plex Sans',
  'IBM Plex Mono',
  'DM Sans',
  'Manrope',
  'Space Grotesk',
  'Cascadia Code',
  'Cascadia Mono',
  'Fira Code',
  'Consolas',
  'Source Code Pro',
  'Calibri',
  'Arial',
  'Tahoma',
  'Verdana',
  'Vazirmatn',
  'Georgia',
];

export type SystemFontSource = 'windows-native' | 'local-font-api' | 'curated-fallback';

export interface SystemFontDetectionResult {
  fonts: string[];
  source: SystemFontSource;
  note?: string;
}

export function sanitizeFontFamilyName(raw: string): string {
  return String(raw || '')
    .replace(/["'`;\\<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function normalizeSystemFontList(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const clean = sanitizeFontFamilyName(raw);
    if (!clean) continue;
    // Skip hidden/system internal fonts prefixed with '@' on Windows
    if (clean.startsWith('@')) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, clean);
    }
  }
  return Array.from(seen.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );
}

export function buildFontStack(familyName: string, role: FontRoleId): string {
  const meta = FONT_ROLE_METADATA.find((r) => r.id === role)!;
  const clean = sanitizeFontFamilyName(familyName) || meta.defaultFamily;
  return `'${clean}', ${meta.fallbackStack}`;
}

export function deriveFontFamilyFromFilename(filename: string): string {
  const base = String(filename || '')
    .replace(/\.(ttf|otf|woff2?|ttc)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const clean = sanitizeFontFamilyName(base);
  return clean || 'Custom Preview Font';
}

export function isSupportedFontFilename(filename: string): boolean {
  return /\.(ttf|otf|woff2?)$/i.test(String(filename || '').trim());
}

export function detectFontFormatFromFilename(filename: string): 'woff2' | 'woff' | 'opentype' | 'truetype' {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.woff2')) return 'woff2';
  if (lower.endsWith('.woff')) return 'woff';
  if (lower.endsWith('.otf')) return 'opentype';
  return 'truetype';
}

export function buildApprovedFontSpecJson(
  fonts: StudioFontSettings,
  uploadedFonts: Array<{ familyName: string; fileName: string; format: string }>
): string {
  const payload = {
    app: 'LumiRaw',
    exportedAt: new Date().toISOString(),
    roles: {
      brand: {
        cssVar: '--font-brand',
        family: sanitizeFontFamilyName(fonts.brand) || DEFAULT_FONT_SETTINGS.brand,
        style: 'italic',
        weight: 600,
        stack: buildFontStack(fonts.brand, 'brand'),
      },
      sans: {
        cssVar: '--font-sans',
        family: sanitizeFontFamilyName(fonts.sans) || DEFAULT_FONT_SETTINGS.sans,
        stack: buildFontStack(fonts.sans, 'sans'),
      },
      mono: {
        cssVar: '--font-mono',
        family: sanitizeFontFamilyName(fonts.mono) || DEFAULT_FONT_SETTINGS.mono,
        fontVariantNumeric: 'tabular-nums',
        stack: buildFontStack(fonts.mono, 'mono'),
      },
    },
    uploadedPreviewFonts: uploadedFonts.map((f) => ({
      familyName: f.familyName,
      fileName: f.fileName,
      format: f.format,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Applies the active Brand / Sans / Mono font family settings directly to `:root` CSS custom properties
 * so every Tailwind & studio component updates instantaneously without reload.
 */
export function applyFontSettingsToDocument(fonts?: Partial<StudioFontSettings> | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const merged: StudioFontSettings = {
    brand: sanitizeFontFamilyName(fonts?.brand || '') || DEFAULT_FONT_SETTINGS.brand,
    sans: sanitizeFontFamilyName(fonts?.sans || '') || DEFAULT_FONT_SETTINGS.sans,
    mono: sanitizeFontFamilyName(fonts?.mono || '') || DEFAULT_FONT_SETTINGS.mono,
  };
  for (const role of FONT_ROLE_METADATA) {
    root.style.setProperty(role.cssVar, buildFontStack(merged[role.id], role.id));
  }
}

/**
 * Detects installed fonts in priority order:
 * 1) Compiled Windows `.EXE` native bridge (`GET /system-fonts` using .NET `InstalledFontCollection`)
 * 2) Browser Local Font Access API (`window.queryLocalFonts()`) when supported
 * 3) Curated fallback list (so Web Preview always has clean options)
 */
export async function detectSystemFonts(timeoutMs = 2500): Promise<SystemFontDetectionResult> {
  // 1) Try Windows .EXE native bridge first
  const bridgePort = getExeNativeBridgePort();
  if (bridgePort && typeof fetch === 'function') {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller
      ? window.setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // ignore
          }
        }, timeoutMs)
      : null;
    try {
      const res = await fetch(`http://127.0.0.1:${bridgePort}/system-fonts`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.fonts) && data.fonts.length > 0) {
          return {
            fonts: normalizeSystemFontList([...CURATED_FALLBACK_FONTS.slice(0, 3), ...data.fonts]),
            source: 'windows-native',
          };
        }
      }
    } catch {
      // Fall through to browser API
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  // 2) Try Chromium Local Font Access API (requires user permission/activation in desktop browser)
  if (typeof window !== 'undefined' && typeof (window as any).queryLocalFonts === 'function') {
    try {
      const fontData: Array<{ family?: string }> = await (window as any).queryLocalFonts();
      const extracted = fontData.map((f) => f?.family || '').filter(Boolean);
      if (extracted.length > 0) {
        return {
          fonts: normalizeSystemFontList([...CURATED_FALLBACK_FONTS.slice(0, 3), ...extracted]),
          source: 'local-font-api',
        };
      }
    } catch {
      // User denied or sandboxed iframe blocked Local Font Access
    }
  }

  // 3) Curated fallback list
  return {
    fonts: normalizeSystemFontList(CURATED_FALLBACK_FONTS),
    source: 'curated-fallback',
    note: 'Browser preview uses curated fonts + uploaded font files (.ttf/.otf/.woff/.woff2). The compiled Windows .EXE automatically detects all installed system fonts.',
  };
}
