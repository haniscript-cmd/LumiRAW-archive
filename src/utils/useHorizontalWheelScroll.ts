import { useCallback, useEffect, useState } from 'react';

/**
 * Attaches a non-passive wheel listener so vertical mouse-wheel scrolling smoothly
 * scrolls horizontally overflowing strips (filmstrips, tag bars, tab bars, etc.)
 * without requiring the user to hold Shift.
 */
export function useHorizontalWheelScroll<T extends HTMLElement = HTMLDivElement>() {
  const [node, setNode] = useState<T | null>(null);

  const ref = useCallback((el: T | null) => {
    setNode((prev) => (prev === el ? prev : el));
  }, []);

  useEffect(() => {
    if (!node) return;

    const onWheel = (e: WheelEvent) => {
      // Allow Ctrl/Cmd+Wheel zooming elsewhere
      if (e.ctrlKey || e.metaKey) return;
      if (node.scrollWidth <= node.clientWidth + 1) return;

      const absY = Math.abs(e.deltaY);
      const absX = Math.abs(e.deltaX);
      if (absY <= absX || absY === 0) return;

      const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * node.clientWidth : e.deltaY;
      const before = node.scrollLeft;
      const maxScroll = node.scrollWidth - node.clientWidth;
      const next = Math.max(0, Math.min(maxScroll, before + delta));

      if (next !== before) {
        node.scrollLeft = next;
        e.preventDefault();
        e.stopPropagation();
      }
    };

    node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', onWheel);
    };
  }, [node]);

  return ref;
}
