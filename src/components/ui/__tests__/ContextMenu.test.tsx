// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  ContextMenu,
  normalizeContextMenuItems,
  type ContextMenuItem,
} from '@/components/ui/ContextMenu';
import { ContextMenuProvider, useContextMenu } from '@/context/ContextMenuContext';

afterEach(cleanup);

describe('ContextMenu', () => {
  it('normalizes leading, trailing, consecutive separators and empty submenus', () => {
    const items: ContextMenuItem[] = [
      { type: 'separator' },
      { type: 'item', id: 'a', label: 'A', onSelect: vi.fn() },
      { type: 'separator' },
      { type: 'separator' },
      { type: 'submenu', id: 'empty', label: 'Empty', items: [{ type: 'separator' }] },
      { type: 'item', id: 'b', label: 'B', onSelect: vi.fn() },
      { type: 'separator' },
    ];
    const normalized = normalizeContextMenuItems(items);
    expect(normalized.map((i) => i.type)).toEqual(['item', 'separator', 'item']);
  });

  it('renders via portal, invokes onSelect, closes on click and Escape, and ignores disabled items', () => {
    const onFirst = vi.fn();
    const onDisabled = vi.fn();
    const onClose = vi.fn();

    render(
      <ContextMenu
        x={120}
        y={80}
        ariaLabel="Test Menu"
        onClose={onClose}
        items={[
          { type: 'item', id: 'first', label: 'Scinder à droite', onSelect: onFirst },
          {
            type: 'item',
            id: 'disabled',
            label: 'Action indisponible',
            disabled: true,
            onSelect: onDisabled,
          },
        ]}
      />
    );

    const menu = screen.getByRole('menu', { name: 'Test Menu' });
    expect(menu.parentElement).toBe(document.body);

    fireEvent.click(screen.getByRole('menuitem', { name: 'Action indisponible' }));
    expect(onDisabled).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Scinder à droite' }));
    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports keyboard navigation (ArrowDown + Enter) and Escape to close', () => {
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    const onClose = vi.fn();

    render(
      <ContextMenu
        x={50}
        y={50}
        ariaLabel="Keyboard Menu"
        onClose={onClose}
        items={[
          { type: 'item', id: 'first', label: 'Première action', onSelect: onFirst },
          { type: 'item', id: 'second', label: 'Deuxième action', onSelect: onSecond },
        ]}
      />
    );

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onSecond).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('opens submenus on hover/click and executes child items', () => {
    const onChild = vi.fn();
    const onClose = vi.fn();

    render(
      <ContextMenu
        x={50}
        y={50}
        ariaLabel="Root Menu"
        onClose={onClose}
        items={[
          {
            type: 'submenu',
            id: 'move',
            label: 'Déplacer vers…',
            items: [{ type: 'item', id: 'done', label: 'Terminé', onSelect: onChild }],
          },
        ]}
      />
    );

    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Déplacer vers…' }));
    const childBtn = screen.getByRole('menuitem', { name: 'Terminé' });
    fireEvent.click(childBtn);
    expect(onChild).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ContextMenuProvider', () => {
  function DemoHost() {
    const { openContextMenu } = useContextMenu();
    return (
      <div>
        <button
          type="button"
          onContextMenu={(e) =>
            openContextMenu(e, [{ type: 'item', id: 'split', label: 'Scinder', onSelect: vi.fn() }])
          }
        >
          Onglet Git
        </button>
        <div data-testid="chrome-area">Fond UI</div>
        <input aria-label="Champ texte" />
      </div>
    );
  }

  it('opens custom menu on target and suppresses raw WebView menu on UI chrome while preserving inputs', () => {
    render(
      <ContextMenuProvider>
        <DemoHost />
      </ContextMenuProvider>
    );

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Onglet Git' }), {
      clientX: 100,
      clientY: 60,
    });
    expect(screen.getByRole('menuitem', { name: 'Scinder' })).toBeInTheDocument();

    const chromeEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    screen.getByTestId('chrome-area').dispatchEvent(chromeEvent);
    expect(chromeEvent.defaultPrevented).toBe(true);

    const inputEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    screen.getByLabelText('Champ texte').dispatchEvent(inputEvent);
    expect(inputEvent.defaultPrevented).toBe(false);
  });
});
