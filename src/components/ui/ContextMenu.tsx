import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

export type ContextMenuTone = 'default' | 'accent' | 'warning' | 'danger';

export type ContextMenuItem =
  | {
      type: 'item';
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      hint?: string;
      checked?: boolean;
      disabled?: boolean;
      tone?: ContextMenuTone;
      onSelect: () => void;
    }
  | {
      type: 'submenu';
      id: string;
      label: string;
      icon?: React.ReactNode;
      disabled?: boolean;
      items: ContextMenuItem[];
    }
  | {
      type: 'separator';
      id?: string;
    }
  | {
      type: 'label';
      id?: string;
      label: string;
      icon?: React.ReactNode;
    };

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  ariaLabel?: string;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;

function getToneClass(tone: ContextMenuTone | undefined): string {
  switch (tone) {
    case 'danger':
      return 'text-[var(--status-danger)] hover:bg-[color-mix(in_srgb,var(--status-danger)_12%,transparent)]';
    case 'warning':
      return 'text-[var(--status-warning)] hover:bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)]';
    case 'accent':
      return 'text-[var(--accent)] hover:bg-[var(--accent-soft)]';
    default:
      return 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]';
  }
}

/**
 * Strips leading/trailing/consecutive separators so callers can compose items conditionally
 * without worrying about stray dividers.
 */
export function normalizeContextMenuItems(items: ContextMenuItem[]): ContextMenuItem[] {
  const out: ContextMenuItem[] = [];
  for (const item of items) {
    if (item.type === 'separator') {
      if (out.length === 0 || out[out.length - 1].type === 'separator') continue;
      out.push(item);
    } else if (item.type === 'submenu') {
      const normalizedChildren = normalizeContextMenuItems(item.items);
      if (normalizedChildren.length === 0) continue;
      out.push({ ...item, items: normalizedChildren });
    } else {
      out.push(item);
    }
  }
  while (out.length > 0 && out[out.length - 1].type === 'separator') {
    out.pop();
  }
  return out;
}

interface MenuPanelProps {
  x: number;
  y: number;
  anchorRect?: DOMRect | null;
  items: ContextMenuItem[];
  ariaLabel: string;
  isSubmenu?: boolean;
  onCloseAll: () => void;
  registerPanelEl?: (el: HTMLDivElement | null) => void;
}

function MenuPanel({
  x,
  y,
  anchorRect,
  items,
  ariaLabel,
  isSubmenu = false,
  onCloseAll,
  registerPanelEl,
}: MenuPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: x,
    top: y,
    ready: false,
  });
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [openSubmenu, setOpenSubmenu] = useState<{
    id: string;
    rect: DOMRect;
    items: ContextMenuItem[];
    label: string;
  } | null>(null);

  const normalized = useMemo(() => normalizeContextMenuItems(items), [items]);
  const actionableIndices = useMemo(() => {
    const indices: number[] = [];
    normalized.forEach((item, idx) => {
      if ((item.type === 'item' || item.type === 'submenu') && !item.disabled) {
        indices.push(idx);
      }
    });
    return indices;
  }, [normalized]);

  useEffect(() => {
    if (!registerPanelEl) return;
    registerPanelEl(panelRef.current);
    return () => registerPanelEl(null);
  }, [registerPanelEl]);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el || typeof window === 'undefined') {
      setPos({ left: x, top: y, ready: true });
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = x;
    let top = y;

    if (isSubmenu && anchorRect) {
      left = anchorRect.right - 4;
      if (left + rect.width > vw - VIEWPORT_MARGIN) {
        left = Math.max(VIEWPORT_MARGIN, anchorRect.left - rect.width + 4);
      }
      top = anchorRect.top - 6;
      if (top + rect.height > vh - VIEWPORT_MARGIN) {
        top = Math.max(VIEWPORT_MARGIN, vh - rect.height - VIEWPORT_MARGIN);
      }
    } else {
      if (left + rect.width > vw - VIEWPORT_MARGIN) {
        left = Math.max(VIEWPORT_MARGIN, x - rect.width);
      }
      if (left + rect.width > vw - VIEWPORT_MARGIN) {
        left = Math.max(VIEWPORT_MARGIN, vw - rect.width - VIEWPORT_MARGIN);
      }
      if (top + rect.height > vh - VIEWPORT_MARGIN) {
        top = Math.max(VIEWPORT_MARGIN, y - rect.height);
      }
      if (top + rect.height > vh - VIEWPORT_MARGIN) {
        top = Math.max(VIEWPORT_MARGIN, vh - rect.height - VIEWPORT_MARGIN);
      }
    }

    setPos({ left, top, ready: true });
  }, [x, y, anchorRect, isSubmenu, normalized.length]);

  useEffect(() => {
    if (isSubmenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (openSubmenu) {
          setOpenSubmenu(null);
        } else {
          onCloseAll();
        }
        return;
      }
      if (openSubmenu) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setOpenSubmenu(null);
        }
        return;
      }
      if (actionableIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const curPos = actionableIndices.indexOf(activeIndex);
        const nextIdx =
          curPos === -1
            ? actionableIndices[0]
            : actionableIndices[(curPos + 1) % actionableIndices.length];
        setActiveIndex(nextIdx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = actionableIndices.indexOf(activeIndex);
        const nextIdx =
          curPos === -1
            ? actionableIndices[actionableIndices.length - 1]
            : actionableIndices[(curPos - 1 + actionableIndices.length) % actionableIndices.length];
        setActiveIndex(nextIdx);
      } else if (e.key === 'ArrowRight' && activeIndex >= 0) {
        const item = normalized[activeIndex];
        if (item?.type === 'submenu' && !item.disabled) {
          e.preventDefault();
          const btn = panelRef.current?.querySelector<HTMLButtonElement>(
            `[data-menu-idx="${activeIndex}"]`
          );
          if (btn) {
            setOpenSubmenu({
              id: item.id,
              rect: btn.getBoundingClientRect(),
              items: item.items,
              label: item.label,
            });
          }
        }
      } else if ((e.key === 'Enter' || e.key === ' ') && activeIndex >= 0) {
        const item = normalized[activeIndex];
        if (!item) return;
        if (item.type === 'item' && !item.disabled) {
          e.preventDefault();
          onCloseAll();
          item.onSelect();
        } else if (item.type === 'submenu' && !item.disabled) {
          e.preventDefault();
          const btn = panelRef.current?.querySelector<HTMLButtonElement>(
            `[data-menu-idx="${activeIndex}"]`
          );
          if (btn) {
            setOpenSubmenu({
              id: item.id,
              rect: btn.getBoundingClientRect(),
              items: item.items,
              label: item.label,
            });
          }
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [isSubmenu, openSubmenu, actionableIndices, activeIndex, normalized, onCloseAll]);

  if (normalized.length === 0) return null;

  return (
    <>
      <div
        ref={panelRef}
        role="menu"
        aria-label={ariaLabel}
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-[90] min-w-[216px] max-w-[300px] max-h-[calc(100vh-16px)] overflow-y-auto scroller rounded-xl border p-1.5 shadow-2xl text-xs select-none"
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          opacity: pos.ready ? 1 : 0,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
      >
        {normalized.map((item, idx) => {
          if (item.type === 'separator') {
            return (
              <div
                key={item.id ?? `sep-${idx}`}
                role="separator"
                aria-hidden="true"
                className="my-1 h-px"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              />
            );
          }

          if (item.type === 'label') {
            return (
              <div
                key={item.id ?? `lbl-${idx}`}
                className="px-2.5 py-1 text-[10.5px] font-semibold text-[var(--text-muted)] truncate flex items-center gap-1.5"
              >
                {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </div>
            );
          }

          if (item.type === 'submenu') {
            const isSubOpen = openSubmenu?.id === item.id;
            const isActive = activeIndex === idx || isSubOpen;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isSubOpen}
                data-menu-idx={idx}
                disabled={item.disabled}
                onMouseEnter={(e) => {
                  if (item.disabled) return;
                  setActiveIndex(idx);
                  setOpenSubmenu({
                    id: item.id,
                    rect: e.currentTarget.getBoundingClientRect(),
                    items: item.items,
                    label: item.label,
                  });
                }}
                onClick={(e) => {
                  if (item.disabled) return;
                  e.stopPropagation();
                  setOpenSubmenu({
                    id: item.id,
                    rect: e.currentTarget.getBoundingClientRect(),
                    items: item.items,
                    label: item.label,
                  });
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                  isActive ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  {item.icon && (
                    <span className="shrink-0 w-3.5 h-3.5 flex items-center justify-center text-[var(--text-secondary)]">
                      {item.icon}
                    </span>
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <ChevronRight
                  className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                  aria-hidden="true"
                />
              </button>
            );
          }

          const isActive = activeIndex === idx;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-menu-idx={idx}
              disabled={item.disabled}
              onMouseEnter={() => {
                setActiveIndex(idx);
                if (openSubmenu) setOpenSubmenu(null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (item.disabled) return;
                onCloseAll();
                item.onSelect();
              }}
              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2.5 text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${getToneClass(
                item.tone
              )} ${isActive && !item.disabled ? 'bg-[var(--bg-elevated)]' : ''}`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                {item.icon && (
                  <span
                    className={`shrink-0 w-3.5 h-3.5 flex items-center justify-center ${
                      item.tone === 'danger' || item.tone === 'warning' || item.tone === 'accent'
                        ? ''
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.icon}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </span>

              <span className="inline-flex items-center gap-1.5 shrink-0">
                {item.hint && (
                  <span className="text-[10px] text-[var(--text-muted)]">{item.hint}</span>
                )}
                {item.shortcut && (
                  <kbd className="font-mono text-[10px] text-[var(--text-muted)] opacity-85">
                    {item.shortcut}
                  </kbd>
                )}
                {item.checked && (
                  <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                )}
              </span>
            </button>
          );
        })}
      </div>

      {openSubmenu && (
        <MenuPanel
          x={openSubmenu.rect.right}
          y={openSubmenu.rect.top}
          anchorRect={openSubmenu.rect}
          items={openSubmenu.items}
          ariaLabel={openSubmenu.label}
          isSubmenu
          onCloseAll={onCloseAll}
          registerPanelEl={registerPanelEl}
        />
      )}
    </>
  );
}

export function ContextMenu({
  x,
  y,
  items,
  ariaLabel = 'Menu contextuel',
  onClose,
}: ContextMenuProps) {
  const panelsRef = useRef<Set<HTMLDivElement>>(new Set());

  const registerPanelEl = (el: HTMLDivElement | null) => {
    if (el) {
      panelsRef.current.add(el);
    } else {
      for (const node of Array.from(panelsRef.current)) {
        if (!document.body.contains(node)) {
          panelsRef.current.delete(node);
        }
      }
    }
  };

  useEffect(() => {
    const isInsideAnyPanel = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      for (const panel of panelsRef.current) {
        if (panel.contains(target)) return true;
      }
      return false;
    };

    const onPointerDown = (e: MouseEvent) => {
      if (!isInsideAnyPanel(e.target)) {
        onClose();
      }
    };
    const onScroll = (e: Event) => {
      if (!isInsideAnyPanel(e.target)) {
        onClose();
      }
    };
    const onResize = () => onClose();
    const onBlur = () => onClose();

    document.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <MenuPanel
      x={x}
      y={y}
      items={items}
      ariaLabel={ariaLabel}
      onCloseAll={onClose}
      registerPanelEl={registerPanelEl}
    />,
    document.body
  );
}
