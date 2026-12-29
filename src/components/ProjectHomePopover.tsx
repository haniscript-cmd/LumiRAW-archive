import React, { useEffect, useRef } from 'react';
import { Clock, FolderOpen, Plus, X } from 'lucide-react';
import { StudioProject } from '../types/studio';
import {
  formatLastSavedLabel,
  RecentProjectEntry,
  shortenProjectPath,
} from '../utils/projectFile';
import { renderProjectIcon } from './ProjectModal';

interface ProjectHomePopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  openProjects: StudioProject[];
  activeProjectId: string;
  recentProjects: RecentProjectEntry[];
  onClose: () => void;
  onNewProject: () => void;
  onOpenSavedProject: () => void;
  onSelectRecentProject: (entry: RecentProjectEntry) => void;
  onRemoveRecentProject?: (entry: RecentProjectEntry) => void;
}

export const ProjectHomePopover: React.FC<ProjectHomePopoverProps> = ({
  open,
  anchorRef,
  openProjects,
  activeProjectId,
  recentProjects,
  onClose,
  onNewProject,
  onOpenSavedProject,
  onSelectRecentProject,
  onRemoveRecentProject,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  const isAlreadyOpen = (entry: RecentProjectEntry): StudioProject | undefined => {
    const normPath = (entry.filePath || '').trim().replace(/\\/g, '/').toLowerCase();
    return openProjects.find((p) => {
      const pPath = (p.projectFilePath || '').trim().replace(/\\/g, '/').toLowerCase();
      return (normPath && pPath && normPath === pPath) || p.id === entry.id;
    });
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Projects Menu"
      data-testid="project-home-popover"
      className="st-dropdown-enter absolute left-2 top-full mt-1 w-[320px] rounded-xl bg-[#141518] border border-neutral-800 shadow-2xl overflow-hidden z-50 select-none"
    >
      {/* Primary Actions */}
      <div className="p-1.5 space-y-0.5">
        <button
          type="button"
          role="menuitem"
          data-testid="home-menu-new-project"
          onClick={() => {
            onClose();
            onNewProject();
          }}
          className="w-full h-8 px-2.5 rounded-lg flex items-center justify-between gap-2 text-xs font-medium text-neutral-100 hover:bg-[#1B1D21] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Plus className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
            <span className="truncate">New Project</span>
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#0F1012] border border-neutral-800 text-neutral-500 shrink-0">
            Ctrl+N
          </kbd>
        </button>

        <button
          type="button"
          role="menuitem"
          data-testid="home-menu-open-project"
          onClick={() => {
            onClose();
            onOpenSavedProject();
          }}
          className="w-full h-8 px-2.5 rounded-lg flex items-center justify-between gap-2 text-xs font-medium text-neutral-200 hover:bg-[#1B1D21] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <span className="truncate">Open Saved Project (.lumiraw)…</span>
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#0F1012] border border-neutral-800 text-neutral-500 shrink-0">
            Ctrl+O
          </kbd>
        </button>
      </div>

      {/* Divider */}
      <div className="h-px bg-neutral-800/80 mx-2" />

      {/* Recent Projects */}
      <div className="p-1.5">
        <div className="px-2 py-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
          <Clock className="w-3 h-3" />
          <span>Recent Projects</span>
        </div>

        {recentProjects.length === 0 ? (
          <div
            data-testid="home-menu-recent-empty"
            className="px-2.5 py-3 text-[11px] text-neutral-500 leading-relaxed"
          >
            Saved and opened <span className="font-mono text-neutral-400">.lumiraw</span> projects will appear here for quick access.
          </div>
        ) : (
          <div
            data-testid="home-menu-recent-list"
            className="max-h-60 overflow-y-auto space-y-0.5 [scrollbar-width:thin]"
          >
            {recentProjects.map((entry) => {
              const matchedOpen = isAlreadyOpen(entry);
              const isActiveTab = matchedOpen?.id === activeProjectId;
              return (
                <div
                  key={`${entry.id}-${entry.filePath}`}
                  className="group relative flex items-center rounded-lg hover:bg-[#1B1D21] transition-colors"
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`home-recent-item-${entry.id}`}
                    onClick={() => {
                      onClose();
                      onSelectRecentProject(entry);
                    }}
                    className="flex-1 min-w-0 px-2.5 py-1.5 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <span
                      className="w-6 h-6 rounded-md bg-[#0F1012] border border-neutral-800 flex items-center justify-center shrink-0"
                      style={{ color: entry.color || 'var(--st-accent)' }}
                    >
                      {renderProjectIcon(entry.icon, 'w-3 h-3')}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-neutral-100 truncate">
                          {entry.name}
                        </span>
                        {isActiveTab ? (
                          <span className="text-[9.5px] font-medium px-1 py-0.5 rounded bg-[#1B1D21] border border-neutral-700/80 text-[var(--st-accent-text)] leading-none shrink-0">
                            Active
                          </span>
                        ) : matchedOpen ? (
                          <span className="text-[9.5px] font-medium px-1 py-0.5 rounded bg-[#0F1012] border border-neutral-800 text-neutral-400 leading-none shrink-0">
                            Open
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center justify-between gap-2 text-[10.5px] text-neutral-500 mt-0.5">
                        <span className="font-mono truncate" title={entry.filePath}>
                          {shortenProjectPath(entry.filePath)}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatLastSavedLabel(entry.lastOpenedAt)}
                        </span>
                      </span>
                    </span>
                  </button>
                  {onRemoveRecentProject && (
                    <button
                      type="button"
                      aria-label={`Remove ${entry.name} from recent projects`}
                      title="Remove from recent"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveRecentProject(entry);
                      }}
                      className="opacity-0 group-hover:opacity-100 mr-1.5 p-1 rounded text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800 transition-opacity cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
