import {
  ClipboardPaste,
  Columns2,
  Copy,
  Eraser,
  Rows2,
  Search,
  Square,
  TextSelect,
  X,
} from 'lucide-react';
import { ContextMenu, type ContextMenuItem } from '@/components/ui/ContextMenu';
import type { SplitDirection } from '@/components/terminal/splitLayout';

interface TerminalContextMenuProps {
  x: number;
  y: number;
  hasSelection: boolean;
  bridgeMode?: boolean;
  canSplit?: boolean;
  onCopy: () => void;
  onPaste: (stripTrailingNewline: boolean) => void;
  onSelectAll?: () => void;
  onSendInterrupt: () => void;
  onOpenSearch: () => void;
  onClear: () => void;
  onSplit?: (direction: SplitDirection) => void;
  onCloseTab?: () => void;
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
  onSelectAll,
  onSendInterrupt,
  onOpenSearch,
  onClear,
  onSplit,
  onCloseTab,
  onClose,
}: TerminalContextMenuProps) {
  const items: ContextMenuItem[] = [
    {
      type: 'item',
      id: 'copy',
      label: 'Copier la sélection',
      icon: <Copy className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
      shortcut: '⌘C',
      disabled: !hasSelection,
      onSelect: onCopy,
    },
    {
      type: 'item',
      id: 'paste-safe',
      label: bridgeMode ? 'Coller sans lancer' : 'Coller (sans Entrée)',
      icon: <ClipboardPaste className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
      shortcut: '⌘V',
      onSelect: () => onPaste(true),
    },
    {
      type: 'item',
      id: 'paste-raw',
      label: 'Coller brut',
      icon: <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />,
      onSelect: () => onPaste(false),
    },
    ...(onSelectAll
      ? [
          {
            type: 'item' as const,
            id: 'select-all',
            label: 'Tout sélectionner',
            icon: <TextSelect className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: onSelectAll,
          },
        ]
      : []),
    { type: 'separator' },
    {
      type: 'item',
      id: 'interrupt',
      label: bridgeMode ? 'Arrêter la commande en cours' : 'Signal SIGINT',
      icon: <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />,
      shortcut: 'Ctrl+C',
      tone: 'warning',
      onSelect: onSendInterrupt,
    },
    {
      type: 'item',
      id: 'search',
      label: 'Rechercher dans le terminal',
      icon: <Search className="w-3.5 h-3.5" aria-hidden="true" />,
      shortcut: '⌘F',
      onSelect: onOpenSearch,
    },
    ...(canSplit && onSplit
      ? [
          { type: 'separator' as const },
          {
            type: 'item' as const,
            id: 'split-h',
            label: 'Scinder à droite',
            icon: <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />,
            shortcut: '⌘D',
            onSelect: () => onSplit('horizontal'),
          },
          {
            type: 'item' as const,
            id: 'split-v',
            label: 'Scinder en bas',
            icon: <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />,
            shortcut: '⌘⇧D',
            onSelect: () => onSplit('vertical'),
          },
        ]
      : []),
    { type: 'separator' },
    {
      type: 'item',
      id: 'clear',
      label: "Effacer l'affichage",
      icon: <Eraser className="w-3.5 h-3.5" aria-hidden="true" />,
      shortcut: '⌘K',
      onSelect: onClear,
    },
    ...(onCloseTab
      ? [
          {
            type: 'item' as const,
            id: 'close-tab',
            label: "Fermer l'onglet",
            icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
            shortcut: '⌘W',
            tone: 'danger' as const,
            onSelect: onCloseTab,
          },
        ]
      : []),
  ];

  return (
    <ContextMenu
      x={x}
      y={y}
      items={items}
      ariaLabel="Actions du terminal"
      onClose={onClose}
    />
  );
}
