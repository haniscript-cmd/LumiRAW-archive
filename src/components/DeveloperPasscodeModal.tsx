import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, X } from 'lucide-react';
import { verifyDeveloperPasscode } from '../utils/developerMode';

interface DeveloperPasscodeModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked: () => void;
}

export const DeveloperPasscodeModal: React.FC<DeveloperPasscodeModalProps> = ({
  open,
  onClose,
  onUnlocked,
}) => {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setValue('');
      setError(null);
      setChecking(false);
      return;
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value || checking) return;
    setChecking(true);
    setError(null);
    try {
      const ok = await verifyDeveloperPasscode(value);
      if (ok) {
        setValue('');
        onUnlocked();
      } else {
        setError('Incorrect passcode. Access denied.');
        inputRef.current?.select();
      }
    } catch {
      setError('Unable to verify passcode in this environment.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Developer Access"
      data-testid="developer-passcode-modal"
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-black/75 flex items-center justify-center p-4 st-backdrop-enter"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-[#141518] border border-neutral-800/90 overflow-hidden shadow-2xl st-modal-enter"
      >
        <div className="px-4 py-3 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-md bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center">
              <Lock className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <h2 className="text-xs font-semibold text-white tracking-tight">Developer Access</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Developer Access"
            className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-[11px] text-neutral-400 leading-relaxed">
            Enter the developer passcode to unlock session-only diagnostic tools and debug logs. Resets automatically when LumiRaw closes.
          </p>

          <div className="space-y-1.5">
            <label htmlFor="dev-passcode-input" className="text-[10.5px] font-medium text-neutral-300 block">
              Passcode
            </label>
            <div className="relative">
              <KeyRound className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                id="dev-passcode-input"
                data-testid="developer-passcode-input"
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter passcode…"
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#0F1012] border border-neutral-800 text-xs font-mono text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-amber-500/70"
              />
            </div>
            {error && (
              <div
                role="alert"
                data-testid="developer-passcode-error"
                className="text-[11px] text-rose-400"
              >
                {error}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#0F1012] border-t border-neutral-800/80 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs text-neutral-300 cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="developer-passcode-submit"
            disabled={!value || checking}
            className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-neutral-950 text-xs font-semibold cursor-pointer transition-colors"
          >
            {checking ? 'Verifying…' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
};
