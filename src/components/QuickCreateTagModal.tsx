import React, { useEffect, useRef, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { CATEGORY_COLOR_PALETTE } from '../utils/cullingLogic';

interface QuickCreateTagModalProps {
  open: boolean;
  initialName?: string;
  selectedCount: number;
  existingCategoryCount: number;
  onCreateAndAssign: (name: string, color: string) => void;
  onClose: () => void;
}

const QuickCreateTagModalImpl: React.FC<QuickCreateTagModalProps> = ({
  open,
  initialName = '',
  selectedCount,
  existingCategoryCount,
  onCreateAndAssign,
  onClose,
}) => {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(
    CATEGORY_COLOR_PALETTE[existingCategoryCount % CATEGORY_COLOR_PALETTE.length]
  );
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setColor(
      CATEGORY_COLOR_PALETTE[existingCategoryCount % CATEGORY_COLOR_PALETTE.length]
    );
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, initialName, existingCategoryCount]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreateAndAssign(trimmed, color);
    inputRef.current?.blur();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label="Quick Create Tag and Assign"
      data-testid="quick-create-tag-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[170] bg-black/70 flex items-center justify-center p-4 select-none"
    >
      <form
        onSubmit={handleSubmit}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-[#141518] border border-neutral-800/80 p-4 space-y-3.5"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center">
              <Tag className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <h3 className="text-xs font-semibold text-white">
              Quick New Tag <span className="text-neutral-500 font-normal">(Alt+Ctrl)</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick New Tag popup"
            className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Tag color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="w-9 h-9 rounded-lg bg-[#0F1012] border border-neutral-700/80 cursor-pointer shrink-0 p-0.5"
          />
          <input
            ref={inputRef}
            type="text"
            data-testid="quick-create-tag-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
            placeholder="Type new tag name & press Enter..."
            className="w-full h-9 px-3 rounded-lg bg-[#0F1012] border border-neutral-700/80 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-amber-500/70"
          />
        </div>

        {/* Quick Color Swatches */}
        <div className="flex items-center gap-1.5">
          {CATEGORY_COLOR_PALETTE.slice(0, 8).map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => setColor(swatch)}
              aria-label={`Select color ${swatch}`}
              className={`w-5 h-5 rounded-md border transition-transform cursor-pointer ${
                color === swatch
                  ? 'border-white scale-110 ring-1 ring-white/50'
                  : 'border-neutral-700/80 opacity-80 hover:opacity-100'
              }`}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>

        <div className="pt-2.5 border-t border-neutral-800/80 flex items-center justify-between gap-2">
          <span className="text-[11px] text-neutral-400 tabular-nums">
            {selectedCount > 0
              ? `Auto-assigns to ${selectedCount} selected photo${selectedCount === 1 ? '' : 's'}`
              : 'Creates tag in current project'}
          </span>
          <button
            type="submit"
            data-testid="quick-create-tag-submit"
            disabled={!name.trim()}
            className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add &amp; Assign</span>
          </button>
        </div>
      </form>
    </div>
  );
};

export const QuickCreateTagModal = React.memo(
  QuickCreateTagModalImpl,
  (prev, next) => !prev.open && !next.open
);
QuickCreateTagModal.displayName = 'QuickCreateTagModal';
