import React from 'react';
import { AlertTriangle, Save, X } from 'lucide-react';

interface UnsavedChangesModalProps {
  open: boolean;
  title: string;
  description: string;
  onSave: () => void;
  onDontSave: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  open,
  title,
  description,
  onSave,
  onDontSave,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Unsaved Changes"
      data-testid="unsaved-changes-modal"
      className="fixed inset-0 z-[180] bg-black/75 flex items-center justify-center p-4 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-2xl bg-[#141518] border border-neutral-800 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            <p className="text-xs text-neutral-400 leading-relaxed">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="p-1 rounded-md text-neutral-500 hover:text-white hover:bg-[#1B1D21] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="unsaved-cancel-btn"
            onClick={onCancel}
            className="h-8 px-3 rounded-lg bg-transparent hover:bg-[#1B1D21] border border-neutral-700/80 text-xs font-medium text-neutral-300 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="unsaved-dont-save-btn"
            onClick={onDontSave}
            className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-rose-500/20 border border-neutral-700/80 hover:border-rose-500/40 text-xs font-medium text-neutral-200 hover:text-rose-200 transition-colors cursor-pointer"
          >
            Don&apos;t Save
          </button>
          <button
            type="button"
            data-testid="unsaved-save-btn"
            onClick={onSave}
            className="h-8 px-3.5 rounded-lg bg-[var(--st-accent)] hover:brightness-110 text-neutral-950 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
};
