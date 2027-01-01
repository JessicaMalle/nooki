import { useEffect, useRef } from 'react';
import {
  ClipboardPaste,
  Columns2,
  Copy,
  Eraser,
  Rows2,
  Search,
  Square,
} from 'lucide-react';
import type { SplitDirection } from '@/components/terminal/splitLayout';

interface TerminalContextMenuProps {
  x: number;
  y: number;
  hasSelection: boolean;
  bridgeMode?: boolean;
  canSplit?: boolean;
  onCopy: () => void;
  onPaste: (stripTrailingNewline: boolean) => void;
  onSendInterrupt: () => void;
  onOpenSearch: () => void;
  onClear: () => void;
  onSplit?: (direction: SplitDirection) => void;
  onClose: () => void;
}

export function TerminalContextMenu({
  x,
  y,
  hasSelection,
  bridgeMode = true,
  canSplit = false,
  onCopy,
  onPaste,
  onSendInterrupt,
  onOpenSearch,
  onClear,
  onSplit,
  onClose,
}: TerminalContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const clampedX =
    typeof window !== 'undefined' ? Math.min(x, Math.max(16, window.innerWidth - 264)) : x;
  const clampedY =
    typeof window !== 'undefined' ? Math.min(y, Math.max(16, window.innerHeight - 290)) : y;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Actions du terminal"
      className="fixed z-50 w-64 rounded-xl border p-1.5 shadow-2xl text-xs select-none"
      style={{
        left: `${clampedX}px`,
        top: `${clampedY}px`,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      <button
        type="button"
        role="menuitem"
        disabled={!hasSelection}
        onClick={() => {
          onCopy();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2">
          <Copy className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Copier la sélection</span>
        </span>
        <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘C</kbd>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onPaste(true);
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-2">
          <ClipboardPaste className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>{bridgeMode ? 'Coller sans lancer' : 'Coller (sans Entrée)'}</span>
        </span>
        <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘V</kbd>
      </button>

      <div
        className="my-1 h-px"
        style={{ backgroundColor: 'var(--border-subtle)' }}
        aria-hidden="true"
      />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onSendInterrupt();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] text-[var(--status-warning)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
          <span>{bridgeMode ? 'Arrêter la commande en cours' : 'Signal SIGINT'}</span>
        </span>
        <kbd className="font-mono text-[10px] opacity-80">Ctrl+C</kbd>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onOpenSearch();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
          <span>Rechercher dans le terminal</span>
        </span>
        <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘F</kbd>
      </button>

      {canSplit && onSplit && (
        <>
          <div
            className="my-1 h-px"
            style={{ backgroundColor: 'var(--border-subtle)' }}
            aria-hidden="true"
          />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onSplit('horizontal');
              onClose();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Columns2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
              <span>Scinder à droite</span>
            </span>
            <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘D</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onSplit('vertical');
              onClose();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Rows2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
              <span>Scinder en bas</span>
            </span>
            <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘⇧D</kbd>
          </button>
        </>
      )}

      <div
        className="my-1 h-px"
        style={{ backgroundColor: 'var(--border-subtle)' }}
        aria-hidden="true"
      />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClear();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-2">
          <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Effacer l&apos;affichage</span>
        </span>
        <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘K</kbd>
      </button>
    </div>
  );
}
