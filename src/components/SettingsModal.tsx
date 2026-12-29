import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderKanban,
  FolderOpen,
  Grid,
  Info,
  MessageCircle,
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
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import packageJson from '../../package.json';
import {
  CustomExternalEditor,
  CustomThemeDefinition,
  ExternalEditorConfig,
  ExternalEditorId,
  GridDisplayMode,
  GridSortBy,
  GridSortDir,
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
import {
  DEBUG_LOG_CATEGORIES,
  DebugLogCategory,
  DebugLogEntry,
  clearLogs,
  copyAllLogs,
  exportLogsToTxt,
  formatLogLine,
  getLogEntries,
  openLogsFolder,
  subscribeLogs,
} from '../utils/debugLogger';
import {
  browseExternalEditor,
  normalizeExternalEditors,
  scanExternalEditors,
} from '../utils/externalEditors';
import { getLumiNative, LumiUpdateStatus } from '../utils/nativeBridge';
import {
  clearTrueFullResPreviewCache,
  getTrueFullResCacheSize,
} from '../utils/rawPreviewCache';
import {
  clearContactSheetFullResCache,
  getFullResCacheSize,
} from '../utils/contactSheetRenderer';
import { LumiLogo } from './LumiLogo';
import { SlidingIndicator } from './SlidingIndicator';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: string;
  settings: StudioSettings;
  customThemes: CustomThemeDefinition[];
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onResetSettings: () => void;
  onSaveCustomTheme: (theme: CustomThemeDefinition) => void;
  onDeleteCustomTheme: (themeId: string) => void;
  onExportSessionJson?: () => void;
  onImportSessionJson?: (file: File) => void;
  updateStatus?: LumiUpdateStatus;
  onCheckForUpdates?: () => void;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
  defaultProjectsDirFallback?: string;
}

type SettingsTabId =
  | 'general'
  | 'appearance'
  | 'grid'
  | 'workflow'
  | 'export'
  | 'diagnostics'
  | 'about';

const LEGACY_TAB_MAP: Record<string, SettingsTabId> = {
  general: 'general',
  appearance: 'appearance',
  themes: 'appearance',
  grid: 'grid',
  workflow: 'workflow',
  editors: 'workflow',
  export: 'export',
  diagnostics: 'diagnostics',
  about: 'about',
};

const GITHUB_REPO_URL = 'https://github.com/haniscript-cmd/LumiRAW';
const GITHUB_ISSUES_URL = 'https://github.com/haniscript-cmd/LumiRAW/issues';
const TELEGRAM_URL = 'https://t.me/Haniasef';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function openExternalUrl(url: string): Promise<void> {
  const native = getLumiNative();
  if (native?.openExternal) {
    try {
      const ok = await native.openExternal(url);
      if (ok) return;
    } catch {
      // Fallback below
    }
  }
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

interface ColorWheelPickerProps {
  label: string;
  sublabel: string;
  hex: string;
  onChange: (hex: string) => void;
  testIdPrefix: string;
}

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
  initialTab,
  updateStatus,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  defaultProjectsDirFallback = '',
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [customName, setCustomName] = useState('My Custom Theme');
  const [primaryColor, setPrimaryColor] = useState('#121212');
  const [secondaryColor, setSecondaryColor] = useState('#A6E231');
  const [copiedThemeId, setCopiedThemeId] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheEntries, setCacheEntries] = useState<number>(0);
  const [cacheStatusMsg, setCacheStatusMsg] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [generalStatusMsg, setGeneralStatusMsg] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const builderRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  const appVersion =
    updateStatus?.currentVersion && updateStatus.currentVersion !== '0.1.0'
      ? updateStatus.currentVersion
      : packageJson.version;

  // Sync active tab when modal opens with an explicit initialTab (including legacy aliases)
  useEffect(() => {
    if (!open || !initialTab) return;
    const mapped = LEGACY_TAB_MAP[initialTab];
    if (mapped) {
      setActiveTab(mapped);
    }
  }, [open, initialTab]);

  // Reset inline confirm state when modal closes
  useEffect(() => {
    if (!open) {
      setConfirmingReset(false);
      setCacheStatusMsg(null);
      setGeneralStatusMsg(null);
    }
  }, [open]);

  // Read thumbnail/session cache size when opening Export & Performance tab
  const refreshCacheReadout = useCallback(async () => {
    const entries = getTrueFullResCacheSize() + getFullResCacheSize();
    setCacheEntries(entries);
    const native = getLumiNative();
    if (native?.cache?.getSizeBytes) {
      try {
        const bytes = await native.cache.getSizeBytes();
        setCacheBytes(typeof bytes === 'number' ? bytes : 0);
      } catch {
        setCacheBytes(null);
      }
    } else {
      setCacheBytes(null);
    }
  }, []);

  useEffect(() => {
    if (!open || activeTab !== 'export') return;
    void refreshCacheReadout();
  }, [open, activeTab, refreshCacheReadout]);

  const handleClearThumbnailCache = useCallback(async () => {
    setClearingCache(true);
    setCacheStatusMsg(null);
    try {
      clearTrueFullResPreviewCache();
      clearContactSheetFullResCache();
      const native = getLumiNative();
      if (native?.cache?.clear) {
        await native.cache.clear();
      }
      await refreshCacheReadout();
      setCacheStatusMsg('Thumbnail and preview caches cleared.');
    } catch {
      setCacheStatusMsg('Could not clear all cache layers.');
    } finally {
      setClearingCache(false);
    }
  }, [refreshCacheReadout]);

  // Beta Diagnostics state
  const [logEntries, setLogEntries] = useState<DebugLogEntry[]>(() => getLogEntries());
  const [logCategoryFilter, setLogCategoryFilter] = useState<'all' | DebugLogCategory>('all');
  const [diagSearchQuery, setDiagSearchQuery] = useState('');
  const [diagStatusMessage, setDiagStatusMessage] = useState<string | null>(null);
  const [diagCopied, setDiagCopied] = useState(false);
  const diagCopyTimerRef = useRef<number | null>(null);
  const diagListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || activeTab !== 'diagnostics') return;
    setLogEntries(getLogEntries());
    return subscribeLogs(() => {
      setLogEntries(getLogEntries());
    });
  }, [open, activeTab]);

  const filteredLogs = useMemo(() => {
    const q = diagSearchQuery.trim().toLowerCase();
    return logEntries.filter((entry) => {
      if (logCategoryFilter !== 'all' && entry.category !== logCategoryFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q) ||
        (entry.detail ? entry.detail.toLowerCase().includes(q) : false)
      );
    });
  }, [logEntries, logCategoryFilter, diagSearchQuery]);

  const handleCopyAllLogs = useCallback(async () => {
    const ok = await copyAllLogs(filteredLogs);
    setDiagCopied(ok);
    setDiagStatusMessage(
      ok
        ? `Copied ${filteredLogs.length} log entries to clipboard.`
        : 'Could not copy logs to clipboard.'
    );
    if (diagCopyTimerRef.current !== null) {
      window.clearTimeout(diagCopyTimerRef.current);
    }
    diagCopyTimerRef.current = window.setTimeout(() => {
      setDiagCopied(false);
    }, 1800);
  }, [filteredLogs]);

  const handleExportLogs = useCallback(async () => {
    const res = await exportLogsToTxt(filteredLogs);
    if (res.canceled) return;
    if (res.ok) {
      setDiagStatusMessage(res.path ? `Exported log to ${res.path}` : 'Exported diagnostics log (.txt).');
    } else {
      setDiagStatusMessage('Failed to export diagnostics log.');
    }
  }, [filteredLogs]);

  const handleOpenLogsFolder = useCallback(async () => {
    const ok = await openLogsFolder();
    if (!ok) {
      setDiagStatusMessage('Log folder is available in the desktop app.');
    }
  }, []);

  const handleClearLogs = useCallback(async () => {
    await clearLogs();
    setLogEntries([]);
    setDiagStatusMessage('Cleared diagnostics log buffer.');
  }, []);

  // External Editors (Photoshop, Lightroom + Custom Editors)
  const externalEditors = useMemo(
    () => normalizeExternalEditors(settings.externalEditors),
    [settings.externalEditors]
  );
  const customEditors: CustomExternalEditor[] = useMemo(
    () => (Array.isArray(settings.customEditors) ? settings.customEditors : []),
    [settings.customEditors]
  );
  const [scanningEditors, setScanningEditors] = useState(false);
  const [browsingEditorId, setBrowsingEditorId] = useState<string | null>(null);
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

  const handleAddCustomEditor = useCallback(() => {
    const newEditor: CustomExternalEditor = {
      id: `custom_ed_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Custom Editor ${customEditors.length + 1}`,
      executablePath: '',
    };
    onUpdateSettings({ customEditors: [...customEditors, newEditor] });
  }, [customEditors, onUpdateSettings]);

  const handleUpdateCustomEditor = useCallback(
    (id: string, patch: Partial<CustomExternalEditor>) => {
      onUpdateSettings({
        customEditors: customEditors.map((ed) => (ed.id === id ? { ...ed, ...patch } : ed)),
      });
    },
    [customEditors, onUpdateSettings]
  );

  const handleRemoveCustomEditor = useCallback(
    (id: string) => {
      onUpdateSettings({
        customEditors: customEditors.filter((ed) => ed.id !== id),
      });
    },
    [customEditors, onUpdateSettings]
  );

  const handleBrowseCustomEditor = useCallback(
    async (id: string) => {
      setBrowsingEditorId(id);
      setEditorStatusMessage(null);
      try {
        const res = await browseExternalEditor('custom');
        if (res.canceled) return;
        if (res.ok && res.path) {
          handleUpdateCustomEditor(id, { executablePath: res.path });
          setEditorStatusTone('ok');
          setEditorStatusMessage(`Linked custom editor to ${res.path}`);
        } else {
          setEditorStatusTone(res.isWebPreview ? 'info' : 'warn');
          if (res.message) setEditorStatusMessage(res.message);
        }
      } finally {
        setBrowsingEditorId(null);
      }
    },
    [handleUpdateCustomEditor]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (diagCopyTimerRef.current !== null) window.clearTimeout(diagCopyTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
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
          // ignore
        }
      }
      setCopiedThemeId(themeId);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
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

  const handleResetClick = () => {
    if (!confirmingReset) {
      setConfirmingReset(true);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => setConfirmingReset(false), 3500);
      return;
    }
    setConfirmingReset(false);
    onResetSettings();
  };

  const tabs: Array<{
    id: SettingsTabId;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: string;
  }> = [
    { id: 'general', label: 'General & Projects', icon: FolderKanban },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'grid', label: 'Grid & Viewer', icon: Grid },
    { id: 'workflow', label: 'Workflow & Editors', icon: SlidersHorizontal },
    { id: 'export', label: 'Export & Performance', icon: Download },
    { id: 'diagnostics', label: 'Diagnostics', icon: Terminal, badge: 'Beta' },
    { id: 'about', label: 'About', icon: Info },
  ];

  const effectiveProjectsDir =
    (settings.defaultProjectsDir || '').trim() || defaultProjectsDirFallback;

  return (
    <div
      role="dialog"
      aria-label="Studio Settings"
      data-testid="settings-modal"
      onClick={onClose}
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4 st-backdrop-enter"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[min(84vh,780px)] bg-[#141518] border border-neutral-800/80 rounded-2xl flex flex-col overflow-hidden st-modal-enter"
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
                Projects, appearance, viewer defaults, external editors, cache, diagnostics, and app info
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
          {/* Tab Nav with Sliding Active Indicator */}
          <nav
            ref={navRef}
            className="relative sm:w-56 shrink-0 bg-[#0F1012] border-b sm:border-b-0 sm:border-r border-neutral-800/80 p-3 flex sm:flex-col gap-1 overflow-x-auto"
          >
            <SlidingIndicator
              containerRef={navRef}
              activeSelector='[data-active="true"]'
              dependencyKey={activeTab}
              className="rounded-lg bg-[#1B1D21] border border-amber-500/35"
            />
            {tabs.map(({ id, label, icon: Icon, badge }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-active={active ? 'true' : undefined}
                  data-testid={`settings-tab-${id}`}
                  onClick={() => setActiveTab(id)}
                  className={`relative z-10 px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap text-left st-seg-btn cursor-pointer ${
                    active
                      ? 'text-amber-300'
                      : 'text-neutral-400 hover:text-neutral-100 hover:bg-[#1B1D21]/40'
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
            {/* 1. General & Projects */}
            {activeTab === 'general' && (
              <div data-testid="settings-panel-general" className="space-y-5">
                <section
                  data-testid="settings-default-projects-dir"
                  className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-2.5"
                >
                  <div>
                    <div className="text-xs font-semibold text-neutral-100">
                      Default Projects Folder
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">
                      New projects automatically save as <span className="font-mono">.lumiraw</span> files inside this central folder in the desktop app.
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      data-testid="settings-default-projects-dir-input"
                      value={settings.defaultProjectsDir || ''}
                      onChange={(e) => onUpdateSettings({ defaultProjectsDir: e.target.value })}
                      placeholder={
                        defaultProjectsDirFallback || 'Documents/LumiRAW Projects (default)'
                      }
                      className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg bg-[#141518] border border-neutral-800 text-xs font-mono text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-[var(--st-accent)]"
                    />
                    <button
                      type="button"
                      data-testid="settings-default-projects-browse-btn"
                      onClick={async () => {
                        const native = getLumiNative();
                        if (native?.fs?.pickDirectory) {
                          const picked = await native.fs.pickDirectory(
                            effectiveProjectsDir || undefined
                          );
                          if (picked) onUpdateSettings({ defaultProjectsDir: picked });
                        } else {
                          setGeneralStatusMsg('Folder browsing is available in the desktop app.');
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-xs font-medium text-neutral-200 flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Browse</span>
                    </button>
                    <button
                      type="button"
                      data-testid="settings-default-projects-open-btn"
                      onClick={async () => {
                        const native = getLumiNative();
                        if (!native?.openFolderInExplorer) {
                          setGeneralStatusMsg('Opening folders in Explorer is available in the desktop app.');
                          return;
                        }
                        if (!effectiveProjectsDir) {
                          setGeneralStatusMsg('Choose a Default Projects Folder first.');
                          return;
                        }
                        const ok = await native.openFolderInExplorer(effectiveProjectsDir);
                        if (!ok) {
                          setGeneralStatusMsg('Could not open the projects folder (verify it exists on disk).');
                        } else {
                          setGeneralStatusMsg(null);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-xs font-medium text-neutral-200 flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-neutral-300" />
                      <span>Open Folder</span>
                    </button>
                    {settings.defaultProjectsDir && (
                      <button
                        type="button"
                        data-testid="settings-default-projects-reset-btn"
                        onClick={() => onUpdateSettings({ defaultProjectsDir: '' })}
                        className="h-8 px-2.5 rounded-lg bg-transparent hover:bg-[#1B1D21] border border-neutral-800 text-[11px] text-neutral-400 hover:text-neutral-200 transition-colors shrink-0 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  {generalStatusMsg && (
                    <div className="text-[11px] text-amber-300/90">{generalStatusMsg}</div>
                  )}
                </section>

                <section className="space-y-1">
                  <ToggleRow
                    label="Auto-save .lumiraw project"
                    description="Automatically save catalog changes, tags, ratings, and selections to your active .lumiraw project file."
                    checked={settings.autoSaveProject !== false}
                    onChange={(v) => onUpdateSettings({ autoSaveProject: v })}
                  />
                  <ToggleRow
                    label="Discover subfolders on import"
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
                </section>

                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 px-4 py-2 space-y-1">
                  <div className="pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-neutral-500">
                    Auto-Updates
                  </div>
                  <ToggleRow
                    label="Check for updates on launch"
                    description="Silently check GitHub Releases for newer LumiRaw versions when the desktop app starts."
                    checked={settings.autoCheckUpdatesOnLaunch !== false}
                    onChange={(v) => onUpdateSettings({ autoCheckUpdatesOnLaunch: v })}
                  />
                  <ToggleRow
                    label="Silent install on restart"
                    description="Automatically apply downloaded NSIS updates silently when closing or restarting LumiRaw."
                    checked={settings.silentInstallUpdatesOnRestart !== false}
                    onChange={(v) => {
                      onUpdateSettings({ silentInstallUpdatesOnRestart: v });
                      void getLumiNative()?.updater?.setAutoInstallOnQuit?.(v);
                    }}
                    noBorder
                  />
                </section>
              </div>
            )}

            {/* 2. Appearance */}
            {activeTab === 'appearance' && (
              <div data-testid="settings-panel-appearance" className="space-y-6">
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 px-4 py-1">
                  <ToggleRow
                    label="Enable smooth UI animations"
                    description="Sliding tab indicators, smooth panel collapse, and subtle modal/menu entrances. Turn off to disable all transitions instantly."
                    checked={settings.enableUiAnimations !== false}
                    onChange={(v) => onUpdateSettings({ enableUiAnimations: v })}
                    testId="settings-toggle-ui-animations"
                    noBorder
                  />
                </section>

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
                                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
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
                            <div className="text-xs font-semibold text-neutral-100">{preset.name}</div>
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
                                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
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
                            <div className="text-xs font-semibold text-neutral-100">{preset.name}</div>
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
                                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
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
                      className="rounded-xl border border-neutral-700/80 bg-[#0F1012] p-4 space-y-4 st-modal-enter"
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

                      <div
                        className="rounded-lg border border-neutral-800 p-3 flex flex-wrap items-center justify-between gap-3"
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

            {/* 3. Grid & Viewer */}
            {activeTab === 'grid' && (
              <div data-testid="settings-panel-grid" className="space-y-4">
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

                <ToggleRow
                  label="Show live EXIF in bottom status bar"
                  description="Display filename, camera, lens focal length, aperture, shutter, ISO, and dimensions while hovering photos."
                  checked={settings.showLiveExifInStatusBar !== false}
                  onChange={(v) => onUpdateSettings({ showLiveExifInStatusBar: v })}
                  testId="settings-toggle-status-exif"
                  noBorder
                />
              </div>
            )}

            {/* 4. Workflow & Editors */}
            {activeTab === 'workflow' && (
              <div data-testid="settings-panel-workflow" className="space-y-5">
                <section className="space-y-1">
                  <ToggleRow
                    label="Auto-Advance after tagging"
                    description="Move automatically to the next photo after assigning a tag via quick keys."
                    checked={settings.defaultAutoAdvance}
                    onChange={(v) => onUpdateSettings({ defaultAutoAdvance: v })}
                  />
                  <ToggleRow
                    label="Include subfolders by default"
                    description="Automatically include nested subfolders when clicking a folder node in the Folders tree."
                    checked={settings.defaultIncludeSubfolders !== false}
                    onChange={(v) => onUpdateSettings({ defaultIncludeSubfolders: v })}
                  />
                </section>

                {/* External Photo Editors */}
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-xs font-semibold text-neutral-100">
                        External Photo Editors
                      </h3>
                      <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                        Link Adobe Photoshop, Adobe Lightroom, or custom desktop editors so you can open selected photos or folders directly from right-click menus.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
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
                      <button
                        type="button"
                        data-testid="editors-add-custom-btn"
                        onClick={handleAddCustomEditor}
                        className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Custom Editor</span>
                      </button>
                    </div>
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
                        ? 'Used for "Open in Photoshop" and "Open in Camera Raw Filter" from photo and folder menus.'
                        : 'Used for "Open in Lightroom" from Catalog, Loupe, Fullscreen, and Folder menus.';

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

                  {/* User-added Custom External Editors */}
                  {customEditors.map((ce) => (
                    <div
                      key={ce.id}
                      data-testid={`custom-editor-card-${ce.id}`}
                      className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          value={ce.name}
                          onChange={(e) => handleUpdateCustomEditor(ce.id, { name: e.target.value })}
                          placeholder="Editor name (e.g. Capture One, Affinity Photo)"
                          aria-label="Custom editor name"
                          className="h-7 px-2.5 rounded-md bg-[#141518] border border-neutral-700/80 text-xs font-semibold text-neutral-100 w-56 focus:outline-none focus:border-amber-500/70"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleBrowseCustomEditor(ce.id)}
                            disabled={browsingEditorId === ce.id}
                            className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <FolderOpen className="w-3 h-3 text-amber-400" />
                            <span>{browsingEditorId === ce.id ? 'Opening...' : 'Browse'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomEditor(ce.id)}
                            aria-label={`Remove ${ce.name}`}
                            className="h-7 px-2 rounded-md bg-[#1B1D21] hover:bg-rose-500/15 border border-neutral-700/80 hover:border-rose-500/40 text-[11px] text-neutral-400 hover:text-rose-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={ce.executablePath}
                        onChange={(e) =>
                          handleUpdateCustomEditor(ce.id, { executablePath: e.target.value })
                        }
                        placeholder="Path to editor executable (.exe)"
                        aria-label={`${ce.name} executable path`}
                        className="w-full h-8 px-3 rounded-lg bg-[#141518] border border-neutral-700/80 font-mono text-[11px] text-neutral-200 placeholder:text-neutral-600 focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                  ))}
                </section>
              </div>
            )}

            {/* 5. Export & Performance */}
            {activeTab === 'export' && (
              <div data-testid="settings-panel-export" className="space-y-5">
                <section className="space-y-1">
                  <ToggleRow
                    label="Remember last export directories"
                    description="Reopen the file manager directly inside your previously selected output folder for Organizer, Contact Sheets, RAW Converter, and Quick Export."
                    checked={settings.rememberExportDirectories}
                    onChange={(v) => onUpdateSettings({ rememberExportDirectories: v })}
                  />
                  <div className="flex items-center justify-between gap-4 py-3 border-b border-neutral-800/60">
                    <div>
                      <div className="text-xs font-semibold text-neutral-100">
                        Quick Export (Ctrl+E) for RAW+JPG Pairs
                      </div>
                      <div className="text-[11px] text-neutral-500 mt-0.5">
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
                </section>

                {/* RAW Engine & Cache Card */}
                <section
                  data-testid="settings-raw-engine-cache-card"
                  className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-4"
                >
                  <div>
                    <h3 className="text-xs font-semibold text-neutral-100">RAW Engine &amp; Cache</h3>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      Control embedded RAW preview concurrency and reclaim memory/disk used by cached thumbnails.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 py-2 border-y border-neutral-800/60">
                    <div>
                      <div className="text-xs font-medium text-neutral-200">
                        Preview Extraction Concurrency
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Lower values reduce RAM usage on very large RAW folders.
                      </div>
                    </div>
                    <div
                      role="group"
                      aria-label="Preview Extraction Concurrency"
                      className="flex items-center gap-1 p-0.5 rounded-lg bg-[#141518] border border-neutral-800"
                    >
                      {(['auto', 2, 4] as const).map((opt) => {
                        const active = (settings.rawPreviewConcurrency ?? 'auto') === opt;
                        return (
                          <button
                            key={String(opt)}
                            type="button"
                            data-testid={`settings-concurrency-${opt}`}
                            onClick={() => onUpdateSettings({ rawPreviewConcurrency: opt })}
                            className={`h-7 px-3 rounded-md text-[11px] font-medium st-seg-btn cursor-pointer ${
                              active
                                ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                                : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                            }`}
                          >
                            {opt === 'auto' ? 'Auto' : String(opt)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-neutral-200">Thumbnail &amp; Preview Cache</div>
                      <div
                        data-testid="settings-cache-size-readout"
                        className="text-[11px] font-mono tabular-nums text-neutral-400 mt-0.5"
                      >
                        {cacheBytes !== null
                          ? `${formatBytes(cacheBytes)} disk cache · ${cacheEntries} in-memory entries`
                          : `${cacheEntries} in-memory preview entries`}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-clear-cache-btn"
                      disabled={clearingCache}
                      onClick={() => void handleClearThumbnailCache()}
                      className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-neutral-300" />
                      <span>{clearingCache ? 'Clearing…' : 'Clear Thumbnail Cache'}</span>
                    </button>
                  </div>

                  {cacheStatusMsg && (
                    <div className="text-[11px] text-emerald-300">{cacheStatusMsg}</div>
                  )}
                </section>
              </div>
            )}

            {/* 6. Diagnostics (intact) */}
            {activeTab === 'diagnostics' && (
              <div
                data-testid="settings-panel-diagnostics"
                className="flex flex-col gap-3 h-full min-h-[380px]"
              >
                <section
                  data-testid="settings-updater-card"
                  className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-3.5 shrink-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold text-neutral-100">App Updates</h3>
                        <span
                          data-testid="settings-app-version"
                          className="px-1.5 py-0.5 rounded bg-[#1B1D21] border border-neutral-700/70 text-[10px] font-mono tabular-nums text-neutral-300"
                        >
                          v{appVersion}
                        </span>
                      </div>
                      <p
                        data-testid="settings-update-message"
                        className="text-[11px] text-neutral-400 mt-1 leading-snug"
                      >
                        {updateStatus?.message ||
                          'Checks GitHub Releases (haniscript-cmd/LumiRAW) for newer NSIS installers.'}
                      </p>
                      {updateStatus?.state === 'downloading' && (
                        <div className="mt-2 h-1.5 w-full max-w-xs rounded-full bg-neutral-800 overflow-hidden">
                          <div
                            className="h-full bg-amber-400 transition-all duration-150"
                            style={{ width: `${Math.max(2, updateStatus.progressPercent || 0)}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {updateStatus?.state === 'available' && onDownloadUpdate && (
                        <button
                          type="button"
                          data-testid="settings-download-update-btn"
                          onClick={onDownloadUpdate}
                          className="h-7 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download v{updateStatus.version}</span>
                        </button>
                      )}
                      {updateStatus?.state === 'downloaded' && onInstallUpdate && (
                        <button
                          type="button"
                          data-testid="settings-install-update-btn"
                          onClick={onInstallUpdate}
                          className="h-7 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Restart &amp; Install</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="settings-check-updates-btn"
                        disabled={updateStatus?.state === 'checking' || updateStatus?.state === 'downloading'}
                        onClick={onCheckForUpdates}
                        className="h-7 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 disabled:opacity-60 border border-neutral-700/80 text-[11px] font-medium text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${updateStatus?.state === 'checking' ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {updateStatus?.state === 'checking' ? 'Checking…' : 'Check for Updates'}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>

                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-3.5 space-y-3 shrink-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold text-neutral-100">
                          Diagnostics &amp; Debug Log
                        </h3>
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Beta
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                        Bounded in-memory buffer (last 800 entries) plus rolling desktop file log for imports, RAW previews, window state, drag-and-drop, clipboard, and errors. Shortcut:{' '}
                        <span className="font-mono text-neutral-300">Ctrl+Shift+D</span>.
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-[#1B1D21] border border-neutral-700/70 text-[10.5px] font-mono tabular-nums text-neutral-300 shrink-0">
                      {filteredLogs.length} / {logEntries.length}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="diagnostics-copy-btn"
                      onClick={handleCopyAllLogs}
                      className="h-7 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {diagCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{diagCopied ? 'Copied' : 'Copy All Logs'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="diagnostics-export-btn"
                      onClick={handleExportLogs}
                      className="h-7 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] font-medium text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-neutral-300" />
                      <span>Export .txt</span>
                    </button>
                    <button
                      type="button"
                      data-testid="diagnostics-open-folder-btn"
                      onClick={handleOpenLogsFolder}
                      className="h-7 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] font-medium text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-neutral-300" />
                      <span>Open Log Folder</span>
                    </button>
                    <button
                      type="button"
                      data-testid="diagnostics-clear-btn"
                      onClick={handleClearLogs}
                      className="h-7 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-800/70">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        data-testid="diagnostics-filter-all"
                        onClick={() => setLogCategoryFilter('all')}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                          logCategoryFilter === 'all'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            : 'bg-[#1B1D21] text-neutral-400 hover:text-neutral-100 border border-neutral-800'
                        }`}
                      >
                        All
                      </button>
                      {DEBUG_LOG_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          data-testid={`diagnostics-filter-${cat}`}
                          onClick={() => setLogCategoryFilter(cat)}
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium capitalize transition-colors cursor-pointer ${
                            logCategoryFilter === cat
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              : 'bg-[#1B1D21] text-neutral-400 hover:text-neutral-100 border border-neutral-800'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                    <div className="relative w-full sm:w-44">
                      <Search className="w-3 h-3 text-neutral-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        data-testid="diagnostics-search-input"
                        value={diagSearchQuery}
                        onChange={(e) => setDiagSearchQuery(e.target.value)}
                        placeholder="Search logs..."
                        className="w-full h-6.5 pl-7 pr-2 rounded-md bg-[#1B1D21] border border-neutral-700/80 text-[10.5px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                  </div>

                  {diagStatusMessage && (
                    <div className="text-[10.5px] text-amber-300/90 leading-snug">
                      {diagStatusMessage}
                    </div>
                  )}
                </section>

                <div
                  ref={diagListRef}
                  data-testid="diagnostics-log-list"
                  className="flex-1 min-h-[220px] max-h-[380px] overflow-y-auto rounded-xl bg-[#0B0C0E] border border-neutral-800/90 p-2 font-mono text-[10.5px] leading-relaxed"
                >
                  {filteredLogs.length === 0 ? (
                    <div className="h-full min-h-[140px] flex items-center justify-center text-neutral-500 text-[11px]">
                      No diagnostic entries match the current filter.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {filteredLogs
                        .slice()
                        .reverse()
                        .map((entry) => {
                          const levelBadge =
                            entry.level === 'error'
                              ? 'text-rose-300 bg-rose-500/15 border-rose-500/35'
                              : entry.level === 'warn'
                              ? 'text-amber-300 bg-amber-500/15 border-amber-500/35'
                              : entry.level === 'debug'
                              ? 'text-neutral-400 bg-neutral-700/30 border-neutral-700/60'
                              : 'text-sky-300 bg-sky-500/15 border-sky-500/30';
                          const tsLabel = new Date(entry.ts).toISOString().slice(11, 23);
                          return (
                            <div
                              key={entry.id}
                              title={formatLogLine(entry)}
                              className="px-2 py-1 rounded-md bg-[#121316] border border-neutral-800/60 hover:border-neutral-700/80 break-words"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-neutral-500 tabular-nums shrink-0">{tsLabel}</span>
                                <span className="px-1 rounded text-[9px] font-semibold bg-neutral-800 text-neutral-300 border border-neutral-700/70 shrink-0">
                                  {entry.source}
                                </span>
                                <span
                                  className={`px-1 rounded text-[9px] font-semibold uppercase border shrink-0 ${levelBadge}`}
                                >
                                  {entry.level}
                                </span>
                                <span className="px-1 rounded text-[9px] uppercase bg-neutral-900 text-neutral-400 border border-neutral-800 shrink-0">
                                  {entry.category}
                                </span>
                                <span className="text-neutral-100 min-w-0 flex-1">{entry.message}</span>
                              </div>
                              {entry.detail && (
                                <div className="text-neutral-400 mt-0.5 pl-1 border-l border-neutral-700/70 text-[10px] whitespace-pre-wrap break-all">
                                  {entry.detail}
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 7. About */}
            {activeTab === 'about' && (
              <div data-testid="settings-panel-about" className="space-y-5">
                <section className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-5 space-y-3">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-xl bg-[#0F1012] flex items-center justify-center shrink-0">
                      <LumiLogo framed className="w-12 h-12 text-[var(--st-accent)]" title="LumiRaw" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xl font-brand text-white tracking-tight">LumiRaw</h3>
                        <span
                          data-testid="about-version-badge"
                          className="px-2 py-0.5 rounded bg-[#1B1D21] border border-neutral-700/80 font-mono text-[11px] tabular-nums text-neutral-200"
                        >
                          v{appVersion}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-400 mt-0.5 leading-relaxed">
                        A fast, local-first desktop RAW photo culling, tagging, contact sheet, and batch conversion studio built for photographers.
                      </p>
                    </div>
                  </div>
                </section>

                {/* Creator & Links Card */}
                <section
                  data-testid="about-creator-card"
                  className="rounded-xl bg-[#0F1012] border border-neutral-800/80 p-4 space-y-3.5"
                >
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-500">
                    Creator &amp; Links
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-neutral-800/60">
                      <span className="text-neutral-400">Designed &amp; Built by</span>
                      <span className="font-semibold text-neutral-100">Hani Asef</span>
                    </div>

                    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-neutral-800/60">
                      <span className="text-neutral-400">Open Source (GitHub)</span>
                      <button
                        type="button"
                        data-testid="about-github-link"
                        onClick={() => void openExternalUrl(GITHUB_REPO_URL)}
                        className="font-mono text-[11px] text-[var(--st-accent-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>haniscript-cmd/LumiRAW</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-3 py-1.5">
                      <span className="text-neutral-400">Contact on Telegram</span>
                      <button
                        type="button"
                        data-testid="about-telegram-link"
                        onClick={() => void openExternalUrl(TELEGRAM_URL)}
                        className="font-mono text-[11px] text-[var(--st-accent-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>@Haniasef</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="about-report-issue-btn"
                      onClick={() => void openExternalUrl(GITHUB_ISSUES_URL)}
                      className="h-8 px-3.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-neutral-300" />
                      <span>Report an Issue</span>
                    </button>
                    {onCheckForUpdates && (
                      <button
                        type="button"
                        data-testid="about-check-updates-btn"
                        disabled={updateStatus?.state === 'checking' || updateStatus?.state === 'downloading'}
                        onClick={() => onCheckForUpdates()}
                        className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-neutral-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${updateStatus?.state === 'checking' ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {updateStatus?.state === 'checking' ? 'Checking…' : 'Check for Updates'}
                        </span>
                      </button>
                    )}
                  </div>

                  {updateStatus?.message && (
                    <div className="text-[11px] text-neutral-400">{updateStatus.message}</div>
                  )}
                </section>

                {/* Credits / Tech Stack Footer */}
                <div className="px-1 pt-1 text-[11px] text-neutral-500 flex flex-wrap items-center justify-between gap-2">
                  <span>Powered by Electron, React, and LibRaw.</span>
                  <span className="font-mono text-[10.5px]">MIT / Open Source</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-testid="settings-reset-defaults-btn"
              onClick={handleResetClick}
              className={`h-8 px-3 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                confirmingReset
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-200 font-semibold'
                  : 'bg-[#1B1D21] hover:bg-neutral-800 border-neutral-700/80 text-neutral-300'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{confirmingReset ? 'Confirm Reset' : 'Reset Defaults'}</span>
            </button>
            <span className="hidden sm:inline font-mono text-[10.5px] text-neutral-500 tabular-nums">
              LumiRaw v{appVersion}
            </span>
          </div>
          <div className="flex items-center gap-2">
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
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  testId?: string;
  noBorder?: boolean;
}> = ({ label, description, checked, onChange, testId, noBorder }) => (
  <div
    className={`flex items-start justify-between gap-4 py-2.5 ${
      noBorder ? '' : 'border-b border-neutral-800/60'
    }`}
  >
    <div className="min-w-0">
      <div className="text-xs font-semibold text-neutral-100">{label}</div>
      <div className="text-[11px] text-neutral-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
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
