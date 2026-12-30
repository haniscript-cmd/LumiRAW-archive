import { StudioSettings } from '../types/studio';
import { DEFAULT_FONT_SETTINGS, sanitizeFontFamilyName } from './fontSystem';
import { DEFAULT_EXTERNAL_EDITORS, normalizeExternalEditors } from './externalEditors';

const STUDIO_SETTINGS_KEY = 'luminance_raw_studio_settings_v1';

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  themeId: 'dark-lime',
  defaultAutoAdvance: true,
  confirmBeforeBulkDelete: true,
  autoSaveProject: true,
  autoCheckUpdatesOnLaunch: true,
  silentInstallUpdatesOnRestart: true,
  enableUiAnimations: true,
  showLiveExifInStatusBar: true,
  defaultIncludeSubfolders: true,
  rawPreviewConcurrency: 'auto',
  defaultGridDisplayMode: 'grid',
  defaultGridSortBy: 'filename',
  defaultGridSortDir: 'asc',
  defaultGridCols: 3,
  rememberExportDirectories: true,
  quickExportRawPairMode: 'both',
  copyIncludesFilenamesText: false,
  showHoverMetadataInJustified: true,
  promptSubfolderDiscovery: true,
  promptNewProjectModal: false,
  defaultProjectsDir: '',
  fonts: { ...DEFAULT_FONT_SETTINGS },
  externalEditors: {
    photoshop: { ...DEFAULT_EXTERNAL_EDITORS.photoshop },
    lightroom: { ...DEFAULT_EXTERNAL_EDITORS.lightroom },
  },
  customEditors: [],
};

export function loadStudioSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(STUDIO_SETTINGS_KEY);
    if (!raw) {
      return {
        ...DEFAULT_STUDIO_SETTINGS,
        fonts: { ...DEFAULT_FONT_SETTINGS },
        externalEditors: normalizeExternalEditors(undefined),
      };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {
        ...DEFAULT_STUDIO_SETTINGS,
        fonts: { ...DEFAULT_FONT_SETTINGS },
        externalEditors: normalizeExternalEditors(undefined),
      };
    }
    const parsedFonts =
      parsed.fonts && typeof parsed.fonts === 'object' ? parsed.fonts : {};
    const merged: StudioSettings = {
      ...DEFAULT_STUDIO_SETTINGS,
      ...parsed,
      fonts: parsed.lumiTypographyFinalV1
        ? {
            brand:
              sanitizeFontFamilyName(parsedFonts.brand || '') || DEFAULT_FONT_SETTINGS.brand,
            sans:
              sanitizeFontFamilyName(parsedFonts.sans || '') || DEFAULT_FONT_SETTINGS.sans,
            mono:
              sanitizeFontFamilyName(parsedFonts.mono || '') || DEFAULT_FONT_SETTINGS.mono,
          }
        : { ...DEFAULT_FONT_SETTINGS },
      externalEditors: normalizeExternalEditors(parsed.externalEditors),
    };
    if (!parsed.copyTextPrefMigratedV2) {
      merged.copyIncludesFilenamesText = false;
    }
    if (!parsed.lumiDefaultThemeMigratedV1 && merged.themeId === 'dark-orange') {
      merged.themeId = 'dark-lime';
    }
    return merged;
  } catch {
    return {
      ...DEFAULT_STUDIO_SETTINGS,
      fonts: { ...DEFAULT_FONT_SETTINGS },
      externalEditors: normalizeExternalEditors(undefined),
    };
  }
}

export function saveStudioSettings(settings: StudioSettings): void {
  try {
    localStorage.setItem(
      STUDIO_SETTINGS_KEY,
      JSON.stringify({
        ...settings,
        lumiDefaultThemeMigratedV1: true,
        lumiTypographyFinalV1: true,
      })
    );
  } catch {
    // Ignore quota errors
  }
}
