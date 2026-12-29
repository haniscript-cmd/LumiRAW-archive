import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Image as ImageIcon, Search, Tag, X } from 'lucide-react';
import { GlobalSearchFilter, StudioProject } from '../types/studio';
import { computeGlobalSearchResults } from '../utils/workspaceEnhancements';

interface GlobalSearchBarProps {
  projects: StudioProject[];
  activeProjectId: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectProject: (projectId: string) => void;
  onSelectPhoto: (projectId: string, photoId: string) => void;
  onSelectTag: (projectId: string, categoryId: string) => void;
}

const FILTER_OPTIONS: Array<{ id: GlobalSearchFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'projects', label: 'Projects' },
  { id: 'photos', label: 'Photos' },
  { id: 'tags', label: 'Tags' },
];

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = React.memo(
  ({
    projects,
    activeProjectId,
    inputRef,
    onSelectProject,
    onSelectPhoto,
    onSelectTag,
  }) => {
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<GlobalSearchFilter>('all');
    const [open, setOpen] = useState(false);
    const wrapperRef = useRef<HTMLDivElement>(null);

    const results = useMemo(
      () => computeGlobalSearchResults(projects, activeProjectId, query, filter),
      [projects, activeProjectId, query, filter]
    );

    const counts = useMemo(
      () => computeGlobalSearchResults(projects, activeProjectId, query, 'all'),
      [projects, activeProjectId, query]
    );

    useEffect(() => {
      if (!open) return;
      const onMouseDown = (e: MouseEvent) => {
        if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setOpen(false);
          if (
            document.activeElement instanceof HTMLElement &&
            wrapperRef.current?.contains(document.activeElement)
          ) {
            document.activeElement.blur();
          }
        }
      };
      window.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [open]);

    const showDropdown = open && query.trim().length > 0;

    return (
      <div ref={wrapperRef} className="relative min-w-0 w-full app-no-drag">
        <div className="relative w-full min-w-[96px]">
          <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            data-testid="global-search-input"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            placeholder="Search across all open projects..."
            aria-label="Global search across all open projects"
            className={`w-full h-7 pl-8 ${
              query ? 'pr-6' : 'pr-2.5'
            } text-[11px] bg-[#0F1012] border border-neutral-800 focus:border-amber-500/70 rounded-md text-neutral-200 placeholder-neutral-500 focus:outline-none transition-colors`}
          />
          {query && (
            <button
              type="button"
              data-testid="global-search-clear-btn"
              aria-label="Clear global search"
              onClick={() => {
                setQuery('');
                setOpen(false);
                inputRef?.current?.focus();
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-400 hover:text-white hover:bg-neutral-800"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {showDropdown && (
          <div
            data-testid="global-search-dropdown"
            className="absolute right-0 top-[calc(100%+6px)] z-[90] w-[360px] max-w-[92vw] max-h-[68vh] flex flex-col bg-[#0D0F14] border border-neutral-700/90 rounded-xl shadow-2xl overflow-hidden"
          >
            {/* Scope Filter Bar */}
            <div className="px-2.5 py-2 border-b border-neutral-800 flex items-center justify-between gap-2 bg-[#0A0C10] shrink-0">
              <div className="flex items-center gap-1">
                {FILTER_OPTIONS.map((opt) => {
                  const active = filter === opt.id;
                  const count =
                    opt.id === 'all'
                      ? counts.totalCount
                      : opt.id === 'projects'
                      ? counts.projects.length
                      : opt.id === 'photos'
                      ? counts.photos.length
                      : counts.tags.length;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`global-search-filter-${opt.id}`}
                      onClick={() => setFilter(opt.id)}
                      className={`px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                        active
                          ? 'bg-amber-500 text-neutral-950 font-semibold'
                          : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className={`font-mono text-[9px] ${active ? 'opacity-80' : 'text-neutral-500'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                aria-label="Close search results"
                onClick={() => setOpen(false)}
                className="p-0.5 text-neutral-500 hover:text-white rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Ordered Results: 1. Projects -> 2. Photos -> 3. Tags */}
            <div className="overflow-y-auto flex-1 p-2 space-y-2.5">
              {results.totalCount === 0 && (
                <div className="py-6 text-center text-xs text-neutral-500">
                  No matching projects, photos, or tags for &ldquo;{query.trim()}&rdquo;
                </div>
              )}

              {/* 1. Projects */}
              {results.projects.length > 0 && (
                <section data-testid="global-search-section-projects">
                  <div className="px-2 pb-1 flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                    <FolderOpen className="w-3 h-3 text-amber-400" />
                    <span>Projects ({results.projects.length})</span>
                  </div>
                  <div className="space-y-0.5">
                    {results.projects.map(({ project, isActive }) => (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          setOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg hover:bg-neutral-800/80 flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-xs font-medium text-neutral-100 truncate">
                            {project.name}
                          </span>
                          {isActive && (
                            <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                          {project.photos.length} photos
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* 2. Photos grouped by open project */}
              {results.photos.length > 0 && (
                <section data-testid="global-search-section-photos">
                  <div className="px-2 pb-1 flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                    <ImageIcon className="w-3 h-3 text-sky-400" />
                    <span>Photos ({results.photos.length})</span>
                  </div>
                  <div className="space-y-2">
                    {Array.from(
                      results.photos.reduce((acc, hit) => {
                        const existing = acc.get(hit.projectId);
                        if (existing) existing.hits.push(hit);
                        else
                          acc.set(hit.projectId, {
                            projectId: hit.projectId,
                            projectName: hit.projectName,
                            isActiveProject: hit.isActiveProject,
                            hits: [hit],
                          });
                        return acc;
                      }, new Map<string, { projectId: string; projectName: string; isActiveProject: boolean; hits: typeof results.photos }>())
                    ).map(([, group]) => (
                      <div key={group.projectId} className="space-y-0.5">
                        <div className="px-2 py-0.5 flex items-center justify-between text-[10px] font-medium text-neutral-400 border-b border-neutral-800/70">
                          <span className="truncate flex items-center gap-1.5">
                            <FolderOpen className="w-2.5 h-2.5 text-amber-400/80 shrink-0" />
                            <span>{group.projectName}</span>
                            {group.isActiveProject && (
                              <span className="text-[9px] font-mono px-1 rounded bg-amber-500/15 text-amber-300">
                                Active
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-[9.5px] text-neutral-500 shrink-0">
                            {group.hits.length}
                          </span>
                        </div>
                        {group.hits.map(({ photo, projectId, matchedTags }) => (
                          <button
                            key={`${projectId}:${photo.id}`}
                            type="button"
                            onClick={() => {
                              onSelectPhoto(projectId, photo.id);
                              setOpen(false);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-neutral-800/80 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <div className="w-8 h-8 rounded overflow-hidden bg-neutral-900 border border-neutral-800 shrink-0 flex items-center justify-center">
                              {photo.thumbnailUrl ? (
                                <img
                                  src={photo.thumbnailUrl}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span className="text-[8px] font-mono text-neutral-500">RAW</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-mono text-neutral-100 truncate">
                                {photo.displayFilename}
                              </div>
                              {matchedTags.length > 0 && (
                                <div className="text-[10px] text-neutral-500 truncate">
                                  {matchedTags.join(', ')}
                                </div>
                              )}
                            </div>
                            <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400 shrink-0">
                              {photo.format}
                            </span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* 3. Created Tags */}
              {results.tags.length > 0 && (
                <section data-testid="global-search-section-tags">
                  <div className="px-2 pb-1 flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                    <Tag className="w-3 h-3 text-emerald-400" />
                    <span>Tags ({results.tags.length})</span>
                  </div>
                  <div className="space-y-0.5">
                    {results.tags.map(({ category, projectId, projectName, isActiveProject, photoCount }) => (
                      <button
                        key={`${projectId}:${category.id}`}
                        type="button"
                        onClick={() => {
                          onSelectTag(projectId, category.id);
                          setOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg hover:bg-neutral-800/80 flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: category.color }}
                          />
                          <span className="text-xs font-medium text-neutral-100 truncate">
                            {category.name}
                          </span>
                          {!isActiveProject && (
                            <span className="text-[10px] text-neutral-500 truncate">
                              ({projectName})
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                          {photoCount}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }
);

GlobalSearchBar.displayName = 'GlobalSearchBar';
