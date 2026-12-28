import React, { useEffect, useState } from 'react';
import {
  Aperture,
  Camera,
  Check,
  Clock,
  Eye,
  EyeOff,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Mountain,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ProjectSource, StudioProject } from '../types/studio';
import { CATEGORY_COLOR_PALETTE } from '../utils/cullingLogic';
import { formatLastSavedLabel } from '../utils/projectFile';
import { getLumiNative } from '../utils/nativeBridge';

export const PROJECT_ICON_OPTIONS = [
  { id: 'folder', label: 'Folder', Icon: Folder },
  { id: 'camera', label: 'Camera', Icon: Camera },
  { id: 'aperture', label: 'Aperture', Icon: Aperture },
  { id: 'film', label: 'Film', Icon: Film },
  { id: 'image', label: 'Photo', Icon: ImageIcon },
  { id: 'mountain', label: 'Landscape', Icon: Mountain },
  { id: 'sparkles', label: 'Editorial', Icon: Sparkles },
  { id: 'layers', label: 'Collection', Icon: Layers },
] as const;

export function renderProjectIcon(iconId: string | undefined, className = 'w-3.5 h-3.5') {
  const found = PROJECT_ICON_OPTIONS.find((opt) => opt.id === iconId);
  const IconComp = found ? found.Icon : Folder;
  return <IconComp className={className} />;
}

export interface ProjectModalValues {
  name: string;
  description: string;
  color: string;
  icon: string;
  sourceDir: string;
  saveDir: string;
}

interface ProjectModalProps {
  open: boolean;
  mode: 'new' | 'edit';
  project?: StudioProject | null;
  defaultName?: string;
  onClose: () => void;
  onSubmit: (values: ProjectModalValues) => void;
  onSaveNow?: () => void;
  onSaveAs?: () => void;
  onAddFolderSource?: () => void;
  onAddFilesSource?: () => void;
  onToggleSource?: (sourceId: string) => void;
  onRemoveSource?: (sourceId: string) => void;
}

type EditTab = 'general' | 'sources';

export const ProjectModal: React.FC<ProjectModalProps> = ({
  open,
  mode,
  project,
  defaultName = 'New Project',
  onClose,
  onSubmit,
  onSaveNow,
  onSaveAs,
  onAddFolderSource,
  onAddFilesSource,
  onToggleSource,
  onRemoveSource,
}) => {
  const [activeTab, setActiveTab] = useState<EditTab>('general');
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<string>(CATEGORY_COLOR_PALETTE[0]);
  const [icon, setIcon] = useState<string>('camera');
  const [sourceDir, setSourceDir] = useState('');
  const [saveDir, setSaveDir] = useState('');
  const [saveDirEditedManually, setSaveDirEditedManually] = useState(false);

  useEffect(() => {
    if (!open) return;
    setActiveTab('general');
    if (mode === 'edit' && project) {
      setName(project.name || '');
      setDescription(project.description || '');
      setColor(project.color || CATEGORY_COLOR_PALETTE[0]);
      setIcon(project.icon || 'folder');
      setSourceDir('');
      setSaveDir(project.saveDir || '');
      setSaveDirEditedManually(Boolean(project.saveDir));
    } else {
      setName(defaultName);
      setDescription('');
      setColor(CATEGORY_COLOR_PALETTE[0]);
      setIcon('camera');
      setSourceDir('');
      setSaveDir('');
      setSaveDirEditedManually(false);
    }
  }, [open, mode, project, defaultName]);

  if (!open) return null;

  const isElectron = Boolean(getLumiNative());
  const sources: ProjectSource[] = project?.sources || [];

  const handleBrowseSourceDir = async () => {
    const native = getLumiNative();
    if (native) {
      const picked = await native.fs.pickDirectory(sourceDir || saveDir || undefined);
      if (picked) {
        setSourceDir(picked);
        if (!saveDirEditedManually) {
          setSaveDir(picked);
        }
      }
      return;
    }
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<{ name: string }> })
      .showDirectoryPicker;
    if (typeof picker === 'function') {
      try {
        const handle = await picker();
        if (handle?.name) {
          setSourceDir(handle.name);
          if (!saveDirEditedManually) {
            setSaveDir(handle.name);
          }
        }
      } catch {
        // Cancelled
      }
    }
  };

  const handleBrowseSaveDir = async () => {
    const native = getLumiNative();
    if (native) {
      const picked = await native.fs.pickDirectory(saveDir || sourceDir || undefined);
      if (picked) {
        setSaveDir(picked);
        setSaveDirEditedManually(true);
      }
      return;
    }
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<{ name: string }> })
      .showDirectoryPicker;
    if (typeof picker === 'function') {
      try {
        const handle = await picker();
        if (handle?.name) {
          setSaveDir(handle.name);
          setSaveDirEditedManually(true);
        }
      } catch {
        // Cancelled
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const trimmedSource = sourceDir.trim();
    const trimmedSave = saveDir.trim() || trimmedSource;
    onSubmit({
      name: trimmed,
      description: description.trim(),
      color,
      icon,
      sourceDir: trimmedSource,
      saveDir: trimmedSave,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label={mode === 'edit' ? 'Edit Project' : 'New Project'}
      data-testid="project-modal"
      className="fixed inset-0 z-[140] bg-black/75 flex items-center justify-center p-4 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${
          mode === 'edit' ? 'max-w-[740px] h-[540px]' : 'max-w-[520px]'
        } max-h-[88vh] rounded-2xl bg-[#141518] border border-neutral-800/80 shadow-2xl overflow-hidden flex flex-col`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center border border-white/15 shrink-0"
              style={{ backgroundColor: `${color}22`, color }}
            >
              {renderProjectIcon(icon, 'w-4 h-4')}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {mode === 'edit' ? `Project Settings — ${project?.name || 'Project'}` : 'New Project'}
              </h2>
              <p className="text-[11px] text-neutral-400 truncate">
                {mode === 'edit'
                  ? `Format: .lumiraw · ${project?.isDirty ? 'Unsaved changes' : `Last saved ${formatLastSavedLabel(project?.lastSavedAt)}`}`
                  : 'Configure project details, color badge, and .lumiraw save location'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Project Modal"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {mode === 'edit' && (
            <aside className="w-[180px] shrink-0 bg-[#0F1012] border-r border-neutral-800/80 p-2.5 flex flex-col gap-1">
              <button
                type="button"
                data-testid="project-modal-tab-general"
                onClick={() => setActiveTab('general')}
                className={`w-full px-3 py-2 rounded-lg text-left text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                  activeTab === 'general'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                    : 'text-neutral-400 hover:text-neutral-200 hover:bg-[#1B1D21]/60 border border-transparent'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>General</span>
              </button>
              <button
                type="button"
                data-testid="project-modal-tab-sources"
                onClick={() => setActiveTab('sources')}
                className={`w-full px-3 py-2 rounded-lg text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  activeTab === 'sources'
                    ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                    : 'text-neutral-400 hover:text-neutral-200 hover:bg-[#1B1D21]/60 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>Sources</span>
                </span>
                <span className="text-[10px] font-mono text-neutral-500 tabular-nums">
                  {sources.length}
                </span>
              </button>

              <div className="mt-auto pt-3 border-t border-neutral-800/80 space-y-1.5">
                <div className="px-2 flex items-center gap-1.5 text-[10px] text-neutral-500">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {project?.isDirty ? 'Modified' : formatLastSavedLabel(project?.lastSavedAt)}
                  </span>
                </div>
                {onSaveNow && (
                  <button
                    type="button"
                    data-testid="project-modal-save-now"
                    onClick={onSaveNow}
                    className="w-full h-8 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-neutral-200 text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save Now</span>
                  </button>
                )}
                {onSaveAs && (
                  <button
                    type="button"
                    onClick={onSaveAs}
                    className="w-full h-7 px-2.5 rounded-lg bg-transparent hover:bg-[#1B1D21] text-neutral-400 hover:text-neutral-200 text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    Save As (.lumiraw)…
                  </button>
                )}
              </div>
            </aside>
          )}

          {/* Content pane */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {(mode === 'new' || activeTab === 'general') && (
              <>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-neutral-300">
                    Project Title
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    data-testid="project-modal-name-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Autumn Portrait Session"
                    className="w-full h-9 px-3 rounded-lg bg-[#0F1012] border border-neutral-800 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-[var(--st-accent)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-neutral-300">
                    Description <span className="text-neutral-500 font-normal">(optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    data-testid="project-modal-desc-input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Client notes, shoot location, or culling goals..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0F1012] border border-neutral-800 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-[var(--st-accent)] resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-medium text-neutral-300">
                      Color Badge
                    </label>
                    <div className="flex items-center flex-wrap gap-1.5">
                      <input
                        type="color"
                        aria-label="Custom project color"
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        className="w-7 h-7 rounded-md bg-[#0F1012] border border-neutral-700/80 cursor-pointer p-0.5 shrink-0"
                      />
                      {CATEGORY_COLOR_PALETTE.slice(0, 7).map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => setColor(swatch)}
                          aria-label={`Color ${swatch}`}
                          className={`w-6 h-6 rounded-md border transition-transform cursor-pointer ${
                            color === swatch
                              ? 'border-white scale-110 ring-1 ring-white/40'
                              : 'border-neutral-700/70 opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: swatch }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-medium text-neutral-300">
                      Icon
                    </label>
                    <div className="flex items-center flex-wrap gap-1">
                      {PROJECT_ICON_OPTIONS.map(({ id, label, Icon }) => {
                        const active = icon === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setIcon(id)}
                            title={label}
                            aria-label={`Icon ${label}`}
                            className={`w-7 h-7 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1B1D21] border-[var(--st-accent)] text-white'
                                : 'bg-[#0F1012] border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:border-neutral-700'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {mode === 'new' && (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-medium text-neutral-300">
                      Source Folder <span className="text-neutral-500 font-normal">(auto-imports photos)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        data-testid="project-modal-source-dir-input"
                        value={sourceDir}
                        onChange={(e) => {
                          const next = e.target.value;
                          setSourceDir(next);
                          if (!saveDirEditedManually) setSaveDir(next);
                        }}
                        placeholder={
                          isElectron
                            ? 'Select photo folder to scan & import...'
                            : 'Optional source folder label'
                        }
                        className="flex-1 h-9 px-3 rounded-lg bg-[#0F1012] border border-neutral-800 text-xs font-mono text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-[var(--st-accent)]"
                      />
                      <button
                        type="button"
                        data-testid="project-modal-browse-source-btn"
                        onClick={handleBrowseSourceDir}
                        className="h-9 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-xs font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Browse</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-neutral-300">
                    Project Save Location{' '}
                    {mode === 'new' && !saveDirEditedManually && sourceDir && (
                      <span className="text-neutral-500 font-normal">(defaults to Source Folder)</span>
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      data-testid="project-modal-save-dir-input"
                      value={saveDir}
                      onChange={(e) => {
                        setSaveDir(e.target.value);
                        setSaveDirEditedManually(true);
                      }}
                      placeholder={
                        isElectron
                          ? 'Choose folder for .lumiraw project file...'
                          : 'Optional folder label (saves via browser download)'
                      }
                      className="flex-1 h-9 px-3 rounded-lg bg-[#0F1012] border border-neutral-800 text-xs font-mono text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-[var(--st-accent)]"
                    />
                    <button
                      type="button"
                      data-testid="project-modal-browse-save-btn"
                      onClick={handleBrowseSaveDir}
                      className="h-9 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-xs font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Browse</span>
                    </button>
                  </div>
                  {mode === 'edit' && project?.projectFilePath && (
                    <p className="text-[10px] font-mono text-neutral-500 truncate">
                      File: {project.projectFilePath}
                    </p>
                  )}
                </div>
              </>
            )}

            {mode === 'edit' && activeTab === 'sources' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-white">Input Sources</h3>
                    <p className="text-[11px] text-neutral-400">
                      Manage folders and photo batches linked to this project
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onAddFolderSource && (
                      <button
                        type="button"
                        onClick={onAddFolderSource}
                        className="h-8 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Add Folder</span>
                      </button>
                    )}
                    {onAddFilesSource && (
                      <button
                        type="button"
                        onClick={onAddFilesSource}
                        className="h-8 px-2.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Add Files</span>
                      </button>
                    )}
                  </div>
                </div>

                {sources.length === 0 ? (
                  <div className="py-10 rounded-xl border border-dashed border-neutral-800 bg-[#0F1012]/60 text-center space-y-1">
                    <p className="text-xs text-neutral-400">No sources linked yet.</p>
                    <p className="text-[11px] text-neutral-500">
                      Add a folder or drag RAW/JPEG files into the workspace.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {sources.map((src) => (
                      <div
                        key={src.id}
                        className="px-3 py-2.5 rounded-xl bg-[#0F1012] border border-neutral-800/90 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Folder className="w-4 h-4 text-neutral-400 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-neutral-200 truncate">
                              {src.name}
                            </p>
                            <p className="text-[10px] text-neutral-500 font-mono tabular-nums">
                              {src.photoCount} photos · {src.kind}
                              {src.relativePath ? ` · ${src.relativePath}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {onToggleSource && (
                            <button
                              type="button"
                              onClick={() => onToggleSource(src.id)}
                              title={src.enabled ? 'Hide source photos' : 'Show source photos'}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] cursor-pointer"
                            >
                              {src.enabled ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5 text-neutral-600" />
                              )}
                            </button>
                          )}
                          {onRemoveSource && (
                            <button
                              type="button"
                              onClick={() => onRemoveSource(src.id)}
                              title="Remove source"
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-lg bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="project-modal-submit"
            disabled={!name.trim()}
            className="h-8 px-4 rounded-lg bg-[var(--st-accent)] hover:brightness-110 disabled:opacity-40 text-neutral-950 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>{mode === 'edit' ? 'Save Changes' : 'Create Project'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
