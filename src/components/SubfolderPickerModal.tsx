import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, FolderTree, Square, X } from 'lucide-react';
import { DiscoveredSubfolder } from '../types/studio';

interface SubfolderPickerModalProps {
  open: boolean;
  rootFolderName: string;
  rootPhotoCount: number;
  subfolders: DiscoveredSubfolder[];
  mode?: 'import' | 'resync';
  onConfirm: (selectedRelativePaths: string[]) => void;
  onCancel: () => void;
}

export const SubfolderPickerModal: React.FC<SubfolderPickerModalProps> = ({
  open,
  rootFolderName,
  rootPhotoCount,
  subfolders,
  mode = 'import',
  onConfirm,
  onCancel,
}) => {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (open) {
      setSelected(
        new Set(
          subfolders
            .filter((s) => !s.isPreviouslyRejected)
            .map((s) => s.relativePath)
        )
      );
    }
  }, [open, subfolders]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  const totalSelectedPhotos = useMemo(
    () =>
      subfolders
        .filter((s) => selected.has(s.relativePath))
        .reduce((acc, s) => acc + s.photoCount, 0),
    [subfolders, selected]
  );

  if (!open) return null;

  const isResync = mode === 'resync';
  const togglePath = (rel: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) next.delete(rel);
      else next.add(rel);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(subfolders.map((s) => s.relativePath)));
  const deselectAll = () => setSelected(new Set());

  return (
    <div
      role="dialog"
      aria-label={isResync ? 'New Items Found During Resync' : 'Subfolders Discovered'}
      data-testid="subfolder-picker-modal"
      onClick={onCancel}
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[82vh] bg-[#141518] border border-neutral-800/80 rounded-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center shrink-0">
              <FolderTree className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {isResync
                  ? `New Subfolders Found in "${rootFolderName}"`
                  : `Subfolders Found in "${rootFolderName}"`}
              </h2>
              <p className="text-[11px] text-neutral-400 truncate tabular-nums">
                {isResync
                  ? 'Confirm which folders to include in this project (previously excluded stay unchecked)'
                  : `Root has ${rootPhotoCount} photo${rootPhotoCount === 1 ? '' : 's'} · Pick subfolders to add as linked child sources`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close subfolder picker"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="subfolder-select-all"
              onClick={selectAll}
              className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5 text-amber-400" />
              Select All
            </button>
            <button
              type="button"
              data-testid="subfolder-deselect-all"
              onClick={deselectAll}
              className="h-7 px-2.5 rounded-md bg-[#0F1012] hover:bg-[#1B1D21] border border-neutral-800/80 text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 text-neutral-500" />
              None
            </button>
          </div>
          <span className="text-[11px] text-neutral-400 tabular-nums">
            {selected.size} / {subfolders.length} folders · +{totalSelectedPhotos} photos
          </span>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#0F1012] divide-y divide-neutral-800/60">
          {subfolders.map((sub) => {
            const checked = selected.has(sub.relativePath);
            return (
              <label
                key={sub.relativePath}
                data-testid={`subfolder-row-${sub.relativePath}`}
                style={{ paddingLeft: `${16 + (sub.depth - 1) * 20}px` }}
                className="pr-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#1B1D21]/60 select-none transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => togglePath(sub.relativePath)}
                    className="w-4 h-4 rounded accent-amber-500 shrink-0 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-neutral-100 truncate">
                        {sub.name}
                      </span>
                      {sub.isPreviouslyRejected && (
                        <span className="px-1.5 py-0.5 rounded bg-neutral-800/90 border border-neutral-700/80 text-[10px] font-medium text-neutral-400 shrink-0">
                          Excluded
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {sub.relativePath}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#1B1D21] border border-neutral-800/80 text-neutral-300 tabular-nums shrink-0">
                  {sub.photoCount}
                </span>
              </label>
            );
          })}
        </div>

        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            data-testid="subfolder-root-only-btn"
            onClick={() => onConfirm([])}
            className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-200 cursor-pointer"
          >
            {isResync ? 'Skip All' : 'Root Folder Only'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="subfolder-import-confirm-btn"
              onClick={() => onConfirm(Array.from(selected))}
              className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs tabular-nums cursor-pointer"
            >
              {isResync
                ? `Add Selected (${totalSelectedPhotos} Photos)`
                : `Import ${rootPhotoCount + totalSelectedPhotos} Photos`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
