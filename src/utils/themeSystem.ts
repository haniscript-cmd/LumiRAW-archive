import {
  CustomThemeDefinition,
  StudioThemePreset,
  ThemeMode,
} from '../types/studio';

export interface HSL {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface RGB {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface GeneratedThemePalette {
  mode: ThemeMode;
  primaryHex: string;
  secondaryHex: string;
  cssVars: Record<string, string>;
}

const CUSTOM_THEMES_KEY = 'luminance_raw_custom_themes_v1';

export const PRESET_THEMES: StudioThemePreset[] = [
  // Light Themes
  {
    id: 'light-ice-blue',
    name: 'White & Ice Blue',
    mode: 'light',
    primaryHex: '#F4F8FC',
    secondaryHex: '#0284C7',
    description: 'Crisp cool white canvas with ice-blue highlights',
  },
  {
    id: 'light-orange',
    name: 'White & Orange',
    mode: 'light',
    primaryHex: '#F7F5F2',
    secondaryHex: '#EA580C',
    description: 'Clean warm daylight studio with refined orange accent',
  },
  {
    id: 'light-gray',
    name: 'White & Charcoal',
    mode: 'light',
    primaryHex: '#F5F6F8',
    secondaryHex: '#334155',
    description: 'Neutral monochrome daylight UI for color-critical culling',
  },
  {
    id: 'light-green',
    name: 'White & Green',
    mode: 'light',
    primaryHex: '#F3F8F5',
    secondaryHex: '#10B981',
    description: 'Fresh botanical daylight surface with emerald accents',
  },

  // Dark Themes
  {
    id: 'dark-lime',
    name: 'Charcoal & Lime',
    mode: 'dark',
    primaryHex: '#0F1012',
    secondaryHex: '#94BA46',
    description: 'Matte obsidian studio with refined muted lime accents',
  },
  {
    id: 'neutral-dark',
    name: 'Neutral Dark',
    mode: 'dark',
    primaryHex: '#0F1012',
    secondaryHex: '#E2E8F0',
    description: 'Ultra-clean matte obsidian studio with crisp silver-white accents',
  },
  {
    id: 'dark-orange',
    name: 'Black & Orange',
    mode: 'dark',
    primaryHex: '#0F1012',
    secondaryHex: '#D98E2B',
    description: 'Classic darkroom canvas with restrained warm amber highlights',
  },
  {
    id: 'dark-blue',
    name: 'Black & Blue',
    mode: 'dark',
    primaryHex: '#0D1014',
    secondaryHex: '#4B83D9',
    description: 'Deep obsidian studio paired with calm sapphire blue',
  },
  {
    id: 'dark-gray',
    name: 'Black & Gray',
    mode: 'dark',
    primaryHex: '#0F1012',
    secondaryHex: '#94A3B8',
    description: 'Zero-distraction neutral darkroom for accurate grading',
  },
  {
    id: 'navy-cyan',
    name: 'Navy & Cyan',
    mode: 'dark',
    primaryHex: '#0B1324',
    secondaryHex: '#22A8BF',
    description: 'Deep midnight navy with balanced cyan-teal controls',
  },
  {
    id: 'navy-green',
    name: 'Navy & Green',
    mode: 'dark',
    primaryHex: '#0B1520',
    secondaryHex: '#22A578',
    description: 'Rich slate navy with crisp emerald green accents',
  },
];

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return (
      '#' +
      clean
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return '#' + clean.toUpperCase();
  }
  return '#090A0C';
}

export function hexToRgb(hex: string): RGB {
  const norm = normalizeHex(hex).slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (delta !== 0) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
        break;
      case gn:
        h = ((bn - rn) / delta + 2) / 6;
        break;
      default:
        h = ((rn - gn) / delta + 4) / 6;
        break;
    }
  }

  return {
    h: Math.round(h * 360) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function hslToHex(hsl: HSL): string {
  return rgbToHex(hslToRgb(hsl));
}

export function hexToHsl(hex: string): HSL {
  return rgbToHsl(hexToRgb(hex));
}

/**
 * Computes WCAG 2.1 relative luminance (0.0 black .. 1.0 white).
 */
export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Smartly determines whether a primary background color yields a dark or light theme.
 */
export function detectThemeModeFromPrimary(primaryHex: string): ThemeMode {
  return getRelativeLuminance(primaryHex) >= 0.34 ? 'light' : 'dark';
}

/**
 * Picks high-contrast foreground text (#0A0D12 or #F8FAFC) for any accent fill.
 */
export function getReadableContrastText(bgHex: string): string {
  const lum = getRelativeLuminance(bgHex);
  return lum > 0.36 ? '#0A0D12' : '#FFFFFF';
}

function shiftHue(h: number, deg: number): number {
  return ((h + deg) % 360 + 360) % 360;
}

/**
 * Generates a full cohesive studio CSS-variable palette from a Primary background
 * color and a Secondary accent color, automatically detecting Dark vs Light mode
 * and deriving multi-hue/shade ramps from the secondary color.
 */
export function generateCustomThemePalette(
  primaryHexRaw: string,
  secondaryHexRaw: string
): GeneratedThemePalette {
  const primaryHex = normalizeHex(primaryHexRaw);
  const secondaryHex = normalizeHex(secondaryHexRaw);
  const mode = detectThemeModeFromPrimary(primaryHex);

  const pHsl = hexToHsl(primaryHex);
  const sHsl = hexToHsl(secondaryHex);

  // Subtle saturation clamp so surfaces stay calm and professional for photo culling
  const baseSat = mode === 'dark' ? clamp(pHsl.s, 0, 52) : clamp(pHsl.s, 0, 38);
  const accentSat = clamp(sHsl.s, 0, 88);
  const isSilverAccent = mode === 'dark' && sHsl.s <= 38 && sHsl.l >= 80;

  // Build accent shade ramp from Secondary color
  const accentMain = isSilverAccent
    ? secondaryHex
    : hslToHex({
        h: sHsl.h,
        s: accentSat,
        l: mode === 'dark' ? clamp(sHsl.l, 42, 64) : clamp(sHsl.l, 24, 50),
      });
  const accentHover = isSilverAccent
    ? '#F8FAFC'
    : hslToHex({
        h: sHsl.h,
        s: accentSat,
        l: mode === 'dark' ? clamp(sHsl.l + 7, 48, 72) : clamp(sHsl.l - 7, 18, 44),
      });
  const accentSoftText = isSilverAccent
    ? '#E2E8F0'
    : hslToHex({
        h: sHsl.h,
        s: clamp(accentSat * 0.85, 0, 72),
        l: mode === 'dark' ? clamp(sHsl.l + 15, 62, 80) : clamp(sHsl.l - 12, 16, 36),
      });
  const accentDeep = isSilverAccent
    ? '#94A3B8'
    : hslToHex({
        h: sHsl.h,
        s: accentSat,
        l: mode === 'dark' ? clamp(sHsl.l - 14, 24, 48) : clamp(sHsl.l - 14, 14, 34),
      });
  const accentContrast = getReadableContrastText(accentMain);

  // Derive harmonious secondary hues for distinct studio functions (RAW, Organizer, Badges)
  const altHueA = isSilverAccent
    ? '#94A3B8'
    : hslToHex({
        h: shiftHue(sHsl.h, -34),
        s: clamp(accentSat * 0.68, 16, 68),
        l: mode === 'dark' ? 60 : 40,
      });
  const altHueB = isSilverAccent
    ? '#CBD5E1'
    : hslToHex({
        h: shiftHue(sHsl.h, 36),
        s: clamp(accentSat * 0.65, 16, 65),
        l: mode === 'dark' ? 58 : 38,
      });

  if (mode === 'dark') {
    const isMatteObsidian = pHsl.s <= 20 && pHsl.l <= 8;
    const baseL = clamp(pHsl.l, 3, 16);
    const bgApp = isMatteObsidian ? '#0F1012' : hslToHex({ h: pHsl.h, s: baseSat, l: baseL });
    const bgDeep = isMatteObsidian ? '#0B0C0E' : hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL - 2, 2, 13) });
    const bgBar = isMatteObsidian ? '#141518' : hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL + 2, 5, 18) });
    const bgPanel = isMatteObsidian ? '#141518' : hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL + 2.5, 6, 19) });
    const bgElevated = isMatteObsidian ? '#1B1D21' : hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL + 5, 8, 22) });
    const bgHover = isMatteObsidian ? '#22252A' : hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL + 8, 11, 26) });
    const bgBorder = isMatteObsidian
      ? 'rgba(255, 255, 255, 0.07)'
      : hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.75, 0, 34), l: clamp(baseL + 11, 13, 28) });
    const bgBorderStrong = isMatteObsidian
      ? 'rgba(255, 255, 255, 0.14)'
      : hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.75, 0, 34), l: clamp(baseL + 18, 20, 35) });
    const thumbHex = isMatteObsidian
      ? '#2C3037'
      : hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.6, 0, 28), l: clamp(baseL + 17, 19, 34) });

    return {
      mode,
      primaryHex,
      secondaryHex,
      cssVars: {
        '--st-bg-app': bgApp,
        '--st-bg-deep': bgDeep,
        '--st-bg-bar': bgBar,
        '--st-bg-panel': bgPanel,
        '--st-bg-elevated': bgElevated,
        '--st-bg-card': bgBar,
        '--st-bg-hover': bgHover,
        '--st-bg-input': bgDeep,
        '--st-border': bgBorder,
        '--st-border-strong': bgBorderStrong,
        '--st-border-hairline': 'rgba(255, 255, 255, 0.07)',
        '--st-text-primary': '#F1F5F9',
        '--st-text-secondary': '#CBD5E1',
        '--st-text-muted': '#8E96A4',
        '--st-text-dim': '#5E6573',
        '--st-accent': accentMain,
        '--st-accent-hover': accentHover,
        '--st-accent-soft': accentSoftText,
        '--st-accent-deep': accentDeep,
        '--st-accent-contrast': accentContrast,
        '--st-accent-alt': altHueA,
        '--st-accent-alt2': altHueB,
        '--st-scrollbar-track': bgDeep,
        '--st-scrollbar-thumb': thumbHex,
        '--st-scrollbar-thumb-hover': '#464C57',
      },
    };
  }

  // Light mode surface ladder (crisp studio daylight surfaces)
  const baseL = clamp(pHsl.l, 91, 99);
  const bgApp = hslToHex({ h: pHsl.h, s: baseSat, l: clamp(baseL - 1, 91, 97) });
  const bgDeep = hslToHex({ h: pHsl.h, s: clamp(baseSat + 2, 0, 35), l: clamp(baseL - 4, 88, 94) });
  const bgBar = hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.45, 0, 22), l: clamp(baseL + 2, 97, 100) });
  const bgPanel = hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.35, 0, 18), l: clamp(baseL + 3, 98, 100) });
  const bgElevated = hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.6, 0, 28), l: clamp(baseL - 2, 92, 97) });
  const bgHover = hslToHex({ h: pHsl.h, s: clamp(baseSat + 4, 0, 34), l: clamp(baseL - 6, 87, 93) });
  const bgBorder = hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.85, 0, 28), l: clamp(baseL - 10, 81, 88) });
  const bgBorderStrong = hslToHex({ h: pHsl.h, s: clamp(baseSat * 0.85, 0, 28), l: clamp(baseL - 18, 72, 81) });

  return {
    mode,
    primaryHex,
    secondaryHex,
    cssVars: {
      '--st-bg-app': bgApp,
      '--st-bg-deep': bgDeep,
      '--st-bg-bar': bgBar,
      '--st-bg-panel': bgPanel,
      '--st-bg-elevated': bgElevated,
      '--st-bg-card': bgBar,
      '--st-bg-hover': bgHover,
      '--st-bg-input': '#FFFFFF',
      '--st-border': bgBorder,
      '--st-border-strong': bgBorderStrong,
      '--st-border-hairline': 'rgba(15, 23, 42, 0.10)',
      '--st-text-primary': '#0F172A',
      '--st-text-secondary': '#334155',
      '--st-text-muted': '#475569',
      '--st-text-dim': '#64748B',
      '--st-accent': accentMain,
      '--st-accent-hover': accentHover,
      '--st-accent-soft': accentSoftText,
      '--st-accent-deep': accentDeep,
      '--st-accent-contrast': accentContrast,
      '--st-accent-alt': altHueA,
      '--st-accent-alt2': altHueB,
      '--st-scrollbar-track': bgDeep,
      '--st-scrollbar-thumb': bgBorderStrong,
      '--st-scrollbar-thumb-hover': accentMain,
    },
  };
}

export function resolveThemeColors(
  themeId: string,
  customThemes: CustomThemeDefinition[]
): { name: string; primaryHex: string; secondaryHex: string; mode: ThemeMode; isDefault: boolean } {
  const preset = PRESET_THEMES.find((t) => t.id === themeId);
  if (preset) {
    return {
      name: preset.name,
      primaryHex: preset.primaryHex,
      secondaryHex: preset.secondaryHex,
      mode: preset.mode,
      isDefault: false,
    };
  }
  const custom = customThemes.find((t) => t.id === themeId);
  if (custom) {
    return {
      name: custom.name,
      primaryHex: custom.primaryHex,
      secondaryHex: custom.secondaryHex,
      mode: detectThemeModeFromPrimary(custom.primaryHex),
      isDefault: false,
    };
  }
  const defaultPreset = PRESET_THEMES.find((t) => t.id === 'dark-lime') || PRESET_THEMES[0];
  return {
    name: defaultPreset.name,
    primaryHex: defaultPreset.primaryHex,
    secondaryHex: defaultPreset.secondaryHex,
    mode: defaultPreset.mode,
    isDefault: false,
  };
}

/**
 * Formats a theme's primary and secondary hex colors on two separate lines for clipboard copy.
 */
export function formatThemePairForClipboard(primaryHex: string, secondaryHex: string): string {
  return `${normalizeHex(primaryHex)}\n${normalizeHex(secondaryHex)}`;
}

export function applyThemeToDocument(
  themeId: string,
  customThemes: CustomThemeDefinition[]
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const resolved = resolveThemeColors(themeId, customThemes);

  root.setAttribute('data-theme-id', themeId);
  root.setAttribute('data-theme-mode', resolved.mode);
  if (resolved.mode === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
  }

  if (resolved.isDefault) {
    root.removeAttribute('data-theme-custom');
    const keys = [
      '--st-bg-app', '--st-bg-deep', '--st-bg-bar', '--st-bg-panel', '--st-bg-elevated',
      '--st-bg-card', '--st-bg-hover', '--st-bg-input', '--st-border', '--st-border-strong',
      '--st-text-primary', '--st-text-secondary', '--st-text-muted', '--st-text-dim',
      '--st-accent', '--st-accent-hover', '--st-accent-soft', '--st-accent-deep',
      '--st-accent-contrast', '--st-accent-alt', '--st-accent-alt2',
      '--st-scrollbar-track', '--st-scrollbar-thumb', '--st-scrollbar-thumb-hover',
    ];
    for (const k of keys) root.style.removeProperty(k);
    return;
  }

  root.setAttribute('data-theme-custom', 'true');
  const palette = generateCustomThemePalette(resolved.primaryHex, resolved.secondaryHex);
  for (const [k, v] of Object.entries(palette.cssVars)) {
    root.style.setProperty(k, v);
  }
}

export function loadCustomThemes(): CustomThemeDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x) =>
        x &&
        typeof x.id === 'string' &&
        typeof x.name === 'string' &&
        typeof x.primaryHex === 'string' &&
        typeof x.secondaryHex === 'string'
    );
  } catch {
    return [];
  }
}

export function saveCustomThemes(themes: CustomThemeDefinition[]): void {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(themes));
  } catch {
    // Ignore storage quota errors
  }
}
