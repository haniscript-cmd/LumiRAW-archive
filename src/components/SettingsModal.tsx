import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Grid,
  Moon,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {
  CustomThemeDefinition,
  ExternalEditorConfig,
  ExternalEditorId,
  FontRoleId,
  GridDisplayMode,
  GridSortBy,
  GridSortDir,
  StudioFontSettings,
  StudioSettings,
} from '../types/studio';
import {
  PRESET_THEMES,
  detectThemeModeFromPrimary,
  formatThemePairForClipboard,
  generateCustomThemePalette,
  hexToHsl,
  hslToHex,
  normalizeHex,
} from '../utils/themeSystem';
import { DEFAULT_STUDIO_SETTINGS } from '../utils/settingsStore';
import {
  CURATED_FALLBACK_FONTS,
  DEFAULT_FONT_SETTINGS,
  FONT_ROLE_METADATA,
  SystemFontSource,
  buildApprovedFontSpecJson,
  buildFontStack,
  detectSystemFonts,
  normalizeSystemFontList,
} from '../utils/fontSystem';
import {
  UploadedFontSummary,
  deleteUploadedFont,
  listUploadedFonts,
  saveAndLoadUploadedFontFile,
} from '../utils/fontStorage';

import {
  browseExternalEditor,
  normalizeExternalEditors,
  scanExternalEditors,
} from '../utils/externalEditors';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: StudioSettings;
  customThemes: CustomThemeDefinition[];
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onResetSettings: () => void;
  onSaveCustomTheme: (theme: CustomThemeDefinition) => void;
  onDeleteCustomTheme: (themeId: string) => void;
  onExportSessionJson?: () => void;
  onImportSessionJson?: (file: File) => void;
}

type SettingsTabId = 'themes' | 'typography' | 'editors' | 'workflow' | 'grid' | 'export';

interface ColorWheelPickerProps {
  label: string;
  sublabel: string;
  hex: string;
  onChange: (hex: string) => void;
  testIdPrefix: string;
}

/**
 * Interactive HSL Color Wheel rendered on HTML5 Canvas + H/S/L sliders & hex input.
 */
const ColorWheelPicker: React.FC<ColorWheelPickerProps> = ({
  label,
  sublabel,
  hex,
  onChange,
  testIdPrefix,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const hsl = useMemo(() => hexToHsl(hex), [hex]);
  const [hexDraft, setHexDraft] = useState(hex);

  useEffect(() => {
    setHexDraft(hex.toUpperCase());
  }, [hex]);

  const WHEEL_SIZE = 148;
  const RADIUS = WHEEL_SIZE / 2;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(WHEEL_SIZE, WHEEL_SIZE);
    const data = img.data;
    for (let y = 0; y < WHEEL_SIZE; y++) {
      for (let x = 0; x < WHEEL_SIZE; x++) {
        const dx = x - RADIUS;
        const dy = y - RADIUS;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * WHEEL_SIZE + x) * 4;
        if (dist > RADIUS) {
          data[idx + 3] = 0;
          continue;
        }
        const angleDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const sat = Math.min(100, (dist / RADIUS) * 100);
        // Convert HSL(angleDeg, sat, current L) directly to RGB
        const c = (1 - Math.abs((2 * hsl.l) / 100 - 1)) * (sat / 100);
        const hp = angleDeg / 60;
        const xVal = c * (1 - Math.abs((hp % 2) - 1));
        const m = hsl.l / 100 - c / 2;
        let r = 0, g = 0, b = 0;
        if (hp < 1) { r = c; g = xVal; }
        else if (hp < 2) { r = xVal; g = c; }
        else if (hp < 3) { g = c; b = xVal; }
        else if (hp < 4) { g = xVal; b = c; }
        else if (hp < 5) { r = xVal; b = c; }
        else { r = c; b = xVal; }
        data[idx] = Math.round((r + m) * 255);
        data[idx + 1] = Math.round((g + m) * 255);
        data[idx + 2] = Math.round((b + m) * 255);
        data[idx + 3] = dist > RADIUS - 1.2 ? Math.round((RADIUS - dist) * 210) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [hsl.l]);

  const pickFromPoint = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * WHEEL_SIZE;
      const y = ((clientY - rect.top) / rect.height) * WHEEL_SIZE;
      const dx = x - RADIUS;
      const dy = y - RADIUS;
      const dist = Math.min(RADIUS, Math.sqrt(dx * dx + dy * dy));
      const h = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360);
      const s = Math.round((dist / RADIUS) * 100);
      onChange(hslToHex({ h, s, l: hsl.l }));
    },
    [hsl.l, onChange]
  );

  const markerAngle = (hsl.h * Math.PI) / 180;
  const markerDist = (hsl.s / 100) * (RADIUS - 3);
  const markerX = RADIUS + Math.cos(markerAngle) * markerDist;
  const markerY = RADIUS + Math.sin(markerAngle) * markerDist;

  return (
    <div className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-3 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-neutral-100">{label}</div>
          <div className="text-[11px] text-neutral-500">{sublabel}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="w-5 h-5 rounded-md border border-neutral-700 shrink-0"
            style={{ backgroundColor: hex }}
          />
          <input
            type="text"
            data-testid={`${testIdPrefix}-hex`}
            value={hexDraft}
            onChange={(e) => {
              setHexDraft(e.target.value);
              const val = e.target.value.trim();
              if (/^#?[0-9a-fA-F]{6}$/.test(val)) {
                onChange(normalizeHex(val));
              }
            }}
            onBlur={() => setHexDraft(hex.toUpperCase())}
            className="w-[74px] h-7 px-2 rounded-md bg-[#1B1D21] border border-neutral-700/80 tabular-nums text-[11px] text-neutral-100 focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative shrink-0" style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}>
          <canvas
            ref={canvasRef}
            width={WHEEL_SIZE}
            height={WHEEL_SIZE}
            data-testid={`${testIdPrefix}-wheel`}
            onMouseDown={(e) => {
              draggingRef.current = true;
              pickFromPoint(e.clientX, e.clientY);
            }}
            onMouseMove={(e) => {
              if (!draggingRef.current) return;
              pickFromPoint(e.clientX, e.clientY);
            }}
            onMouseUp={() => {
              draggingRef.current = false;
            }}
            onMouseLeave={() => {
              draggingRef.current = false;
            }}
            className="rounded-full cursor-crosshair border border-neutral-700/80 block"
          />
          <div
            className="w-3.5 h-3.5 rounded-full border-2 border-white shadow pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{
              left: `${markerX}px`,
              top: `${markerY}px`,
              backgroundColor: hex,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.8)',
            }}
          />
        </div>

        <div className="flex-1 min-w-0 space-y-2.5 text-[11px] tabular-nums">
          <label className="block space-y-1">
            <div className="flex justify-between text-neutral-400">
              <span>H (Hue)</span>
              <span className="text-neutral-200">{hsl.h}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              data-testid={`${testIdPrefix}-h`}
              value={hsl.h}
              onChange={(e) => onChange(hslToHex({ h: Number(e.target.value), s: hsl.s, l: hsl.l }))}
              className="w-full h-1.5 accent-amber-500 cursor-pointer"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-neutral-400">
              <span>S (Sat)</span>
              <span className="text-neutral-200">{hsl.s}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              data-testid={`${testIdPrefix}-s`}
              value={hsl.s}
              onChange={(e) => onChange(hslToHex({ h: hsl.h, s: Number(e.target.value), l: hsl.l }))}
              className="w-full h-1.5 accent-amber-500 cursor-pointer"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-neutral-400">
              <span>L (Light)</span>
              <span className="text-neutral-200">{hsl.l}%</span>
            </div>
            <input
              type="range"
              min={2}
              max={98}
              data-testid={`${testIdPrefix}-l`}
              value={hsl.l}
              onChange={(e) => onChange(hslToHex({ h: hsl.h, s: hsl.s, l: Number(e.target.value) }))}
              className="w-full h-1.5 accent-amber-500 cursor-pointer"
            />
          </label>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  customThemes,
  onUpdateSettings,
  onResetSettings,
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onExportSessionJson,
  onImportSessionJson,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('themes');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [customName, setCustomName] = useState('My Custom Theme');
  const [primaryColor, setPrimaryColor] = useState('#121212');
  const [secondaryColor, setSecondaryColor] = useState('#A6E231');
  const [copiedThemeId, setCopiedThemeId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const builderRef = useRef<HTMLDivElement | null>(null);

  // Typography (Beta) state
  const [detectedFonts, setDetectedFonts] = useState<string[]>(() =>
    normalizeSystemFontList(CURATED_FALLBACK_FONTS)
  );
  const [fontSource, setFontSource] = useState<SystemFontSource>('curated-fallback');
  const [fontDetectNote, setFontDetectNote] = useState<string | null>(null);
  const [detectingFonts, setDetectingFonts] = useState(false);
  const [fontSearchQuery, setFontSearchQuery] = useState('');
  const [uploadedFonts, setUploadedFonts] = useState<UploadedFontSummary[]>([]);
  const [fontUploadError, setFontUploadError] = useState<string | null>(null);
  const [fontUploadingRole, setFontUploadingRole] = useState<FontRoleId | null>(null);
  const [copiedFontSpec, setCopiedFontSpec] = useState(false);
  const fontSpecTimerRef = useRef<number | null>(null);
  const fontAutoDetectedRef = useRef(false);

  const activeFonts: StudioFontSettings = useMemo(
    () => ({
      brand: settings.fonts?.brand || DEFAULT_FONT_SETTINGS.brand,
      sans: settings.fonts?.sans || DEFAULT_FONT_SETTINGS.sans,
      mono: settings.fonts?.mono || DEFAULT_FONT_SETTINGS.mono,
    }),
    [settings.fonts]
  );

  const handleDetectSystemFonts = useCallback(async () => {
    setDetectingFonts(true);
    setFontUploadError(null);
    try {
      const result = await detectSystemFonts();
      setDetectedFonts(result.fonts);
      setFontSource(result.source);
      setFontDetectNote(result.note || null);
    } finally {
      setDetectingFonts(false);
    }
  }, []);

  useEffect(() => {
    if (!open || activeTab !== 'typography') return;
    void listUploadedFonts().then(setUploadedFonts);
    if (!fontAutoDetectedRef.current) {
      fontAutoDetectedRef.current = true;
      void handleDetectSystemFonts();
    }
  }, [open, activeTab, handleDetectSystemFonts]);

  const handleUpdateFontRole = useCallback(
    (role: FontRoleId, familyName: string) => {
      onUpdateSettings({
        fonts: {
          ...activeFonts,
          [role]: familyName,
        },
      });
    },
    [activeFonts, onUpdateSettings]
  );

  const handleUploadPreviewFont = useCallback(
    async (role: FontRoleId, file: File) => {
      setFontUploadError(null);
      setFontUploadingRole(role);
      try {
        const saved = await saveAndLoadUploadedFontFile(file);
        const refreshed = await listUploadedFonts();
        setUploadedFonts(refreshed.length > 0 ? refreshed : [saved]);
        onUpdateSettings({
          fonts: {
            ...activeFonts,
            [role]: saved.familyName,
          },
        });
      } catch (err: any) {
        setFontUploadError(err?.message || 'Could not load font file.');
      } finally {
        setFontUploadingRole(null);
      }
    },
    [activeFonts, onUpdateSettings]
  );

  const handleDeleteUploadedFont = useCallback(
    async (font: UploadedFontSummary) => {
      await deleteUploadedFont(font.id);
      const refreshed = await listUploadedFonts();
      setUploadedFonts(refreshed);
      const nextFonts: StudioFontSettings = { ...activeFonts };
      let changed = false;
      for (const role of FONT_ROLE_METADATA) {
        if (nextFonts[role.id] === font.familyName) {
          nextFonts[role.id] = role.defaultFamily;
          changed = true;
        }
      }
      if (changed) {
        onUpdateSettings({ fonts: nextFonts });
      }
    },
    [activeFonts, onUpdateSettings]
  );

  const externalEditors = useMemo(
    () => normalizeExternalEditors(settings.externalEditors),
    [settings.externalEditors]
  );
  const [scanningEditors, setScanningEditors] = useState(false);
  const [browsingEditorId, setBrowsingEditorId] = useState<ExternalEditorId | null>(null);
  const [editorStatusMessage, setEditorStatusMessage] = useState<string | null>(null);
  const [editorStatusTone, setEditorStatusTone] = useState<'info' | 'ok' | 'warn'>('info');

  const handleScanEditors = useCallback(async () => {
    setScanningEditors(true);
    setEditorStatusMessage(null);
    try {
      const result = await scanExternalEditors(externalEditors);
      if (result.ok) {
        onUpdateSettings({ externalEditors: result.editors });
        setEditorStatusTone('ok');
      } else {
        setEditorStatusTone(result.isWebPreview ? 'info' : 'warn');
      }
      setEditorStatusMessage(result.message);
    } finally {
      setScanningEditors(false);
    }
  }, [externalEditors, onUpdateSettings]);

  const handleBrowseEditor = useCallback(
    async (id: ExternalEditorId) => {
      setBrowsingEditorId(id);
      setEditorStatusMessage(null);
      try {
        const res = await browseExternalEditor(id);
        if (res.canceled) return;
        if (res.ok && res.path) {
          const next = {
            ...externalEditors,
            [id]: {
              ...externalEditors[id],
              executablePath: res.path,
              detected: true,
              source: 'manual' as const,
            },
          };
          onUpdateSettings({ externalEditors: next });
          setEditorStatusTone('ok');
          setEditorStatusMessage(`Linked ${externalEditors[id].name} to ${res.path}`);
        } else {
          setEditorStatusTone(res.isWebPreview ? 'info' : 'warn');
          if (res.message) setEditorStatusMessage(res.message);
        }
      } finally {
        setBrowsingEditorId(null);
      }
    },
    [externalEditors, onUpdateSettings]
  );

  const handleUpdateEditorPath = useCallback(
    (id: ExternalEditorId, pathValue: string) => {
      const trimmed = pathValue.trim();
      const next: Record<ExternalEditorId, ExternalEditorConfig> = {
        ...externalEditors,
        [id]: {
          ...externalEditors[id],
          executablePath: pathValue,
          detected: Boolean(trimmed),
          source: trimmed ? 'manual' : 'none',
        },
      };
      onUpdateSettings({ externalEditors: next });
    },
    [externalEditors, onUpdateSettings]
  );

  const handleClearEditorPath = useCallback(
    (id: ExternalEditorId) => {
      onUpdateSettings({
        externalEditors: {
          ...externalEditors,
          [id]: {
            ...externalEditors[id],
            executablePath: '',
            detected: false,
            source: 'none',
          },
        },
      });
      setEditorStatusTone('info');
      setEditorStatusMessage(`Cleared executable path for ${externalEditors[id].name}.`);
    },
    [externalEditors, onUpdateSettings]
  );

  const handleCopyFontSpec = useCallback(async () => {
    const json = buildApprovedFontSpecJson(activeFonts, uploadedFonts);
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(json);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // ignore clipboard errors
      }
    }
    setCopiedFontSpec(true);
    if (fontSpecTimerRef.current !== null) {
      window.clearTimeout(fontSpecTimerRef.current);
    }
    fontSpecTimerRef.current = window.setTimeout(() => {
      setCopiedFontSpec(false);
    }, 1800);
  }, [activeFonts, uploadedFonts]);

  const handleExportFontSpecJson = useCallback(() => {
    const json = buildApprovedFontSpecJson(activeFonts, uploadedFonts);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lumiraw-approved-fonts.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [activeFonts, uploadedFonts]);

  const filteredDetectedFonts = useMemo(() => {
    const q = fontSearchQuery.trim().toLowerCase();
    if (!q) return detectedFonts;
    return detectedFonts.filter((name) => name.toLowerCase().includes(q));
  }, [detectedFonts, fontSearchQuery]);

  const filteredUploadedFonts = useMemo(() => {
    const q = fontSearchQuery.trim().toLowerCase();
    if (!q) return uploadedFonts;
    return uploadedFonts.filter(
      (f) => f.familyName.toLowerCase().includes(q) || f.fileName.toLowerCase().includes(q)
    );
  }, [uploadedFonts, fontSearchQuery]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (fontSpecTimerRef.current !== null) {
        window.clearTimeout(fontSpecTimerRef.current);
      }
    };
  }, []);

  const handleCopyThemeColors = useCallback(
    async (themeId: string, primaryHex: string, secondaryHex: string) => {
      const text = formatThemePairForClipboard(primaryHex, secondaryHex);
      let ok = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch {
        ok = false;
      }
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          // ignore clipboard failures in restricted environments
        }
      }
      setCopiedThemeId(themeId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedThemeId((curr) => (curr === themeId ? null : curr));
      }, 1500);
    },
    []
  );

  const handleEditThemeAsCustom = useCallback(
    (name: string, primaryHex: string, secondaryHex: string) => {
      const baseName = name.replace(/\s+Custom$/i, '').trim();
      setCustomName(`${baseName} Custom`);
      setPrimaryColor(normalizeHex(primaryHex));
      setSecondaryColor(normalizeHex(secondaryHex));
      setBuilderOpen(true);
      window.requestAnimationFrame(() => {
        builderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const previewPalette = useMemo(
    () => generateCustomThemePalette(primaryColor, secondaryColor),
    [primaryColor, secondaryColor]
  );

  if (!open) return null;

  const lightPresets = PRESET_THEMES.filter((t) => t.mode === 'light');
  const darkPresets = PRESET_THEMES.filter((t) => t.mode === 'dark');

  const handleSaveCustom = () => {
    const trimmed = customName.trim() || `Custom ${customThemes.length + 1}`;
    const newTheme: CustomThemeDefinition = {
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      primaryHex: normalizeHex(primaryColor),
      secondaryHex: normalizeHex(secondaryColor),
      createdAt: Date.now(),
    };
    onSaveCustomTheme(newTheme);
    onUpdateSettings({ themeId: newTheme.id });
    setBuilderOpen(false);
    setCustomName('My Custom Theme');
  };

  return (
    <div
      role="dialog"
      aria-label="Studio Settings"
      data-testid="settings-modal"
      onClick={onClose}
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[min(84vh,780px)] bg-[#141518] border border-neutral-800/80 rounded-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center">
              <Settings className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Studio Settings</h2>
              <p className="text-[11px] text-neutral-400">
                Themes, typography, external editors, workflow behavior, grid defaults, and export rules
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            data-testid="settings-close-btn"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          {/* Tab Nav */}
          <nav className="sm:w-52 shrink-0 bg-[#0F1012] border-b sm:border-b-0 sm:border-r border-neutral-800/80 p-3 flex sm:flex-col gap-1 overflow-x-auto">
            {(
              [
                { id: 'themes', label: 'Themes & Colors', icon: Palette },
                { id: 'typography', label: 'Typography', icon: Type, badge: 'Beta' },
                { id: 'editors', label: 'External Editors', icon: ExternalLink },
                { id: 'workflow', label: 'Workflow & Tags', icon: SlidersHorizontal },
                { id: 'grid', label: 'Grid & Viewer', icon: Grid },
                { id: 'export', label: 'Export & Clipboard', icon: Download },
              ] as Array<{ id: SettingsTabId; label: string; icon: React.FC<{ className?: string }>; badge?: string }>
            ).map(({ id, label, icon: Icon, badge }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`settings-tab-${id}`}
                  onClick={() => setActiveTab(id)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1B1D21] text-amber-300 border border-amber-500/35'
                      : 'text-neutral-400 hover:text-neutral-100 hover:bg-[#1B1D21]/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </span>
                  {badge && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Tab Panel */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6 bg-[#141518]">
            {activeTab === 'themes' && (
              <div className="space-y-6">
                {/* Dark Themes */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-neutral-100 flex items-center gap-1.5">
                      <Moon className="w-3.5 h-3.5 text-amber-400" />
                      <span>Dark Themes</span>
                      <span className="text-[11px] tabular-nums text-neutral-500">
                        ({darkPresets.length})
                      </span>
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {darkPresets.map((preset) => {
                      const active = settings.themeId === preset.id;
                      const copied = copiedThemeId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          data-testid={`theme-card-${preset.id}`}
                          className={`group p-3 rounded-xl border text-left transition-colors flex flex-col gap-2 ${
                            active
                              ? 'border-amber-500/60 bg-amber-500/10'
                              : 'border-neutral-800/80 bg-[#0F1012] hover:border-neutral-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onUpdateSettings({ themeId: preset.id })}
                              aria-label={`Apply theme ${preset.name}`}
                              className="flex items-center gap-1.5 cursor-pointer"
                            >
                              <span
                                className="w-5 h-5 rounded-md border border-neutral-600"
                                style={{ backgroundColor: preset.primaryHex }}
                              />
                              <span
                                className="w-5 h-5 rounded-md border border-neutral-600"
                                style={{ backgroundColor: preset.secondaryHex }}
                              />
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                data-testid={`copy-theme-${preset.id}`}
                                title={`Copy hex codes:\n${normalizeHex(preset.primaryHex)}\n${normalizeHex(preset.secondaryHex)}`}
                                aria-label={`Copy colors for ${preset.name}`}
                                onClick={() =>
                                  handleCopyThemeColors(preset.id, preset.primaryHex, preset.secondaryHex)
                                }
                                className={`p-1 rounded-md transition-colors cursor-pointer ${
                                  copied
                                    ? 'text-emerald-400 bg-emerald-500/15'
                                    : 'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800'
                                }`}
                              >
                                {copied ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                data-testid={`edit-theme-${preset.id}`}
                                title="Edit as a new Custom Theme"
                                aria-label={`Edit ${preset.name} as custom theme`}
                                onClick={() =>
                                  handleEditThemeAsCustom(preset.name, preset.primaryHex, preset.secondaryHex)
                                }
                                className="p-1 rounded-md text-neutral-400 hover:text-amber-300 hover:bg-neutral-800 transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {active && (
                                <span
                                  aria-label="Active theme"
                                  className="w-5 h-5 rounded-full bg-amber-500 text-neutral-950 flex items-center justify-center ml-0.5"
                                >
                                  <Check className="w-3 h-3 stroke-[3]" />
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ themeId: preset.id })}
                            className="text-left cursor-pointer"
                          >
                            <div className="text-xs font-semibold text-neutral-100">
                              {preset.name}
                            </div>
                            <div className="text-[10px] text-neutral-400 leading-snug mt-0.5 line-clamp-2">
                              {preset.description}
                            </div>
                            <div className="text-[10px] tabular-nums text-neutral-500 mt-1">
                              {normalizeHex(preset.primaryHex)} · {normalizeHex(preset.secondaryHex)}
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Light Themes */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-neutral-100 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>Light Themes</span>
                    <span className="text-[11px] tabular-nums text-neutral-500">
                      ({lightPresets.length})
                    </span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {lightPresets.map((preset) => {
                      const active = settings.themeId === preset.id;
                      const copied = copiedThemeId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          data-testid={`theme-card-${preset.id}`}
                          className={`group p-3 rounded-xl border text-left transition-colors flex flex-col gap-2 ${
                            active
                              ? 'border-amber-500/60 bg-amber-500/10'
                              : 'border-neutral-800/80 bg-[#0F1012] hover:border-neutral-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => onUpdateSettings({ themeId: preset.id })}
                              aria-label={`Apply theme ${preset.name}`}
                              className="flex items-center gap-1.5 cursor-pointer"
                            >
                              <span
                                className="w-5 h-5 rounded-md border border-neutral-500/60"
                                style={{ backgroundColor: preset.primaryHex }}
                              />
                              <span
                                className="w-5 h-5 rounded-md border border-neutral-500/60"
                                style={{ backgroundColor: preset.secondaryHex }}
                              />
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`copy-theme-${preset.id}`}
                                title={`Copy hex codes:\n${normalizeHex(preset.primaryHex)}\n${normalizeHex(preset.secondaryHex)}`}
                                aria-label={`Copy colors for ${preset.name}`}
                                onClick={() =>
                                  handleCopyThemeColors(preset.id, preset.primaryHex, preset.secondaryHex)
                                }
                                className={`p-1 rounded-md transition-colors cursor-pointer ${
                                  copied
                                    ? 'text-emerald-400 bg-emerald-500/15'
                                    : 'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800'
                                }`}
                              >
                                {copied ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                data-testid={`edit-theme-${preset.id}`}
                                title="Edit as a new Custom Theme"
                                aria-label={`Edit ${preset.name} as custom theme`}
                                onClick={() =>
                                  handleEditThemeAsCustom(preset.name, preset.primaryHex, preset.secondaryHex)
                                }
                                className="p-1 rounded-md text-neutral-400 hover:text-amber-300 hover:bg-neutral-800 transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {active && (
                                <span
                                  aria-label="Active theme"
                                  className="w-4.5 h-4.5 rounded-full bg-amber-500 text-neutral-950 flex items-center justify-center ml-0.5"
                                >
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ themeId: preset.id })}
                            className="text-left cursor-pointer"
                          >
                            <div className="text-xs font-semibold text-neutral-100">
                              {preset.name}
                            </div>
                            <div className="text-[10px] text-neutral-400 leading-snug mt-0.5 line-clamp-2">
                              {preset.description}
                            </div>
                            <div className="text-[10px] tabular-nums text-neutral-500 mt-1">
                              {normalizeHex(preset.primaryHex)} · {normalizeHex(preset.secondaryHex)}
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Custom Themes List & Builder */}
                <section className="space-y-3 pt-3 border-t border-neutral-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-neutral-100">
                        Custom Themes (Color Wheel + HSL)
                      </h3>
                      <p className="text-[11px] text-neutral-500">
                        Pick a Primary surface color and Secondary accent color — Dark/Light mode and all shade hues are derived automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="open-custom-theme-builder-btn"
                      onClick={() => setBuilderOpen((b) => !b)}
                      className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{builderOpen ? 'Hide Builder' : 'Add Custom Theme'}</span>
                    </button>
                  </div>

                  {customThemes.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {customThemes.map((ct) => {
                        const active = settings.themeId === ct.id;
                        const copied = copiedThemeId === ct.id;
                        const detected = detectThemeModeFromPrimary(ct.primaryHex);
                        return (
                          <div
                            key={ct.id}
                            data-testid={`custom-theme-card-${ct.id}`}
                            className={`p-3 rounded-xl border flex flex-col gap-2 ${
                              active
                                ? 'border-amber-500/60 bg-amber-500/10'
                                : 'border-neutral-800/80 bg-[#0F1012] hover:border-neutral-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onUpdateSettings({ themeId: ct.id })}
                                aria-label={`Apply custom theme ${ct.name}`}
                                className="flex items-center gap-1.5 shrink-0 cursor-pointer"
                              >
                                <span
                                  className="w-5 h-5 rounded-md border border-neutral-600"
                                  style={{ backgroundColor: ct.primaryHex }}
                                />
                                <span
                                  className="w-5 h-5 rounded-md border border-neutral-600"
                                  style={{ backgroundColor: ct.secondaryHex }}
                                />
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`copy-theme-${ct.id}`}
                                  title={`Copy hex codes:\n${normalizeHex(ct.primaryHex)}\n${normalizeHex(ct.secondaryHex)}`}
                                  aria-label={`Copy colors for ${ct.name}`}
                                  onClick={() =>
                                    handleCopyThemeColors(ct.id, ct.primaryHex, ct.secondaryHex)
                                  }
                                  className={`p-1 rounded-md transition-colors cursor-pointer ${
                                    copied
                                      ? 'text-emerald-400 bg-emerald-500/15'
                                      : 'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800'
                                  }`}
                                >
                                  {copied ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  data-testid={`edit-theme-${ct.id}`}
                                  title="Duplicate & edit as a new Custom Theme"
                                  aria-label={`Edit ${ct.name} as new custom theme`}
                                  onClick={() =>
                                    handleEditThemeAsCustom(ct.name, ct.primaryHex, ct.secondaryHex)
                                  }
                                  className="p-1 rounded-md text-neutral-400 hover:text-amber-300 hover:bg-neutral-800 transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete custom theme ${ct.name}`}
                                  onClick={() => onDeleteCustomTheme(ct.id)}
                                  className="p-1 rounded-md text-neutral-500 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onUpdateSettings({ themeId: ct.id })}
                              className="min-w-0 text-left cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-neutral-100 truncate">
                                {ct.name}
                              </div>
                              <div className="text-[10px] tabular-nums text-neutral-500 mt-0.5 capitalize">
                                Auto {detected} · {normalizeHex(ct.primaryHex)} · {normalizeHex(ct.secondaryHex)}
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {builderOpen && (
                    <div
                      ref={builderRef}
                      data-testid="custom-theme-builder"
                      className="rounded-xl border border-neutral-700/80 bg-[#0F1012] p-4 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          data-testid="custom-theme-name-input"
                          value={customName}
                          onChange={(e) => setCustomName(e.target.value)}
                          placeholder="Theme name..."
                          className="h-8 px-3 rounded-lg bg-[#1B1D21] border border-neutral-700/80 text-xs text-neutral-100 w-60 focus:outline-none focus:border-amber-500"
                        />
                        <div className="flex items-center gap-2">
                          <span
                            data-testid="custom-theme-detected-mode"
                            className="px-2.5 py-1 rounded-md bg-[#1B1D21] border border-neutral-700/80 tabular-nums text-[11px] text-neutral-300"
                          >
                            Detected: <strong className="uppercase text-amber-300">{previewPalette.mode}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const prevP = primaryColor;
                              setPrimaryColor(secondaryColor);
                              setSecondaryColor(prevP);
                            }}
                            className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] text-neutral-300 cursor-pointer"
                          >
                            Swap
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <ColorWheelPicker
                          label="Primary Color (Surface)"
                          sublabel="Automatically selects Light or Dark polarity"
                          hex={primaryColor}
                          onChange={setPrimaryColor}
                          testIdPrefix="custom-primary"
                        />
                        <ColorWheelPicker
                          label="Secondary Color (Accent)"
                          sublabel="Generates shades & complementary function hues"
                          hex={secondaryColor}
                          onChange={setSecondaryColor}
                          testIdPrefix="custom-secondary"
                        />
                      </div>

                      {/* Derived Swatch Ramp + Live Preview */}
                      <div className="rounded-lg border border-neutral-800 p-3 flex flex-wrap items-center justify-between gap-3"
                        style={{
                          backgroundColor: previewPalette.cssVars['--st-bg-app'],
                          color: previewPalette.cssVars['--st-text-primary'],
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <div
                            className="px-2.5 py-1 rounded-md text-[11px] font-semibold"
                            style={{
                              backgroundColor: previewPalette.cssVars['--st-accent'],
                              color: previewPalette.cssVars['--st-accent-contrast'],
                            }}
                          >
                            Primary Action
                          </div>
                          <div
                            className="px-2.5 py-1 rounded-md text-[11px] border"
                            style={{
                              backgroundColor: previewPalette.cssVars['--st-bg-panel'],
                              borderColor: previewPalette.cssVars['--st-border-strong'],
                              color: previewPalette.cssVars['--st-text-primary'],
                            }}
                          >
                            Panel Preview
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {[
                            ['App', previewPalette.cssVars['--st-bg-app']],
                            ['Panel', previewPalette.cssVars['--st-bg-panel']],
                            ['Border', previewPalette.cssVars['--st-border-strong']],
                            ['Accent', previewPalette.cssVars['--st-accent']],
                            ['Hover', previewPalette.cssVars['--st-accent-hover']],
                            ['Alt -34°', previewPalette.cssVars['--st-accent-alt']],
                            ['Alt +36°', previewPalette.cssVars['--st-accent-alt2']],
                          ].map(([title, color]) => (
                            <span
                              key={title}
                              title={`${title}: ${color}`}
                              className="w-5 h-5 rounded border border-black/30"
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setBuilderOpen(false)}
                          className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs text-neutral-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          data-testid="save-custom-theme-btn"
                          onClick={handleSaveCustom}
                          className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs cursor-pointer"
                        >
                          Save &amp; Apply Custom Theme
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === 'typography' && (
              <div data-testid="settings-panel-typography" className="space-y-5">
                {/* Beta Banner & System Font Detection Bar */}
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold text-neutral-100">
                          Studio Typography
                        </h3>
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Beta
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                        Choose a separate font for each role in LumiRaw. The compiled Windows{' '}
                        <span className="font-mono text-neutral-300">.EXE</span> automatically lists
                        installed system fonts. In preview mode, upload{' '}
                        <span className="font-mono text-neutral-300">.ttf / .otf / .woff / .woff2</span>{' '}
                        files to test live and export your approved spec.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="detect-system-fonts-btn"
                      onClick={handleDetectSystemFonts}
                      disabled={detectingFonts}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-amber-400 ${detectingFonts ? 'animate-spin' : ''}`}
                      />
                      <span>{detectingFonts ? 'Detecting...' : 'Detect System Fonts'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-800/70">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        data-testid="font-source-label"
                        className="px-2 py-0.5 rounded-md bg-[#1B1D21] border border-neutral-700/70 text-neutral-200 font-medium"
                      >
                        {fontSource === 'windows-native'
                          ? 'Source: Windows Native'
                          : fontSource === 'local-font-api'
                          ? 'Source: Browser Local Fonts'
                          : 'Source: Curated Fallback'}
                      </span>
                      <span className="text-neutral-400 tabular-nums">
                        {detectedFonts.length} fonts listed
                        {uploadedFonts.length > 0 ? ` · ${uploadedFonts.length} uploaded` : ''}
                      </span>
                    </div>
                    <div className="relative w-full sm:w-52">
                      <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        data-testid="font-search-input"
                        value={fontSearchQuery}
                        onChange={(e) => setFontSearchQuery(e.target.value)}
                        placeholder="Filter font list..."
                        className="w-full h-7 pl-8 pr-2.5 rounded-md bg-[#1B1D21] border border-neutral-700/80 text-[11px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                  </div>

                  {fontDetectNote && fontSource === 'curated-fallback' && (
                    <div className="text-[10.5px] text-neutral-500 leading-snug">
                      {fontDetectNote}
                    </div>
                  )}

                  {fontUploadError && (
                    <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/35 text-[11px] text-rose-300">
                      {fontUploadError}
                    </div>
                  )}
                </section>

                {/* Per-Role Font Selectors */}
                <section className="space-y-3">
                  {FONT_ROLE_METADATA.map((role) => {
                    const currentFamily = activeFonts[role.id];
                    const isDefault = currentFamily === role.defaultFamily;
                    const isUploading = fontUploadingRole === role.id;
                    const stack = buildFontStack(currentFamily, role.id);
                    const hasCurrentInOptions =
                      uploadedFonts.some((f) => f.familyName === currentFamily) ||
                      detectedFonts.includes(currentFamily);

                    return (
                      <div
                        key={role.id}
                        data-testid={`font-role-card-${role.id}`}
                        className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-neutral-100">
                                {role.label}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-[#1B1D21] border border-neutral-800 text-[10px] font-mono text-neutral-400">
                                {role.cssVar}
                              </span>
                            </div>
                            <p className="text-[11px] text-neutral-500 mt-0.5">
                              {role.description}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isDefault}
                            onClick={() => handleUpdateFontRole(role.id, role.defaultFamily)}
                            title={`Reset ${role.label} to ${role.defaultFamily}`}
                            className="h-7 px-2 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/70 text-[11px] text-neutral-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        </div>

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <select
                            data-testid={`font-select-${role.id}`}
                            value={currentFamily}
                            onChange={(e) => handleUpdateFontRole(role.id, e.target.value)}
                            className="flex-1 h-8 px-2.5 rounded-lg bg-[#1B1D21] border border-neutral-700/80 text-xs text-neutral-100 focus:outline-none focus:border-amber-500/70"
                          >
                            {!hasCurrentInOptions && (
                              <option value={currentFamily}>{currentFamily} (Current)</option>
                            )}
                            {filteredUploadedFonts.length > 0 && (
                              <optgroup label="Uploaded Preview Fonts">
                                {filteredUploadedFonts.map((f) => (
                                  <option key={f.id} value={f.familyName}>
                                    {f.familyName} ({f.fileName})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup
                              label={
                                fontSource === 'windows-native'
                                  ? 'Windows System Fonts'
                                  : fontSource === 'local-font-api'
                                  ? 'Local System Fonts'
                                  : 'Curated Fonts'
                              }
                            >
                              {filteredDetectedFonts.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                            </optgroup>
                          </select>

                          <label
                            data-testid={`font-upload-${role.id}`}
                            className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 transition-colors"
                          >
                            <Upload className="w-3.5 h-3.5 text-amber-400" />
                            <span>{isUploading ? 'Loading...' : 'Upload Font'}</span>
                            <input
                              type="file"
                              accept=".ttf,.otf,.woff,.woff2"
                              className="hidden"
                              disabled={isUploading}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  void handleUploadPreviewFont(role.id, file);
                                  e.target.value = '';
                                }
                              }}
                            />
                          </label>
                        </div>

                        <div
                          className="rounded-lg bg-[#141518] border border-neutral-800/70 px-3 py-2 text-neutral-100 truncate"
                          style={{
                            fontFamily: stack,
                            fontSize: role.id === 'brand' ? '17px' : role.id === 'mono' ? '11.5px' : '12.5px',
                            fontStyle: role.sampleStyle?.fontStyle || 'normal',
                            fontWeight: role.sampleStyle?.fontWeight || 400,
                            fontVariantNumeric: role.id === 'mono' ? 'tabular-nums' : undefined,
                          }}
                        >
                          {role.sampleText}
                        </div>
                      </div>
                    );
                  })}
                </section>

                {/* Uploaded Preview Font Library */}
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-neutral-100">
                      Uploaded Preview Fonts ({uploadedFonts.length})
                    </h4>
                    <span className="text-[10.5px] text-neutral-500">
                      Stored locally in your browser/app for live testing
                    </span>
                  </div>
                  {uploadedFonts.length === 0 ? (
                    <div className="text-[11px] text-neutral-500 py-1">
                      No font files uploaded yet. Use <span className="text-neutral-300">Upload Font</span> on any role above to preview a <span className="font-mono">.ttf</span>, <span className="font-mono">.otf</span>, <span className="font-mono">.woff</span>, or <span className="font-mono">.woff2</span> file.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {uploadedFonts.map((f) => (
                        <div
                          key={f.id}
                          className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg bg-[#141518] border border-neutral-800/70"
                        >
                          <div className="min-w-0">
                            <div
                              className="text-xs font-medium text-neutral-100 truncate"
                              style={{ fontFamily: `'${f.familyName}', sans-serif` }}
                            >
                              {f.familyName}
                            </div>
                            <div className="text-[10.5px] text-neutral-500 font-mono truncate">
                              {f.fileName} · {f.format.toUpperCase()} · {Math.max(1, Math.round(f.byteLength / 1024))} KB
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteUploadedFont(f)}
                            title={`Remove ${f.fileName}`}
                            className="p-1.5 rounded-md text-neutral-400 hover:text-rose-300 hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Approved Spec Export Actions */}
                <section className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="copy-font-spec-btn"
                      onClick={handleCopyFontSpec}
                      className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {copiedFontSpec ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFontSpec ? 'Copied Spec' : 'Copy Font Spec'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="export-font-spec-btn"
                      onClick={handleExportFontSpecJson}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-neutral-300" />
                      <span>Export Font Spec (.json)</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="reset-all-fonts-btn"
                    onClick={() => onUpdateSettings({ fonts: { ...DEFAULT_FONT_SETTINGS } })}
                    className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All Fonts</span>
                  </button>
                </section>
              </div>
            )}

            {activeTab === 'editors' && (
              <div data-testid="settings-panel-editors" className="space-y-5">
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-xs font-semibold text-neutral-100">
                        External Photo Editors
                      </h3>
                      <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                        Link Adobe Photoshop and Adobe Lightroom so you can launch selected photos
                        directly from right-click menus in Catalog, Loupe, and Fullscreen views.
                        Auto-detection and native launching run through the compiled Windows{' '}
                        <span className="font-mono text-neutral-300">LumiRaw.exe</span> bridge.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="editors-scan-btn"
                      onClick={handleScanEditors}
                      disabled={scanningEditors}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-amber-400 ${scanningEditors ? 'animate-spin' : ''}`}
                      />
                      <span>{scanningEditors ? 'Scanning...' : 'Scan Installed'}</span>
                    </button>
                  </div>

                  {editorStatusMessage && (
                    <div
                      data-testid="editors-status-message"
                      className={`px-3 py-2 rounded-lg border text-[11px] leading-snug ${
                        editorStatusTone === 'ok'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : editorStatusTone === 'warn'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : 'bg-[#1B1D21] border-neutral-700/70 text-neutral-300'
                      }`}
                    >
                      {editorStatusMessage}
                    </div>
                  )}
                </section>

                <section className="space-y-3">
                  {(['photoshop', 'lightroom'] as ExternalEditorId[]).map((editorId) => {
                    const ed = externalEditors[editorId];
                    const isDetected = Boolean(ed.detected && ed.executablePath.trim());
                    const isBrowsing = browsingEditorId === editorId;
                    const placeholderPath =
                      editorId === 'photoshop'
                        ? 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Photoshop.exe'
                        : 'C:\\Program Files\\Adobe\\Adobe Lightroom Classic\\Lightroom.exe';
                    const description =
                      editorId === 'photoshop'
                        ? 'Used for "Open in Photoshop" and "Open in Camera Raw Filter" (.jsx ExtendScript launch).'
                        : 'Used for "Open in Lightroom" from Catalog, Loupe, and Fullscreen right-click menus.';

                    return (
                      <div
                        key={editorId}
                        data-testid={`editor-card-${editorId}`}
                        className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-neutral-100">
                                {ed.name}
                              </span>
                              <span
                                data-testid={`editor-status-${editorId}`}
                                className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                                  isDetected
                                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                                    : 'bg-[#1B1D21] text-neutral-400 border-neutral-700/80'
                                }`}
                              >
                                {isDetected ? 'Detected' : 'Not Found'}
                              </span>
                            </div>
                            <p className="text-[11px] text-neutral-500 mt-0.5">{description}</p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              data-testid={`editor-browse-${editorId}`}
                              onClick={() => handleBrowseEditor(editorId)}
                              disabled={isBrowsing}
                              className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <FolderOpen className="w-3 h-3 text-amber-400" />
                              <span>{isBrowsing ? 'Opening...' : 'Browse'}</span>
                            </button>
                            {ed.executablePath && (
                              <button
                                type="button"
                                data-testid={`editor-clear-${editorId}`}
                                onClick={() => handleClearEditorPath(editorId)}
                                className="h-7 px-2 rounded-md bg-[#1B1D21] hover:bg-rose-500/15 border border-neutral-700/80 hover:border-rose-500/40 text-[11px] text-neutral-400 hover:text-rose-300 transition-colors cursor-pointer"
                                title="Clear path"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`editor-path-${editorId}`}
                            className="text-[10.5px] font-medium text-neutral-400"
                          >
                            Executable Path
                          </label>
                          <input
                            id={`editor-path-${editorId}`}
                            data-testid={`editor-path-input-${editorId}`}
                            type="text"
                            value={ed.executablePath}
                            onChange={(e) => handleUpdateEditorPath(editorId, e.target.value)}
                            placeholder={placeholderPath}
                            className="w-full h-8 px-3 rounded-lg bg-[#141518] border border-neutral-700/80 font-mono text-[11px] text-neutral-200 placeholder:text-neutral-600 focus:outline-none focus:border-amber-500/70"
                          />
                        </div>
                      </div>
                    );
                  })}
                </section>
              </div>
            )}

            {activeTab === 'workflow' && (
              <div className="space-y-4">
                <ToggleRow
                  label="Auto-Advance after tagging"
                  description="Move automatically to the next photo after assigning a tag via quick keys."
                  checked={settings.defaultAutoAdvance}
                  onChange={(v) => onUpdateSettings({ defaultAutoAdvance: v })}
                />
                <ToggleRow
                  label="Discover subfolders on folder import"
                  description="Recursively scan chosen folders for subfolders and prompt which ones to link as child sources."
                  checked={settings.promptSubfolderDiscovery}
                  onChange={(v) => onUpdateSettings({ promptSubfolderDiscovery: v })}
                />
                <ToggleRow
                  label="Confirm before bulk delete"
                  description="Show a safety confirmation before permanently deleting multiple selected or rejected photos from catalog."
                  checked={settings.confirmBeforeBulkDelete}
                  onChange={(v) => onUpdateSettings({ confirmBeforeBulkDelete: v })}
                />
              </div>
            )}

            {activeTab === 'grid' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-4 py-2 border-b border-neutral-800/60">
                  <div>
                    <div className="text-xs font-semibold text-neutral-100">Default Display Mode</div>
                    <div className="text-[11px] text-neutral-500">Layout mode applied when opening a new workspace.</div>
                  </div>
                  <select
                    value={settings.defaultGridDisplayMode}
                    onChange={(e) =>
                      onUpdateSettings({ defaultGridDisplayMode: e.target.value as GridDisplayMode })
                    }
                    className="h-8 px-2.5 rounded-lg bg-[#0F1012] border border-neutral-700/80 text-xs text-neutral-100 focus:outline-none focus:border-amber-500/70"
                  >
                    <option value="grid">Standard Grid</option>
                    <option value="justified">Lightroom Justified</option>
                    <option value="list">Explorer List</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-4 py-2 border-b border-neutral-800/60">
                  <div>
                    <div className="text-xs font-semibold text-neutral-100">Default Sort Order</div>
                    <div className="text-[11px] text-neutral-500">Initial ordering for photos in the catalog grid.</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={settings.defaultGridSortBy}
                      onChange={(e) =>
                        onUpdateSettings({ defaultGridSortBy: e.target.value as GridSortBy })
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#0F1012] border border-neutral-700/80 text-xs text-neutral-100 focus:outline-none focus:border-amber-500/70"
                    >
                      <option value="filename">Filename</option>
                      <option value="date">Date</option>
                      <option value="tag">Tag</option>
                    </select>
                    <select
                      value={settings.defaultGridSortDir}
                      onChange={(e) =>
                        onUpdateSettings({ defaultGridSortDir: e.target.value as GridSortDir })
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#0F1012] border border-neutral-700/80 text-xs text-neutral-100 focus:outline-none focus:border-amber-500/70"
                    >
                      <option value="asc">Ascending</option>
                      <option value="desc">Descending</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 py-2 border-b border-neutral-800/60">
                  <div>
                    <div className="text-xs font-semibold text-neutral-100">Default Column Count</div>
                    <div className="text-[11px] text-neutral-500">Between 1 large column and 10 compact columns.</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={settings.defaultGridCols}
                      onChange={(e) => onUpdateSettings({ defaultGridCols: Number(e.target.value) })}
                      className="w-32 accent-amber-500 cursor-pointer"
                    />
                    <span className="tabular-nums text-xs text-neutral-200 w-5 text-right">
                      {settings.defaultGridCols}
                    </span>
                  </div>
                </div>

                <ToggleRow
                  label="Show hover info in Justified view"
                  description="Display index, format, focal length, and quick actions when hovering tiles in Lightroom Justified mode."
                  checked={settings.showHoverMetadataInJustified}
                  onChange={(v) => onUpdateSettings({ showHoverMetadataInJustified: v })}
                />
              </div>
            )}

            {activeTab === 'export' && (
              <div className="space-y-4">
                <ToggleRow
                  label="Remember last export directories"
                  description="Reopen the native file manager directly inside your previously selected output folder for Organizer, Contact Sheets, RAW Converter, and Quick Export."
                  checked={settings.rememberExportDirectories}
                  onChange={(v) => onUpdateSettings({ rememberExportDirectories: v })}
                />
                <div className="flex items-center justify-between gap-4 py-2 border-b border-neutral-800/60">
                  <div>
                    <div className="text-xs font-semibold text-neutral-100">
                      Quick Export (Ctrl+E) for RAW+JPG Pairs
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      Choose which file(s) are dropped into the destination folder when exporting paired shots.
                    </div>
                  </div>
                  <select
                    value={settings.quickExportRawPairMode}
                    onChange={(e) =>
                      onUpdateSettings({
                        quickExportRawPairMode: e.target.value as StudioSettings['quickExportRawPairMode'],
                      })
                    }
                    className="h-8 px-2.5 rounded-lg bg-[#0F1012] border border-neutral-700/80 text-xs text-neutral-100 focus:outline-none focus:border-amber-500/70"
                  >
                    <option value="both">Both RAW + JPG</option>
                    <option value="jpg_only">JPG Only</option>
                    <option value="raw_only">RAW Only</option>
                  </select>
                </div>
                <ToggleRow
                  label="Also include filename text on Ctrl+C (browser mode)"
                  description="Off by default — apps like Telegram, Discord & WhatsApp may paste the filename text instead of the image if enabled."
                  checked={settings.copyIncludesFilenamesText}
                  onChange={(v) =>
                    onUpdateSettings({
                      copyIncludesFilenamesText: v,
                      ...( { copyTextPrefMigratedV2: true } as any ),
                    })
                  }
                />

                {(onExportSessionJson || onImportSessionJson) && (
                  <div
                    data-testid="settings-session-backup"
                    className="pt-4 mt-2 border-t border-neutral-800/80 space-y-2.5"
                  >
                    <div>
                      <h3 className="text-xs font-semibold text-neutral-100">
                        Session Backup &amp; Restore (.json)
                      </h3>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Export your projects, tags, ratings, rotations, and selections as a lightweight JSON backup, or restore a previously saved session.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {onExportSessionJson && (
                        <button
                          type="button"
                          data-testid="settings-save-session-btn"
                          onClick={onExportSessionJson}
                          className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Save Session (.json)</span>
                        </button>
                      )}
                      {onImportSessionJson && (
                        <label
                          data-testid="settings-load-session-btn"
                          className="h-8 px-3.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-neutral-300" />
                          <span>Load Session (.json)</span>
                          <input
                            type="file"
                            accept=".json,application/json"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                onImportSessionJson(file);
                                e.target.value = '';
                              }
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onResetSettings}
            className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults ({DEFAULT_STUDIO_SETTINGS.themeId})
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <div className="flex items-start justify-between gap-4 py-2.5 border-b border-neutral-800/60">
    <div className="min-w-0">
      <div className="text-xs font-semibold text-neutral-100">{label}</div>
      <div className="text-[11px] text-neutral-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
        checked ? 'bg-amber-500' : 'bg-neutral-700'
      }`}
    >
      <div
        className={`w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);
