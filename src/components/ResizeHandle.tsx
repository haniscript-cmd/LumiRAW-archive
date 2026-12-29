import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ResizeHandleProps {
  /** 'horizontal' drags left/right (vertical bar); 'vertical' drags up/down (horizontal bar) */
  direction: 'horizontal' | 'vertical';
  onDragDelta: (deltaPx: number, clientPos?: number) => void;
  onReset?: () => void;
  onDragStateChange?: (dragging: boolean) => void;
  ariaLabel?: string;
  testId?: string;
  className?: string;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = React.memo(
  ({
    direction,
    onDragDelta,
    onReset,
    onDragStateChange,
    ariaLabel = 'Resize panel',
    testId,
    className = '',
  }) => {
    const [dragging, setDragging] = useState(false);
    const lastPosRef = useRef(0);
    const pendingDeltaRef = useRef(0);
    const rafIdRef = useRef<number | null>(null);
    const onDragDeltaRef = useRef(onDragDelta);
    onDragDeltaRef.current = onDragDelta;
    const onDragStateChangeRef = useRef(onDragStateChange);
    onDragStateChangeRef.current = onDragStateChange;

    const handleMouseDown = useCallback(
      (e: React.MouseEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        lastPosRef.current = direction === 'horizontal' ? e.clientX : e.clientY;
        pendingDeltaRef.current = 0;
        setDragging(true);
      },
      [direction]
    );

    useEffect(() => {
      onDragStateChangeRef.current?.(dragging);
      if (!dragging) return;

      const flushDelta = () => {
        rafIdRef.current = null;
        const d = pendingDeltaRef.current;
        if (d !== 0) {
          pendingDeltaRef.current = 0;
          onDragDeltaRef.current(d, lastPosRef.current);
        }
      };

      const handleMouseMove = (e: MouseEvent) => {
        const currentPos = direction === 'horizontal' ? e.clientX : e.clientY;
        const delta = currentPos - lastPosRef.current;
        if (delta !== 0) {
          lastPosRef.current = currentPos;
          pendingDeltaRef.current += delta;
          if (rafIdRef.current === null) {
            rafIdRef.current = window.requestAnimationFrame(flushDelta);
          }
        }
      };

      const handleMouseUp = () => {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        if (pendingDeltaRef.current !== 0) {
          const d = pendingDeltaRef.current;
          pendingDeltaRef.current = 0;
          onDragDeltaRef.current(d, lastPosRef.current);
        }
        setDragging(false);
      };

      document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';

      window.addEventListener('mousemove', handleMouseMove, { passive: true });
      window.addEventListener('mouseup', handleMouseUp);
      window.addEventListener('blur', handleMouseUp);
      return () => {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        window.removeEventListener('blur', handleMouseUp);
      };
    }, [dragging, direction]);

    const isHorizontal = direction === 'horizontal';

    return (
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        aria-label={ariaLabel}
        data-testid={testId}
        title={`${ariaLabel} (Double-click to reset)`}
        onMouseDown={handleMouseDown}
        onDoubleClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onReset?.();
        }}
        className={`group relative shrink-0 select-none z-20 flex items-center justify-center ${
          isHorizontal
            ? 'w-1.5 -mx-[2px] cursor-col-resize h-full'
            : 'h-1.5 -my-[2px] cursor-row-resize w-full'
        } ${className}`}
      >
        <div
          className={`${
            isHorizontal ? 'w-[1px] h-full group-hover:w-[2px]' : 'h-[1px] w-full group-hover:h-[2px]'
          } ${
            dragging
              ? 'bg-amber-400'
              : 'bg-neutral-800/90 group-hover:bg-amber-500/80'
          }`}
        />
      </div>
    );
  }
);

ResizeHandle.displayName = 'ResizeHandle';
