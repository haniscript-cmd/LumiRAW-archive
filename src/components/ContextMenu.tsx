import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

export interface ContextMenuItem {
  id: string;
  label?: string;
  type?: 'item' | 'separator' | 'header';
  icon?: React.ReactNode;
  swatchColor?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  keepOpen?: boolean;
  submenu?: ContextMenuItem[];
  onSelect?: () => void;
  customRender?: () => React.ReactNode;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

interface MenuListProps {
  items: ContextMenuItem[];
  onClose: () => void;
  level: number;
  menuRef?: React.RefObject<HTMLDivElement | null>;
  style?: React.CSSProperties;
  testId?: string;
  onOpenSubmenu?: (item: ContextMenuItem, anchorRect: DOMRect) => void;
  onLeaveNonSubmenu?: () => void;
  activeSubmenuId?: string | null;
}

function isInsideAnyContextMenu(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('[data-context-menu="true"]'));
}

const MenuList: React.FC<MenuListProps> = ({
  items,
  onClose,
  level,
  menuRef,
  style,
  testId,
  onOpenSubmenu,
  onLeaveNonSubmenu,
  activeSubmenuId,
}) => {
  return (
    <div
      ref={menuRef}
      role="menu"
      data-context-menu="true"
      data-context-menu-level={level}
      data-testid={testId}
      style={style}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => {
        e.stopPropagation();
      }}
      className="fixed min-w-[220px] max-w-[296px] max-h-[calc(100vh-16px)] overflow-y-auto overscroll-contain rounded-xl bg-[#141518] border border-neutral-700/80 shadow-2xl py-1 select-none st-menu-enter"
    >
      {items.map((item, idx) => {
        if (item.type === 'separator') {
          return (
            <div
              key={item.id || `sep_${idx}`}
              role="separator"
              className="my-1 h-px bg-neutral-800/80"
            />
          );
        }
        if (item.type === 'header') {
          return (
            <div
              key={item.id || `hdr_${idx}`}
              className="px-3 pt-1 pb-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-neutral-500"
            >
              {item.label}
            </div>
          );
        }
        if (item.customRender) {
          return (
            <div
              key={item.id || `custom_${idx}`}
              onMouseEnter={() => onLeaveNonSubmenu?.()}
              className="px-2.5 py-1"
            >
              {item.customRender()}
            </div>
          );
        }

        const hasSubmenu = Array.isArray(item.submenu) && item.submenu.length > 0;
        const isSubOpen = hasSubmenu && activeSubmenuId === item.id;

        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            aria-haspopup={hasSubmenu ? 'menu' : undefined}
            aria-expanded={hasSubmenu ? isSubOpen : undefined}
            disabled={item.disabled}
            data-testid={`ctx-item-${item.id}`}
            onMouseEnter={(e) => {
              if (item.disabled) {
                onLeaveNonSubmenu?.();
                return;
              }
              if (hasSubmenu) {
                onOpenSubmenu?.(item, e.currentTarget.getBoundingClientRect());
              } else {
                onLeaveNonSubmenu?.();
              }
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (item.disabled) return;
              if (hasSubmenu) {
                onOpenSubmenu?.(item, e.currentTarget.getBoundingClientRect());
                return;
              }
              if (!item.keepOpen) {
                onClose();
              }
              item.onSelect?.();
            }}
            className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-3 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
              item.danger
                ? 'text-rose-300 hover:bg-rose-500/15 hover:text-rose-200'
                : isSubOpen
                  ? 'bg-[#1F2227] text-white'
                  : 'text-neutral-200 hover:bg-[#1B1D21] hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {item.checked !== undefined ? (
                <span
                  className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
                    item.checked
                      ? 'bg-neutral-100 border-neutral-100 text-neutral-950'
                      : 'border-neutral-600 bg-[#0F1012]'
                  }`}
                >
                  {item.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </span>
              ) : item.swatchColor ? (
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: item.swatchColor }}
                />
              ) : item.icon ? (
                <span className="shrink-0 opacity-85">{item.icon}</span>
              ) : null}
              <span className="truncate">{item.label}</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              {item.shortcut && (
                <span className="tabular-nums text-[10px] text-neutral-500 shrink-0">
                  {item.shortcut}
                </span>
              )}
              {hasSubmenu && <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />}
            </span>
          </button>
        );
      })}
    </div>
  );
};

interface ActiveSubmenuState {
  id: string;
  items: ContextMenuItem[];
  anchorRect: DOMRect;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ menu, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const anchoredForRef = useRef<ContextMenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false,
  });
  const [activeSubmenu, setActiveSubmenu] = useState<ActiveSubmenuState | null>(null);
  const [submenuPos, setSubmenuPos] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });
  const closeSubmenuTimerRef = useRef<number | null>(null);

  const clearSubmenuTimer = () => {
    if (closeSubmenuTimerRef.current !== null) {
      window.clearTimeout(closeSubmenuTimerRef.current);
      closeSubmenuTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearSubmenuTimer();
  }, []);

  // Anchor & clamp the parent menu strictly ONCE per menu open (never re-jump on submenu hover/scroll)
  useLayoutEffect(() => {
    if (!menu) {
      anchoredForRef.current = null;
      setActiveSubmenu(null);
      setPos({ left: 0, top: 0, ready: false });
      return;
    }
    if (anchoredForRef.current === menu) return;
    anchoredForRef.current = menu;
    setActiveSubmenu(null);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = menuRef.current?.getBoundingClientRect();
    const mw = rect?.width || 228;
    const mh = Math.min(rect?.height || 260, vh - 16);

    let left = menu.x;
    let top = menu.y;
    if (left + mw > vw - 8) left = Math.max(8, vw - mw - 8);
    if (top + mh > vh - 8) top = Math.max(8, vh - mh - 8);
    left = Math.max(8, left);
    top = Math.max(8, top);
    setPos({ left, top, ready: true });
  }, [menu]);

  // Position submenu relative to the hovered/clicked row without moving parent menu
  useLayoutEffect(() => {
    if (!activeSubmenu) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = submenuRef.current?.getBoundingClientRect();
    const sw = rect?.width || 224;
    const sh = Math.min(rect?.height || 220, vh - 16);
    const { anchorRect } = activeSubmenu;

    let left = anchorRect.right - 2;
    if (left + sw > vw - 8) {
      left = Math.max(8, anchorRect.left - sw + 2);
    }
    let top = anchorRect.top - 4;
    if (top + sh > vh - 8) {
      top = Math.max(8, vh - sh - 8);
    }
    top = Math.max(8, top);
    setSubmenuPos({ left, top });
  }, [activeSubmenu]);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (!isInsideAnyContextMenu(e.target)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const handleResize = () => onClose();
    const handleScroll = (e: Event) => {
      // Allow scrolling inside long context menus or submenus without closing them
      if (isInsideAnyContextMenu(e.target)) return;
      onClose();
    };

    window.addEventListener('mousedown', handlePointerDown, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, { capture: true });
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, [menu, onClose]);

  if (!menu || menu.items.length === 0) return null;

  const openSubmenu = (item: ContextMenuItem, anchorRect: DOMRect) => {
    clearSubmenuTimer();
    if (!item.submenu || item.submenu.length === 0) return;
    setActiveSubmenu({ id: item.id, items: item.submenu, anchorRect });
  };

  const scheduleCloseSubmenu = () => {
    clearSubmenuTimer();
    closeSubmenuTimerRef.current = window.setTimeout(() => {
      setActiveSubmenu(null);
    }, 140);
  };

  return createPortal(
    <>
      <MenuList
        menuRef={menuRef}
        items={menu.items}
        onClose={onClose}
        level={0}
        testId="studio-context-menu"
        activeSubmenuId={activeSubmenu?.id ?? null}
        onOpenSubmenu={openSubmenu}
        onLeaveNonSubmenu={scheduleCloseSubmenu}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          zIndex: 120,
          visibility: pos.ready ? 'visible' : 'hidden',
        }}
      />
      {activeSubmenu && (
        <div
          onMouseEnter={clearSubmenuTimer}
          onMouseLeave={scheduleCloseSubmenu}
        >
          <MenuList
            menuRef={submenuRef}
            items={activeSubmenu.items}
            onClose={onClose}
            level={1}
            testId={`studio-context-submenu-${activeSubmenu.id}`}
            style={{
              left: `${submenuPos.left}px`,
              top: `${submenuPos.top}px`,
              zIndex: 121,
            }}
          />
        </div>
      )}
    </>,
    document.body
  );
};
