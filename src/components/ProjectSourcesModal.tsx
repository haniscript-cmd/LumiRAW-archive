import React, { useEffect, useState } from 'react';
import {
  Check,
  CornerDownRight,
  Edit3,
  Eye,
  EyeOff,
  FileImage,
  FolderOpen,
  FolderPlus,
  Layers,
  RefreshCw,
  Replace,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ProjectSource } from '../types/studio';
import { orderSourcesHierarchically } from '../utils/projectSources';

interface ProjectSourcesModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  sources: ProjectSource[];
  totalPhotoCount: number;
  visiblePhotoCount: number;
  onAddFolderSource: () => void;
  onAddFilesSource: () => void;
  onReplaceWithFolder: () => void;
  onToggleSourceEnabled: (sourceId: string) => void;
  onRenameSource: (sourceId: string, newName: string) => void;
  onResyncSource: (sourceId: string) => void;
  onRemoveSource: (sourceId: string) => void;
}

const ProjectSourcesModalImpl: React.FC<ProjectSourcesModalProps> = ({
  open,
  onClose,
  projectName,
  sources,
  totalPhotoCount,
  visiblePhotoCount,
  onAddFolderSource,
  onAddFilesSource,
  onReplaceWithFolder,
  onToggleSourceEnabled,
  onRenameSource,
  onResyncSource,
  onRemoveSource,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setEditingName('');
      setConfirmRemoveId(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId) {
          e.preventDefault();
          e.stopPropagation();
          setEditingId(null);
        } else if (confirmRemoveId) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmRemoveId(null);
        } else {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, editingId, confirmRemoveId, onClose]);

  if (!open) return null;

  const hiddenCount = totalPhotoCount - visiblePhotoCount;

  const commitRename = (sourceId: string) => {
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameSource(sourceId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  return (
    <div
      role="dialog"
      aria-label="Project Input Sources"
      data-testid="project-sources-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[85vh] bg-[#141518] border border-neutral-800/80 rounded-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">
                  Input Sources · {projectName}
                </h2>
                <span
                  data-testid="project-sources-count-badge"
                  className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 tabular-nums"
                >
                  {sources.length}
                </span>
              </div>
              <p className="text-[11px] text-neutral-400 truncate tabular-nums">
                {visiblePhotoCount} visible / {totalPhotoCount} total photos
                {hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Input Sources"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add Source Action Bar */}
        <div className="px-5 py-2.5 bg-[#141518] border-b border-neutral-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              data-testid="sources-add-folder-btn"
              onClick={onAddFolderSource}
              className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 stroke-[2.25]" />
              <span>Add Folder</span>
            </button>
            <button
              type="button"
              data-testid="sources-add-files-btn"
              onClick={onAddFilesSource}
              className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-100 font-medium text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-neutral-300" />
              <span>Add Files</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="sources-replace-folder-btn"
            onClick={onReplaceWithFolder}
            className="h-8 px-2.5 rounded-lg bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800/80 text-neutral-300 hover:text-white text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Replace className="w-3.5 h-3.5 text-neutral-400" />
            <span>Replace All</span>
          </button>
        </div>

        {/* Source List */}
        <div
          data-testid="project-sources-list"
          className="flex-1 min-h-[200px] max-h-[380px] overflow-y-auto bg-[#0F1012] divide-y divide-neutral-800/60"
        >
          {sources.length === 0 ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center p-8 text-center space-y-2 select-none">
              <FolderOpen className="w-9 h-9 text-neutral-600" />
              <p className="text-sm font-medium text-neutral-300">
                No sources linked to this project
              </p>
              <p className="text-xs text-neutral-500 max-w-md">
                Click <strong className="text-amber-300">Add Folder</strong> or{' '}
                <strong className="text-neutral-200">Add Files</strong> to combine multiple cameras, cards, or shoot folders inside this project.
              </p>
            </div>
          ) : (
            orderSourcesHierarchically(sources).map(({ source: src, depth, childCount }) => {
              const isEditing = editingId === src.id;
              const isConfirmingRemove = confirmRemoveId === src.id;

              return (
                <div
                  key={src.id}
                  data-testid={`project-source-row-${src.id}`}
                  data-enabled={src.enabled ? 'true' : 'false'}
                  data-depth={depth}
                  style={depth > 0 ? { paddingLeft: `${16 + depth * 22}px` } : undefined}
                  className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                    src.enabled ? 'bg-[#141518] hover:bg-[#1B1D21]/60' : 'bg-[#0F1012] opacity-65'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {depth > 0 && (
                      <CornerDownRight className="w-3.5 h-3.5 text-neutral-500 shrink-0 -mr-1.5" />
                    )}
                    <div
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                        src.kind === 'folder'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                          : src.kind === 'sample'
                            ? 'bg-purple-500/10 border-purple-500/30 text-purple-300'
                            : 'bg-[#1B1D21] border-neutral-700/80 text-neutral-300'
                      }`}
                    >
                      {src.kind === 'folder' ? (
                        <FolderOpen className="w-4 h-4" />
                      ) : src.kind === 'sample' ? (
                        <Sparkles className="w-4 h-4" />
                      ) : (
                        <FileImage className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRename(src.id);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            data-testid={`source-rename-input-${src.id}`}
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onBlur={() => commitRename(src.id)}
                            className="h-7 px-2 flex-1 min-w-0 rounded-md bg-[#0F1012] border border-amber-500/70 text-xs text-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            onMouseDown={(e) => e.preventDefault()}
                            className="p-1 rounded-md bg-amber-500 text-neutral-950 hover:bg-amber-400 cursor-pointer"
                            aria-label="Save source name"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            onDoubleClick={() => {
                              setEditingId(src.id);
                              setEditingName(src.name);
                            }}
                            title="Double-click to rename source"
                            className="text-xs font-semibold text-neutral-100 truncate cursor-text"
                          >
                            {src.name}
                          </span>
                          {!src.enabled && (
                            <span className="px-1.5 py-0.5 rounded bg-[#1B1D21] border border-neutral-700/80 text-[10px] text-neutral-400 shrink-0">
                              Hidden
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-neutral-500 tabular-nums">
                        <span>{src.photoCount} photo{src.photoCount === 1 ? '' : 's'}</span>
                        <span>·</span>
                        <span className="capitalize">
                          {depth > 0 ? 'subfolder' : src.kind}
                        </span>
                        {childCount > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-amber-300/90">
                              {childCount} sub{childCount === 1 ? '' : 's'}
                            </span>
                          </>
                        )}
                        {src.dirHandle && (
                          <>
                            <span>·</span>
                            <span className="text-emerald-400/90">linked</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    {isConfirmingRemove ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid={`source-confirm-remove-${src.id}`}
                          onClick={() => {
                            onRemoveSource(src.id);
                            setConfirmRemoveId(null);
                          }}
                          className="h-7 px-2 rounded-md bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="h-7 px-2 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-300 text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid={`source-toggle-${src.id}`}
                          onClick={() => onToggleSourceEnabled(src.id)}
                          title={
                            childCount > 0
                              ? src.enabled
                                ? 'Hide parent & all child subfolders (keeps tags)'
                                : 'Show parent & all child subfolders'
                              : src.enabled
                                ? 'Hide this source independently (keeps tags)'
                                : 'Show this source independently'
                          }
                          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                            src.enabled
                              ? 'bg-[#0F1012] border-neutral-800/80 text-emerald-400 hover:bg-[#1B1D21]'
                              : 'bg-[#0F1012] border-neutral-800/80 text-neutral-500 hover:text-neutral-200 hover:bg-[#1B1D21]'
                          }`}
                        >
                          {src.enabled ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          data-testid={`source-edit-${src.id}`}
                          onClick={() => {
                            setEditingId(src.id);
                            setEditingName(src.name);
                          }}
                          title="Rename source"
                          className="p-1.5 rounded-md bg-[#0F1012] border border-neutral-800/80 text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        {src.kind === 'folder' && (
                          <button
                            type="button"
                            data-testid={`source-resync-${src.id}`}
                            onClick={() => onResyncSource(src.id)}
                            title="Resync folder (keeps existing tags & ratings)"
                            className="p-1.5 rounded-md bg-[#0F1012] border border-neutral-800/80 text-amber-300 hover:text-amber-200 hover:bg-[#1B1D21] transition-colors cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`source-remove-${src.id}`}
                          onClick={() => setConfirmRemoveId(src.id)}
                          title="Remove source and its photos from this project"
                          className="p-1.5 rounded-md bg-[#0F1012] border border-neutral-800/80 text-neutral-400 hover:text-rose-300 hover:border-rose-500/40 hover:bg-rose-500/15 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-neutral-500">
            Double-click any source name to rename · Hiding keeps all tags &amp; ratings intact
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-100 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export const ProjectSourcesModal = React.memo(ProjectSourcesModalImpl);
ProjectSourcesModal.displayName = 'ProjectSourcesModal';
