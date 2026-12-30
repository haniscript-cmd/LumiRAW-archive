import React, { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { formatHeapMb } from '../utils/developerMode';
import { getTrueFullResCacheSize, getTrueRawCacheSize } from '../utils/rawPreviewCache';
import { getFullResCacheSize } from '../utils/contactSheetRenderer';

interface PerfSnapshot {
  usedHeapBytes?: number;
  totalHeapBytes?: number;
  fullResCount: number;
  trueRawCount: number;
  contactSheetCount: number;
}

function readPerfSnapshot(): PerfSnapshot {
  const mem = (performance as unknown as {
    memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number };
  }).memory;
  return {
    usedHeapBytes: mem?.usedJSHeapSize,
    totalHeapBytes: mem?.totalJSHeapSize,
    fullResCount: getTrueFullResCacheSize(),
    trueRawCount: getTrueRawCacheSize(),
    contactSheetCount: getFullResCacheSize(),
  };
}

export const DevPerformanceHud: React.FC<{ visible: boolean }> = ({ visible }) => {
  const [snap, setSnap] = useState<PerfSnapshot>(() => readPerfSnapshot());

  useEffect(() => {
    if (!visible) return;
    let id: number | null = null;

    const startPolling = () => {
      if (id !== null || document.visibilityState === 'hidden') return;
      setSnap(readPerfSnapshot());
      id = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        setSnap(readPerfSnapshot());
      }, 1000);
    };

    const stopPolling = () => {
      if (id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopPolling();
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      data-testid="dev-performance-hud"
      className="fixed bottom-10 right-3 z-[95] pointer-events-none select-none rounded-lg bg-[#0F1012]/94 border border-neutral-700/80 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-neutral-200 shadow-xl min-w-[180px]"
    >
      <div className="flex items-center gap-1.5 text-amber-300 font-semibold mb-0.5">
        <Activity className="w-3 h-3" />
        <span>PERF &amp; MEMORY</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-neutral-400">JS Heap</span>
        <span className="tabular-nums text-neutral-100">
          {snap.usedHeapBytes ? `${formatHeapMb(snap.usedHeapBytes)} / ${formatHeapMb(snap.totalHeapBytes)}` : 'Unavailable'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-neutral-400">Preview LRU</span>
        <span className="tabular-nums text-neutral-100">{snap.fullResCount} / 4</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-neutral-400">True RAW LRU</span>
        <span className="tabular-nums text-neutral-100">{snap.trueRawCount} / 4</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-neutral-400">Sheet Cache</span>
        <span className="tabular-nums text-neutral-100">{snap.contactSheetCount}</span>
      </div>
    </div>
  );
};
