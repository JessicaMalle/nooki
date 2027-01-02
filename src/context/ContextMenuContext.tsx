import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ContextMenu,
  normalizeContextMenuItems,
  type ContextMenuItem,
} from '@/components/ui/ContextMenu';

interface OpenContextMenuOptions {
  ariaLabel?: string;
}

interface ActiveContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
  ariaLabel?: string;
}

interface ContextMenuContextValue {
  openContextMenu: (
    e: React.MouseEvent | { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void },
    items: ContextMenuItem[],
    options?: OpenContextMenuOptions
  ) => void;
  closeContextMenu: () => void;
}

const NOOP_CONTEXT: ContextMenuContextValue = {
  openContextMenu: () => {},
  closeContextMenu: () => {},
};

const ContextMenuContext = createContext<ContextMenuContextValue>(NOOP_CONTEXT);

function isEditableOrSelectedTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement) {
    if (
      target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], .cm-editor, .ProseMirror'
      )
    ) {
      return true;
    }
  }
  const selection = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
  return Boolean(selection && selection.trim().length > 0);
}

export function ContextMenuProvider({ children }: { children: React.ReactNode }) {
  const [menu, setMenu] = useState<ActiveContextMenuState | null>(null);

  const closeContextMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const openContextMenu = useCallback(
    (
      e:
        | React.MouseEvent
        | {
            clientX: number;
            clientY: number;
            preventDefault?: () => void;
            stopPropagation?: () => void;
          },
      items: ContextMenuItem[],
      options?: OpenContextMenuOptions
    ) => {
      e.preventDefault?.();
      e.stopPropagation?.();
      const normalized = normalizeContextMenuItems(items);
      if (normalized.length === 0) {
        setMenu(null);
        return;
      }
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: normalized,
        ariaLabel: options?.ariaLabel,
      });
    },
    []
  );

  // Global guard: suppress raw WebView context menu ("Reload / Inspect") on UI chrome,
  // while preserving native OS text-editing menus in inputs, editors, and text selections.
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (isEditableOrSelectedTarget(e.target)) {
        setMenu(null);
        return;
      }
      e.preventDefault();
      setMenu(null);
    };
    window.addEventListener('contextmenu', onGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', onGlobalContextMenu);
  }, []);

  const value = useMemo(
    () => ({ openContextMenu, closeContextMenu }),
    [openContextMenu, closeContextMenu]
  );

  return (
    <ContextMenuContext.Provider value={value}>
      {children}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          ariaLabel={menu.ariaLabel}
          onClose={closeContextMenu}
        />
      )}
    </ContextMenuContext.Provider>
  );
}

export function useContextMenu(): ContextMenuContextValue {
  return useContext(ContextMenuContext);
}
