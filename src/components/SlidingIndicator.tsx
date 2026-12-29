import React, { useLayoutEffect, useRef, useState } from 'react';

interface SlidingIndicatorProps {
  /** Optional ref to parent container; falls back automatically to the indicator's own parentElement. */
  containerRef?: React.RefObject<HTMLElement | null>;
  activeSelector: string;
  /** Re-measure whenever this key changes (e.g., active tab id) */
  dependencyKey: string | number;
  className?: string;
}

interface IndicatorRect {
  x: number;
  y: number;
  w: number;
  h: number;
  ready: boolean;
}

/**
 * Lightweight GPU-accelerated sliding highlight pill for tabs and segmented controls.
 * Uses its own DOM anchor (`parentElement`) so it never misses initial mount or
 * reparented toolbars. Animates only `transform`, `width`, `height`, and `opacity`,
 * and becomes instantaneous under `.reduce-motion`.
 */
export const SlidingIndicator: React.FC<SlidingIndicatorProps> = ({
  containerRef,
  activeSelector,
  dependencyKey,
  className = 'rounded-md bg-[#1B1D21] border border-neutral-700/80',
}) => {
  const selfRef = useRef<HTMLSpanElement | null>(null);
  const hasMeasuredRef = useRef(false);
  const [rect, setRect] = useState<IndicatorRect>({ x: 0, y: 0, w: 0, h: 0, ready: false });

  useLayoutEffect(() => {
    const container = selfRef.current?.parentElement || containerRef?.current || null;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) {
        setRect((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const nextX = target.offsetLeft;
      const nextY = target.offsetTop;
      const nextW = target.offsetWidth;
      const nextH = target.offsetHeight;
      if (nextW <= 0 || nextH <= 0) return;

      hasMeasuredRef.current = true;
      setRect((prev) => {
        if (
          prev.ready &&
          Math.abs(prev.x - nextX) < 0.5 &&
          Math.abs(prev.y - nextY) < 0.5 &&
          Math.abs(prev.w - nextW) < 0.5 &&
          Math.abs(prev.h - nextH) < 0.5
        ) {
          return prev;
        }
        return { x: nextX, y: nextY, w: nextW, h: nextH, ready: true };
      });
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(container);
    const target = container.querySelector<HTMLElement>(activeSelector);
    if (target) ro?.observe(target);
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(measure)
        : null;
    mo?.observe(container, {
      attributes: true,
      subtree: true,
      attributeFilter: ['aria-selected', 'aria-pressed', 'data-active'],
    });
    window.addEventListener('resize', measure);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [containerRef, activeSelector, dependencyKey]);

  return (
    <span
      ref={selfRef}
      aria-hidden="true"
      className={`pointer-events-none absolute top-0 left-0 z-0 ${
        rect.ready && hasMeasuredRef.current ? 'st-slide-indicator' : ''
      } ${className}`}
      style={{
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        opacity: rect.ready ? 1 : 0,
      }}
    />
  );
};
