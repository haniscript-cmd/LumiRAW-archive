import React, { useState } from 'react';
import { CheckCircle2, Download, FolderArchive, Monitor, X } from 'lucide-react';
import { Category } from '../types/studio';
import { triggerCompilerZipDownload } from '../utils/exeBuilderGenerator';

interface StandaloneExeModalProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
}

const StandaloneExeModalImpl: React.FC<StandaloneExeModalProps> = ({
  open,
  onClose,
  categories,
}) => {
  const [downloadResult, setDownloadResult] = useState<{
    filename: string;
    sizeKb: number;
  } | null>(null);

  if (!open) return null;

  const handleDownloadZip = () => {
    const res = triggerCompilerZipDownload(categories, 'LumiRaw_Compiler_Package.zip');
    setDownloadResult({
      filename: res.filename,
      sizeKb: Math.round(res.byteLength / 1024),
    });
  };

  return (
    <div
      role="dialog"
      aria-label="Standalone Windows EXE Compiler Package"
      data-testid="standalone-exe-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 select-none"
    >
      <div className="w-full max-w-xl bg-[#0D0F14] border border-neutral-800 rounded-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Monitor className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-white">
                Build LumiRaw Windows .EXE Package
              </h2>
              <p className="text-xs text-neutral-400">
                Complete self-contained ZIP package — Extract &amp; run <span className="font-mono text-amber-300">Build_LumiRaw_EXE.bat</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close EXE Builder Modal"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Concise 3-Step English Guide */}
          <div className="p-4 rounded-xl bg-neutral-900/90 border border-neutral-800 space-y-2.5 text-left">
            <div className="text-xs font-semibold text-amber-400 flex items-center gap-2">
              <FolderArchive className="w-4 h-4 shrink-0" />
              <span>Standalone Windows Desktop Compiler Package (.ZIP)</span>
            </div>
            <ol className="text-xs text-neutral-300 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                Click the button below to download <span className="font-mono text-amber-300">LumiRaw_Compiler_Package.zip</span>.
              </li>
              <li>
                <span className="font-semibold text-white">Extract</span> the ZIP archive to a folder on Windows (includes <span className="font-mono text-amber-300">Build_LumiRaw_EXE.bat</span>, <span className="font-mono text-amber-300">LumiRaw.ico</span>, full studio bundle, and Windows launcher source).
              </li>
              <li>
                Run <span className="font-mono text-emerald-400">Build_LumiRaw_EXE.bat</span> to compile and launch standalone <span className="font-mono text-emerald-400">LumiRaw.exe</span> with the official app icon in the same folder.
              </li>
            </ol>
          </div>

          {/* Included Files Summary */}
          <div className="p-3.5 rounded-lg bg-[#080A0E] border border-neutral-800/90 font-mono text-xs text-neutral-300 space-y-1">
            <div className="text-[11px] text-neutral-400 pb-1 border-b border-neutral-800/80">
              Contents of LumiRaw_Compiler_Package.zip:
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-amber-300">Build_LumiRaw_EXE.bat</span>
              <span className="text-neutral-400">1-Click .EXE Compiler</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sky-300">LumiRaw_Studio_Portable.html</span>
              <span className="text-neutral-400">100% Complete Studio Bundle</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-emerald-300">LumiRawLauncher.cs</span>
              <span className="text-neutral-400">Native Windows Desktop Launcher</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-amber-300">LumiRaw.ico</span>
              <span className="text-neutral-400">Multi-Size App Icon (16–256px)</span>
            </div>
          </div>

          {/* Single Prominent ZIP Download Button */}
          <button
            type="button"
            data-testid="download-compiler-zip-btn"
            onClick={handleDownloadZip}
            className="w-full py-4 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-sm transition-colors flex items-center justify-center gap-3 shadow-xl cursor-pointer"
          >
            <Download className="w-5 h-5 shrink-0" />
            <span>Download Complete LumiRaw .EXE Package (.ZIP)</span>
          </button>

          {downloadResult && (
            <div
              role="status"
              className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Downloaded <strong className="font-mono">{downloadResult.filename}</strong> ({downloadResult.sizeKb} KB) — Extract &amp; run <strong className="font-mono">Build_LumiRaw_EXE.bat</strong>!
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const StandaloneExeModal = React.memo(
  StandaloneExeModalImpl,
  (prev, next) => !prev.open && !next.open
);
StandaloneExeModal.displayName = 'StandaloneExeModal';
