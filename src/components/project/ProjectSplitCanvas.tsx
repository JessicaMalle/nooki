import { useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Columns2,
  GitBranch,
  Kanban,
  LayoutGrid,
  Maximize2,
  NotebookPen,
  Rows2,
  Terminal as TerminalIcon,
  Users,
  X,
} from 'lucide-react';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import {
  DEFAULT_BOTTOM_TERMINAL_RATIO,
  MAX_UPPER_PROJECT_PANES,
  countProjectLeaves,
  type ProjectSplitDirection,
  type ProjectViewLeaf,
  type ProjectViewNode,
  type ProjectViewSplit,
} from '@/components/project/projectSplitLayout';
import type { ProjectTabMode } from '@/types';

export interface ProjectViewOption {
  id: ProjectTabMode;
  label: string;
}

interface ProjectSplitCanvasProps {
  root: ProjectViewNode;
  focusedPaneId: string;
  availableViews: ProjectViewOption[];
  bottomTerminalOpen: boolean;
  bottomTerminalRatio: number;
  renderView: (view: ProjectTabMode, paneId: string) => React.ReactNode;
  renderBottomTerminal: () => React.ReactNode;
  onFocusPane: (paneId: string) => void;
  onChangePaneView: (paneId: string, nextView: ProjectTabMode) => void;
  onSplitPane: (paneId: string, direction: ProjectSplitDirection) => void;
  onMaximizePane: (paneId: string) => void;
  onClosePane: (paneId: string) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onResizeBottomTerminal: (ratio: number) => void;
}

function getViewIcon(view: ProjectTabMode) {
  switch (view) {
    case 'git':
      return GitBranch;
    case 'docs':
      return BookOpen;
    case 'tickets':
      return Kanban;
    case 'tasks':
      return CheckSquare;
    case 'terminal':
      return TerminalIcon;
    case 'linked_notes':
      return NotebookPen;
    case 'collaboration':
      return Users;
  }
}

function SplitNodeBranch({
  node,
  renderNode,
  onResizeSplit,
}: {
  node: ProjectViewSplit;
  renderNode: (child: ProjectViewNode) => React.ReactNode;
  onResizeSplit: (splitId: string, ratio: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const isHorizontal = node.direction === 'horizontal';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    document.documentElement.setAttribute('data-dragging', 'true');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (isHorizontal && rect.width > 0) {
      onResizeSplit(node.id, (e.clientX - rect.left) / rect.width);
    } else if (!isHorizontal && rect.height > 0) {
      onResizeSplit(node.id, (e.clientY - rect.top) / rect.height);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    document.documentElement.removeAttribute('data-dragging');
  };

  return (
    <div
      ref={containerRef}
      className={`flex-1 flex min-w-0 min-h-0 overflow-hidden ${
        isHorizontal ? 'flex-row' : 'flex-col'
      }`}
    >
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flexGrow: node.ratio, flexShrink: 1, flexBasis: 0 }}
      >
        {renderNode(node.first)}
      </div>

      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        aria-label={
          isHorizontal
            ? 'Redimensionner les vues gauche et droite'
            : 'Redimensionner les vues haut et bas'
        }
        title="Glisser pour redimensionner · Double-cliquer pour 50/50"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => onResizeSplit(node.id, 0.5)}
        className={`nooki-project-splitter shrink-0 flex items-center justify-center select-none touch-none ${
          isHorizontal ? 'w-1.5 cursor-col-resize' : 'h-1.5 cursor-row-resize'
        } ${dragging ? 'is-dragging' : ''}`}
      >
        <span
          className={`rounded-full transition-colors ${
            isHorizontal ? 'w-[1.5px] h-full' : 'h-[1.5px] w-full'
          }`}
          style={{
            backgroundColor: dragging ? 'var(--accent)' : 'var(--border-strong)',
          }}
        />
      </div>

      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flexGrow: 1 - node.ratio, flexShrink: 1, flexBasis: 0 }}
      >
        {renderNode(node.second)}
      </div>
    </div>
  );
}

export function ProjectSplitCanvas({
  root,
  focusedPaneId,
  availableViews,
  bottomTerminalOpen,
  bottomTerminalRatio,
  renderView,
  renderBottomTerminal,
  onFocusPane,
  onChangePaneView,
  onSplitPane,
  onMaximizePane,
  onClosePane,
  onResizeSplit,
  onResizeBottomTerminal,
}: ProjectSplitCanvasProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const [draggingBottom, setDraggingBottom] = useState(false);
  const { openContextMenu } = useContextMenu();

  const upperPaneCount = countProjectLeaves(root);
  const showPaneChrome = upperPaneCount > 1;
  const canSplitMore = upperPaneCount < MAX_UPPER_PROJECT_PANES && availableViews.length > 1;

  const handleBottomPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingBottom(true);
    document.documentElement.setAttribute('data-dragging', 'true');
  };

  const handleBottomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingBottom) return;
    const rect = outerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const bottomFraction = (rect.bottom - e.clientY) / rect.height;
    onResizeBottomTerminal(bottomFraction);
  };

  const endBottomDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingBottom) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingBottom(false);
    document.documentElement.removeAttribute('data-dragging');
  };

  const renderLeaf = (leaf: ProjectViewLeaf) => {
    const isFocused = leaf.paneId === focusedPaneId;
    const Icon = getViewIcon(leaf.view);

    return (
      <section
        key={leaf.paneId}
        onMouseDown={() => {
          if (!isFocused) onFocusPane(leaf.paneId);
        }}
        className="nooki-project-pane relative flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden"
        style={{
          boxShadow:
            showPaneChrome && isFocused ? 'inset 0 2px 0 0 var(--accent)' : undefined,
        }}
      >
        {showPaneChrome && (
          <div
            onContextMenu={(e) => {
              const switchItems: ContextMenuItem[] = availableViews.map((opt) => ({
                type: 'item',
                id: `switch-${opt.id}`,
                label: opt.label,
                checked: opt.id === leaf.view,
                onSelect: () => onChangePaneView(leaf.paneId, opt.id),
              }));
              const items: ContextMenuItem[] = [
                {
                  type: 'submenu',
                  id: 'change-view',
                  label: 'Changer la vue du volet',
                  icon: <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                  items: switchItems,
                },
                ...(canSplitMore
                  ? [
                      { type: 'separator' as const },
                      {
                        type: 'item' as const,
                        id: 'split-h',
                        label: 'Scinder à droite',
                        icon: <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />,
                        onSelect: () => onSplitPane(leaf.paneId, 'horizontal'),
                      },
                      {
                        type: 'item' as const,
                        id: 'split-v',
                        label: 'Empiler en bas',
                        icon: <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />,
                        onSelect: () => onSplitPane(leaf.paneId, 'vertical'),
                      },
                    ]
                  : []),
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'maximize',
                  label: 'Afficher en plein écran',
                  icon: <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />,
                  onSelect: () => onMaximizePane(leaf.paneId),
                },
                {
                  type: 'item',
                  id: 'close',
                  label: 'Fermer ce volet',
                  icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
                  tone: 'danger',
                  onSelect: () => onClosePane(leaf.paneId),
                },
              ];
              openContextMenu(e, items, { ariaLabel: 'Actions du volet scindé' });
            }}
            className={`h-7 px-2.5 border-b flex items-center justify-between gap-2 shrink-0 select-none text-[11px] transition-colors ${
              isFocused ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-muted)]'
            }`}
            style={{
              backgroundColor: isFocused ? 'var(--bg-elevated)' : 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Icon
                className={`w-3 h-3 shrink-0 ${
                  isFocused ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
                aria-hidden="true"
              />
              <select
                aria-label="Vue affichée dans ce volet"
                value={leaf.view}
                onChange={(e) => onChangePaneView(leaf.paneId, e.target.value as ProjectTabMode)}
                className="bg-transparent font-medium outline-none cursor-pointer truncate max-w-[140px]"
              >
                {availableViews.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {canSplitMore && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSplitPane(leaf.paneId, 'horizontal');
                    }}
                    title="Scinder ce volet à droite"
                    aria-label="Scinder ce volet à droite"
                    className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Columns2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSplitPane(leaf.paneId, 'vertical');
                    }}
                    title="Empiler une autre vue sous ce volet"
                    aria-label="Empiler une autre vue sous ce volet"
                    className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Rows2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMaximizePane(leaf.paneId);
                }}
                title="Afficher cette vue en plein écran"
                aria-label="Maximiser ce volet"
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePane(leaf.paneId);
                }}
                title="Fermer ce volet scindé"
                aria-label="Fermer ce volet"
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <div className="relative flex-1 flex min-w-0 min-h-0 overflow-hidden">
          {renderView(leaf.view, leaf.paneId)}
        </div>
      </section>
    );
  };

  const renderNode = (node: ProjectViewNode): React.ReactNode => {
    if (node.type === 'leaf') return renderLeaf(node);
    return (
      <SplitNodeBranch
        key={node.id}
        node={node}
        renderNode={renderNode}
        onResizeSplit={onResizeSplit}
      />
    );
  };

  return (
    <div ref={outerRef} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Upper multi-view canvas */}
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={
          bottomTerminalOpen
            ? { flexGrow: 1 - bottomTerminalRatio, flexShrink: 1, flexBasis: 0 }
            : { flex: '1 1 0%' }
        }
      >
        {renderNode(root)}
      </div>

      {/* Resizable horizontal tier ("Étage Terminal") */}
      {bottomTerminalOpen && (
        <>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Redimensionner l'Étage Terminal"
            title="Glisser pour ajuster la hauteur de l'Étage Terminal · Double-cliquer pour réinitialiser"
            onPointerDown={handleBottomPointerDown}
            onPointerMove={handleBottomPointerMove}
            onPointerUp={endBottomDrag}
            onPointerCancel={endBottomDrag}
            onDoubleClick={() => onResizeBottomTerminal(DEFAULT_BOTTOM_TERMINAL_RATIO)}
            className={`nooki-project-splitter shrink-0 h-1.5 cursor-row-resize flex items-center justify-center select-none touch-none ${
              draggingBottom ? 'is-dragging' : ''
            }`}
          >
            <span
              className="h-[1.5px] w-full transition-colors"
              style={{
                backgroundColor: draggingBottom ? 'var(--accent)' : 'var(--border-strong)',
              }}
            />
          </div>

          <section
            aria-label="Étage Terminal du projet"
            className="nooki-project-pane flex min-w-0 min-h-0 overflow-hidden"
            style={{ flexGrow: bottomTerminalRatio, flexShrink: 1, flexBasis: 0 }}
          >
            {renderBottomTerminal()}
          </section>
        </>
      )}
    </div>
  );
}
