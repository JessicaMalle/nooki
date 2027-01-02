import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpFromLine,
  Check,
  Columns3,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GripVertical,
  LayoutGrid,
  Palette,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useActiveDrag, useDraggable, useDropTarget } from '@/context/DragDropContext';
import { writeClipboardText } from '@/lib/clipboard';
import { api } from '@/lib/tauri';
import type { DragPayload, DropPosition } from '@/lib/dragDrop';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById, PROJECT_COLORS } from '@/lib/projectIcons';
import {
  computeReorderedIds,
  formatShortDiskPath,
  getProjectMetrics,
  SORT_MODE_LABELS,
  sortProjects,
} from '@/lib/projectOrganization';
import type {
  InitialsMode,
  ProjectGroup,
  ProjectSortMode,
  RepoSummary,
  SpaceEntry,
} from '@/types';

type ViewMode = 'board' | 'grid';

type FilterScope =
  | { kind: 'all' }
  | { kind: 'pinned' }
  | { kind: 'active' }
  | { kind: 'drift' }
  | { kind: 'ungrouped' }
  | { kind: 'group'; groupId: string };

export interface MoveProjectDropInput {
  spaceId: string;
  updateGroup?: boolean;
  targetGroupId?: string | null;
  pinned?: boolean | null;
  orderedIds?: string[] | null;
  toastMessage?: string;
}

export interface ProjectsHubViewProps {
  projects: SpaceEntry[];
  groups: ProjectGroup[];
  sortMode: ProjectSortMode;
  railGrouped: boolean;
  activeSpaceId: string | null;
  repoSummaries: Map<string, RepoSummary>;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  onOpenProject: (spaceId: string) => void;
  onDetachProject: (spaceId: string) => void;
  onRenameProject: (spaceId: string) => void;
  onCustomizeProject: (spaceId: string) => void;
  onAddProject: () => void;
  onChangeRailPrefs: (sortMode: ProjectSortMode, grouped: boolean) => Promise<void>;
  onTogglePin: (spaceId: string) => Promise<void>;
  onMoveProjectDrop: (params: MoveProjectDropInput) => Promise<void>;
  onCreateGroup: (name: string, color: string | null, emoji: string | null) => Promise<void>;
  onRequestCreateGroupWithProjects: (projectIds: string[]) => void;
  onUpdateGroup: (
    groupId: string,
    name: string,
    color: string | null,
    emoji: string | null
  ) => Promise<void>;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onReorderProjectGroups: (orderedGroupIds: string[]) => Promise<void>;
  onAutoGroupByFolder: () => Promise<void>;
}

function hexWithAlpha(hex: string | null | undefined, alpha: number): string {
  const clean = (hex || '#7c3aed').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(124, 58, 237, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Draggable + Droppable Project Card ────────────────────────────────────────

interface ProjectCardProps {
  proj: SpaceEntry;
  compact: boolean;
  isActive: boolean;
  summary: RepoSummary | undefined;
  iconUrl: string | undefined;
  initialsMode: InitialsMode;
  groups: ProjectGroup[];
  allowMerge: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
  onRename: () => void;
  onCustomize: () => void;
  onDetach: () => void;
  onMoveToGroup: (groupId: string | null, pinned?: boolean | null) => void;
  onDropProjectOnSelf: (dragged: Extract<DragPayload, { kind: 'project' }>, pos: DropPosition) => void;
}

function ProjectCard({
  proj,
  compact,
  isActive,
  summary,
  iconUrl,
  initialsMode,
  groups,
  allowMerge,
  onOpen,
  onTogglePin,
  onRename,
  onCustomize,
  onDetach,
  onMoveToGroup,
  onDropProjectOnSelf,
}: ProjectCardProps) {
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const moveMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moveMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!moveMenuRef.current?.contains(e.target as Node)) setMoveMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoveMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moveMenuOpen]);

  const metrics = getProjectMetrics(summary);
  const LucideIcon = iconUrl ? null : getLucideIconById(proj.lucide_icon);
  const bg = proj.color || '#7c3aed';
  const fg = getContrastForeground(bg);
  const initials = computeProjectInitials(proj.name, initialsMode);

  const payload = useMemo<DragPayload>(
    () => ({
      kind: 'project',
      spaceId: proj.id,
      name: proj.name,
      color: proj.color,
      groupId: proj.group_id,
      pinned: proj.pinned,
      initials,
      iconUrl,
    }),
    [proj.id, proj.name, proj.color, proj.group_id, proj.pinned, initials, iconUrl]
  );

  const { isDragging, dragHandlers } = useDraggable(payload);
  const { openContextMenu } = useContextMenu();

  const { ref: dropRef, isOver, dropPosition } = useDropTarget({
    id: `hub:card:${proj.id}`,
    mode: allowMerge ? 'sortable-y-merge' : 'sortable-y',
    priority: 10,
    accepts: (p) => p.kind === 'project' && p.spaceId !== proj.id,
    allowMerge: (p) => allowMerge && p.kind === 'project' && !proj.pinned && !proj.group_id && p.spaceId !== proj.id,
    getLabel: (p, pos) => {
      if (p.kind !== 'project') return null;
      if (pos === 'merge') return `✨ Créer un groupe avec « ${proj.name} »`;
      return pos === 'before' ? `↑ Avant « ${proj.name} »` : `↓ Après « ${proj.name} »`;
    },
    onDrop: (p, pos) => {
      if (p.kind === 'project') onDropProjectOnSelf(p, pos);
    },
  });

  const dropClass =
    isOver && dropPosition === 'before'
      ? 'dnd-line-before'
      : isOver && dropPosition === 'after'
        ? 'dnd-line-after'
        : isOver && dropPosition === 'merge'
          ? 'dnd-merge-target'
          : '';

  return (
    <div
      ref={dropRef}
      {...dragHandlers}
      onContextMenu={(e) => {
        const groupSubItems: ContextMenuItem[] = [
          {
            type: 'item',
            id: 'group-none',
            label: 'Hors groupe',
            checked: !proj.group_id,
            onSelect: () => onMoveToGroup(null),
          },
          ...groups.map((g) => ({
            type: 'item' as const,
            id: `group-${g.id}`,
            label: g.name,
            checked: proj.group_id === g.id,
            onSelect: () => onMoveToGroup(g.id),
          })),
        ];

        const items: ContextMenuItem[] = [
          { type: 'label', label: proj.name },
          {
            type: 'item',
            id: 'open',
            label: 'Ouvrir le projet',
            icon: <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
            onSelect: onOpen,
          },
          {
            type: 'item',
            id: 'detach',
            label: 'Détacher dans une fenêtre',
            icon: <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: onDetach,
          },
          {
            type: 'item',
            id: 'pin',
            label: proj.pinned ? 'Désépingler' : 'Épingler en haut',
            icon: <Star className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
            onSelect: onTogglePin,
          },
          { type: 'separator' },
          {
            type: 'item',
            id: 'rename',
            label: 'Renommer projet / dossier…',
            icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: onRename,
          },
          {
            type: 'item',
            id: 'customize',
            label: 'Apparence & icône…',
            icon: <Palette className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: onCustomize,
          },
          ...(groups.length > 0
            ? [
                {
                  type: 'submenu' as const,
                  id: 'move-group',
                  label: 'Déplacer vers groupe',
                  icon: <Folder className="w-3.5 h-3.5" aria-hidden="true" />,
                  items: groupSubItems,
                },
              ]
            : []),
          { type: 'separator' },
          {
            type: 'item',
            id: 'copy-path',
            label: 'Copier le chemin',
            icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: () => {
              void writeClipboardText(proj.path).catch(() => {});
            },
          },
          {
            type: 'item',
            id: 'reveal-finder',
            label: 'Ouvrir dans le Finder',
            icon: <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />,
            onSelect: () => {
              void api.revealInFileManager(proj.path).catch(() => {});
            },
          },
        ];
        openContextMenu(e, items, { ariaLabel: `Actions du projet ${proj.name}` });
      }}
      data-testid={`hub-project-card-${proj.id}`}
      className={`group relative rounded-2xl border transition-all select-none ${
        compact ? 'p-3' : 'p-3.5'
      } ${isDragging ? 'dnd-source-active' : ''} ${dropClass} ${
        isActive ? 'ring-1 ring-[var(--accent)]' : 'hover:border-[var(--border-strong)]'
      }`}
      style={{
        backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
        borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
      }}
    >
      <div className="flex items-start gap-2.5">
        {/* Explicit tactile drag grip */}
        <span
          aria-hidden="true"
          className="dnd-handle mt-1 -ml-1 p-0.5 rounded text-[var(--text-muted)] opacity-45 group-hover:opacity-100 transition-opacity shrink-0"
          title="Glisser pour déplacer"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </span>

        {/* Clickable project identity -> opens project */}
        <button
          type="button"
          data-drag-allow
          onClick={onOpen}
          className="flex-1 flex items-start gap-2.5 text-left min-w-0 cursor-pointer"
        >
          <div
            className={`${
              compact ? 'w-9 h-9 rounded-xl text-[11px]' : 'w-10 h-10 rounded-xl text-xs'
            } flex items-center justify-center font-semibold shrink-0 shadow-xs overflow-hidden`}
            style={{
              backgroundColor: iconUrl ? 'var(--bg-elevated)' : bg,
              color: fg,
            }}
          >
            {iconUrl ? (
              <img
                src={iconUrl}
                alt=""
                className="w-full h-full block object-cover pointer-events-none"
              />
            ) : LucideIcon ? (
              <LucideIcon className="w-4 h-4 pointer-events-none" aria-hidden="true" />
            ) : (
              <span className="pointer-events-none">{initials}</span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-[13px] leading-snug truncate">{proj.name}</span>
              {isActive && (
                <span
                  className="px-1.5 py-0.5 rounded-md text-[9px] font-semibold uppercase tracking-wide shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  ouvert
                </span>
              )}
            </div>
            <div
              title={proj.path}
              className="text-[10.5px] font-mono text-[var(--text-muted)] truncate mt-0.5"
            >
              {formatShortDiskPath(proj.path)}
            </div>

            {/* Live Git + Doc Status Badges */}
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {summary?.branch && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono max-w-[140px] truncate"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <GitBranch className="w-2.5 h-2.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                  <span className="truncate">{summary.branch}</span>
                </span>
              )}

              {metrics.dirtyCount > 0 && (
                <span
                  className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-white"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  {metrics.dirtyCount} modif{metrics.dirtyCount > 1 ? 's' : ''}
                </span>
              )}

              {metrics.aheadCount > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <ArrowUpFromLine className="w-2.5 h-2.5" aria-hidden="true" />
                  {metrics.aheadCount}
                </span>
              )}

              {metrics.hasDrift && (
                <span
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium"
                  style={{
                    backgroundColor: 'rgba(217, 119, 6, 0.12)',
                    color: 'var(--status-warning)',
                  }}
                >
                  <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                  drift
                </span>
              )}

              {metrics.dirtyCount === 0 && metrics.aheadCount === 0 && !metrics.hasDrift && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--status-success)]">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  propre
                </span>
              )}
            </div>
          </div>
        </button>
      </div>

      {/* Hover / keyboard-focus action bar (Modern Web Guidance accessible actions) */}
      <div
        className="mt-2.5 pt-2 border-t flex items-center justify-between gap-1 opacity-80 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {/* Keyboard-accessible Move to group menu */}
        <div className="relative" ref={moveMenuRef}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={moveMenuOpen}
            aria-label={`Déplacer ${proj.name} vers un groupe`}
            onClick={() => setMoveMenuOpen((v) => !v)}
            className="h-6 px-2 rounded-lg text-[11px] inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
            <span>Déplacer</span>
          </button>

          {moveMenuOpen && (
            <div
              role="menu"
              aria-label={`Destinations pour ${proj.name}`}
              className="absolute left-0 bottom-full mb-1 z-40 min-w-[190px] rounded-xl border p-1 shadow-xl text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoveMenuOpen(false);
                  onMoveToGroup(proj.group_id, !proj.pinned);
                }}
                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Star className="w-3 h-3 text-amber-500" />
                  {proj.pinned ? 'Retirer des favoris' : 'Épingler en favori'}
                </span>
                {proj.pinned && <Check className="w-3 h-3 text-[var(--accent)]" />}
              </button>

              <hr
                aria-hidden="true"
                className="my-1 border-0 border-t"
                style={{ borderColor: 'var(--border-subtle)' }}
              />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoveMenuOpen(false);
                  onMoveToGroup(null, false);
                }}
                className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left text-[var(--text-muted)] cursor-pointer"
              >
                <span>Hors groupe</span>
                {!proj.pinned && !proj.group_id && <Check className="w-3 h-3 text-[var(--accent)]" />}
              </button>

              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoveMenuOpen(false);
                    onMoveToGroup(g.id, false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    {g.emoji ? (
                      <span>{g.emoji}</span>
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: g.color || '#7c3aed' }}
                      />
                    )}
                    <span className="truncate">{g.name}</span>
                  </span>
                  {!proj.pinned && proj.group_id === g.id && (
                    <Check className="w-3 h-3 text-[var(--accent)] shrink-0" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onTogglePin}
            title={proj.pinned ? 'Retirer des favoris' : 'Épingler en favori'}
            aria-label={proj.pinned ? `Retirer ${proj.name} des favoris` : `Épingler ${proj.name}`}
            className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              proj.pinned
                ? 'text-amber-500 bg-amber-500/10'
                : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${proj.pinned ? 'fill-current' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onRename}
            title="Renommer le projet / dossier disque"
            aria-label={`Renommer ${proj.name}`}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={onCustomize}
            title="Apparence & icône"
            aria-label={`Apparence de ${proj.name}`}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Palette className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={onDetach}
            title="Ouvrir dans une fenêtre séparée"
            aria-label={`Détacher ${proj.name}`}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Board Column (Pinned, Group, or Ungrouped) ────────────────────────────────

interface BoardColumnProps {
  columnId: string;
  title: string;
  emoji?: string | null;
  color?: string | null;
  group?: ProjectGroup;
  items: SpaceEntry[];
  emptyHint: string;
  dropLabel: string;
  onDropProject: (dragged: Extract<DragPayload, { kind: 'project' }>) => void;
  onDropGroupOnSelf?: (draggedGroupId: string, pos: DropPosition) => void;
  onEditGroup?: () => void;
  onDeleteGroup?: () => void;
  renderCard: (proj: SpaceEntry) => React.ReactNode;
}

function BoardColumn({
  columnId,
  title,
  emoji,
  color,
  group,
  items,
  emptyHint,
  dropLabel,
  onDropProject,
  onDropGroupOnSelf,
  onEditGroup,
  onDeleteGroup,
  renderCard,
}: BoardColumnProps) {
  const accentColor = color || '#7c3aed';

  const groupPayload = useMemo<DragPayload>(
    () =>
      group
        ? {
            kind: 'project_group',
            groupId: group.id,
            name: group.name,
            color: group.color,
            emoji: group.emoji,
          }
        : { kind: 'project_group', groupId: '', name: '', color: null, emoji: null },
    [group]
  );

  const { isDragging: isDraggingCol, dragHandlers: colDragHandlers } = useDraggable(groupPayload, {
    disabled: !group,
  });

  // Drop target for projects inside this column
  const { ref: bodyDropRef, isOver: isProjectOver, isValidTarget: acceptsProject } = useDropTarget({
    id: `hub:col:${columnId}`,
    mode: 'container',
    priority: 4,
    accepts: (p) => p.kind === 'project',
    getLabel: () => dropLabel,
    onDrop: (p) => {
      if (p.kind === 'project') onDropProject(p);
    },
  });

  // Drop target for reordering group columns horizontally
  const { ref: colDropRef, isOver: isGroupOver, dropPosition: groupDropPos } = useDropTarget({
    id: `hub:col-order:${columnId}`,
    mode: 'sortable-x',
    priority: 6,
    disabled: !group || !onDropGroupOnSelf,
    accepts: (p) => Boolean(group && p.kind === 'project_group' && p.groupId !== group.id),
    getLabel: (_, pos) =>
      pos === 'before' ? `← Avant « ${title} »` : `→ Après « ${title} »`,
    onDrop: (p, pos) => {
      if (p.kind === 'project_group' && onDropGroupOnSelf) {
        onDropGroupOnSelf(p.groupId, pos);
      }
    },
  });

  const colOrderClass =
    isGroupOver && groupDropPos === 'before'
      ? 'dnd-line-left'
      : isGroupOver && groupDropPos === 'after'
        ? 'dnd-line-right'
        : '';

  return (
    <section
      ref={colDropRef}
      aria-label={`Colonne ${title}`}
      data-testid={`hub-column-${columnId}`}
      className={`w-[300px] shrink-0 h-full max-h-full flex flex-col rounded-2xl border transition-all ${
        isDraggingCol ? 'dnd-source-active' : ''
      } ${colOrderClass} ${isProjectOver ? 'ring-2 ring-[var(--accent)]' : ''}`}
      style={{
        backgroundColor: isProjectOver
          ? hexWithAlpha(accentColor, 0.14)
          : group
            ? hexWithAlpha(accentColor, 0.06)
            : 'var(--bg-surface)',
        borderColor: isProjectOver
          ? 'var(--accent)'
          : group
            ? hexWithAlpha(accentColor, 0.25)
            : 'var(--border-subtle)',
      }}
    >
      {/* Column Header */}
      <header
        {...(group ? colDragHandlers : {})}
        className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 select-none ${
          group ? 'dnd-handle' : ''
        }`}
        style={{
          borderColor: group ? hexWithAlpha(accentColor, 0.18) : 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {group && (
            <GripVertical
              className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 opacity-60"
              aria-hidden="true"
            />
          )}
          {emoji ? (
            <span className="text-sm leading-none shrink-0">{emoji}</span>
          ) : group ? (
            <Folder className="w-4 h-4 shrink-0" style={{ color: accentColor }} aria-hidden="true" />
          ) : null}
          <h2 className="text-xs font-semibold uppercase tracking-wider truncate text-[var(--text-primary)]">
            {title}
          </h2>
          <span
            className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-muted)',
            }}
          >
            {items.length}
          </span>
        </div>

        {group && (
          <div className="flex items-center gap-0.5 shrink-0">
            {onEditGroup && (
              <button
                type="button"
                onClick={onEditGroup}
                title={`Modifier le groupe ${group.name}`}
                aria-label={`Modifier le groupe ${group.name}`}
                className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            {onDeleteGroup && (
              <button
                type="button"
                onClick={onDeleteGroup}
                title={`Dissoudre le groupe ${group.name} (les projets sont conservés)`}
                aria-label={`Supprimer le groupe ${group.name}`}
                className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </header>

      {/* Scrollable Card Stack + Drop Area */}
      <div
        ref={bodyDropRef}
        data-dnd-scroll="y"
        className="flex-1 min-h-[140px] overflow-y-auto scroller p-2.5 flex flex-col gap-2.5"
      >
        {items.length === 0 ? (
          <div
            className={`flex-1 min-h-[120px] rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 px-4 text-center text-xs transition-colors ${
              isProjectOver
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                : acceptsProject
                  ? 'border-[var(--border-strong)] text-[var(--text-secondary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
            }`}
          >
            <span>{isProjectOver ? dropLabel : emptyHint}</span>
          </div>
        ) : (
          <>
            {items.map((proj) => renderCard(proj))}
            {acceptsProject && (
              <div
                className={`mt-auto rounded-xl border border-dashed py-2.5 text-center text-[11px] transition-colors ${
                  isProjectOver
                    ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)] font-medium'
                    : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {dropLabel}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// ── "+ Nouveau groupe" Drop Column in Board View ──────────────────────────────

function NewGroupDropColumn({
  onClickCreate,
  onDropProjectToNewGroup,
}: {
  onClickCreate: () => void;
  onDropProjectToNewGroup: (spaceId: string) => void;
}) {
  const { ref, isOver, isValidTarget } = useDropTarget({
    id: 'hub:col:new-group',
    mode: 'container',
    priority: 5,
    accepts: (p) => p.kind === 'project',
    getLabel: () => '✨ Créer un nouveau groupe',
    onDrop: (p) => {
      if (p.kind === 'project') onDropProjectToNewGroup(p.spaceId);
    },
  });

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClickCreate}
      data-testid="hub-new-group-column"
      className={`w-[240px] shrink-0 min-h-[180px] self-start rounded-2xl border-2 border-dashed p-5 flex flex-col items-center justify-center gap-2 text-center transition-all cursor-pointer ${
        isOver
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] scale-[1.01]'
          : isValidTarget
            ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
      }`}
    >
      <div
        className="w-10 h-10 rounded-xl flex items-center justify-center"
        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
      >
        <Plus className="w-5 h-5" aria-hidden="true" />
      </div>
      <span className="text-xs font-semibold">
        {isOver ? 'Déposer pour créer un groupe' : 'Nouveau groupe'}
      </span>
      <span className="text-[11px] opacity-75 leading-snug">
        Clique ou glisse un projet ici
      </span>
    </button>
  );
}

// ── Droppable Filter Pill in Grid Mode ────────────────────────────────────────

function DroppableFilterPill({
  id,
  active,
  label,
  dropLabel,
  emoji,
  color,
  count,
  onClick,
  onDropProject,
  onEdit,
  onDelete,
}: {
  id: string;
  active: boolean;
  label: string;
  dropLabel: string;
  emoji?: string | null;
  color?: string | null;
  count: number;
  onClick: () => void;
  onDropProject: (spaceId: string) => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { ref, isOver, isValidTarget } = useDropTarget({
    id: `hub:pill:${id}`,
    mode: 'container',
    priority: 8,
    accepts: (p) => p.kind === 'project',
    getLabel: () => dropLabel,
    onDrop: (p) => {
      if (p.kind === 'project') onDropProject(p.spaceId);
    },
  });

  return (
    <div
      ref={ref}
      className={`inline-flex items-center rounded-full border transition-all ${
        isOver
          ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] scale-105'
          : active
            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
            : isValidTarget
              ? 'border-dashed border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
      }`}
      style={{
        borderColor: isOver || active ? 'var(--accent)' : undefined,
      }}
    >
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 font-medium cursor-pointer"
      >
        {emoji ? (
          <span>{emoji}</span>
        ) : color ? (
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: color }}
          />
        ) : null}
        <span>{label}</span>
        <span className="text-[10px] opacity-70">{count}</span>
      </button>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          title={`Modifier le groupe ${label}`}
          aria-label={`Modifier le groupe ${label}`}
          className="p-1 text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
        >
          <Pencil className="w-2.5 h-2.5" />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          title={`Dissoudre le groupe ${label} (les projets sont conservés)`}
          aria-label={`Supprimer le groupe ${label}`}
          className="pr-2 py-1 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
        >
          <Trash2 className="w-2.5 h-2.5" />
        </button>
      )}
    </div>
  );
}

// ── Droppable Section in Grid Mode ────────────────────────────────────────────

function DroppableGridSection({
  id,
  title,
  emoji,
  color,
  count,
  dropLabel,
  onDropProject,
  children,
}: {
  id: string;
  title: string;
  emoji?: string | null;
  color?: string | null;
  count: number;
  dropLabel: string;
  onDropProject: (spaceId: string) => void;
  children: React.ReactNode;
}) {
  const { ref, isOver } = useDropTarget({
    id: `hub:grid-sec:${id}`,
    mode: 'container',
    priority: 3,
    accepts: (p) => p.kind === 'project',
    getLabel: () => dropLabel,
    onDrop: (p) => {
      if (p.kind === 'project') onDropProject(p.spaceId);
    },
  });

  return (
    <section
      ref={ref}
      className={`rounded-2xl p-3 -mx-3 transition-colors flex flex-col gap-2.5 ${
        isOver ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]' : ''
      }`}
    >
      <div className="flex items-center gap-2 px-0.5">
        {emoji ? (
          <span className="text-sm leading-none">{emoji}</span>
        ) : color ? (
          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
        ) : null}
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {title}
        </h2>
        <span className="text-[11px] font-mono text-[var(--text-muted)] opacity-75">
          ({count})
        </span>
      </div>
      {children}
    </section>
  );
}

// ── Main ProjectsHubView ──────────────────────────────────────────────────────

export function ProjectsHubView({
  projects,
  groups,
  sortMode,
  railGrouped,
  activeSpaceId,
  repoSummaries,
  spaceIcons,
  initialsMode,
  onOpenProject,
  onDetachProject,
  onRenameProject,
  onCustomizeProject,
  onAddProject,
  onChangeRailPrefs,
  onTogglePin,
  onMoveProjectDrop,
  onCreateGroup,
  onRequestCreateGroupWithProjects,
  onUpdateGroup,
  onDeleteGroup,
  onReorderProjectGroups,
  onAutoGroupByFolder,
}: ProjectsHubViewProps) {
  const activeDrag = useActiveDrag();
  const [viewMode, setViewMode] = useState<ViewMode>('board');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterScope>({ kind: 'all' });
  const searchRef = useRef<HTMLInputElement>(null);

  // Inline create / edit group form
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupEmoji, setGroupEmoji] = useState('');
  const [groupColor, setGroupColor] = useState<string>(PROJECT_COLORS[0].hex);
  const [busy, setBusy] = useState(false);

  const groupMap = useMemo(() => {
    const map = new Map<string, ProjectGroup>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => a.sort_order - b.sort_order),
    [groups]
  );

  // Filter counts for Grid pills
  const counts = useMemo(() => {
    let pinned = 0;
    let active = 0;
    let drift = 0;
    let ungrouped = 0;
    const byGroup = new Map<string, number>();

    for (const p of projects) {
      if (p.pinned) pinned += 1;
      const m = getProjectMetrics(repoSummaries.get(p.id));
      if (m.dirtyCount > 0 || m.aheadCount > 0) active += 1;
      if (m.hasDrift) drift += 1;
      if (!p.pinned && p.group_id && groupMap.has(p.group_id)) {
        byGroup.set(p.group_id, (byGroup.get(p.group_id) ?? 0) + 1);
      } else if (!p.pinned) {
        ungrouped += 1;
      }
    }
    return { pinned, active, drift, ungrouped, byGroup };
  }, [projects, repoSummaries, groupMap]);

  const matchingQueryProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
      const summary = repoSummaries.get(p.id);
      const grp = p.group_id ? groupMap.get(p.group_id) : undefined;
      const hay = `${p.name} ${p.path} ${summary?.branch ?? ''} ${grp?.name ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [projects, query, repoSummaries, groupMap]);

  const boardBuckets = useMemo(() => {
    const pinned = sortProjects(
      matchingQueryProjects.filter((p) => p.pinned),
      sortMode,
      repoSummaries
    );
    const unpinned = matchingQueryProjects.filter((p) => !p.pinned);
    const byGroup = new Map<string, SpaceEntry[]>();
    for (const g of sortedGroups) byGroup.set(g.id, []);
    const ungroupedRaw: SpaceEntry[] = [];

    for (const p of unpinned) {
      if (p.group_id && byGroup.has(p.group_id)) {
        byGroup.get(p.group_id)!.push(p);
      } else {
        ungroupedRaw.push(p);
      }
    }

    const groupCols = sortedGroups.map((group) => ({
      group,
      items: sortProjects(byGroup.get(group.id) ?? [], sortMode, repoSummaries),
    }));

    return {
      pinned,
      groupCols,
      ungrouped: sortProjects(ungroupedRaw, sortMode, repoSummaries),
    };
  }, [matchingQueryProjects, sortedGroups, sortMode, repoSummaries]);

  const flatVisibleOrderIds = useMemo(() => {
    const out: string[] = [];
    for (const p of boardBuckets.pinned) out.push(p.id);
    for (const c of boardBuckets.groupCols) {
      for (const p of c.items) out.push(p.id);
    }
    for (const p of boardBuckets.ungrouped) out.push(p.id);
    return out;
  }, [boardBuckets]);

  // Grid filtered list
  const gridFilteredProjects = useMemo(() => {
    const list = matchingQueryProjects.filter((p) => {
      const metrics = getProjectMetrics(repoSummaries.get(p.id));
      if (filter.kind === 'pinned' && !p.pinned) return false;
      if (filter.kind === 'active' && metrics.dirtyCount === 0 && metrics.aheadCount === 0) {
        return false;
      }
      if (filter.kind === 'drift' && !metrics.hasDrift) return false;
      if (filter.kind === 'ungrouped' && (p.pinned || (p.group_id && groupMap.has(p.group_id)))) {
        return false;
      }
      if (filter.kind === 'group' && (p.pinned || p.group_id !== filter.groupId)) return false;
      return true;
    });
    const pinned = sortProjects(
      list.filter((p) => p.pinned),
      sortMode,
      repoSummaries
    );
    const others = sortProjects(
      list.filter((p) => !p.pinned),
      sortMode,
      repoSummaries
    );
    return [...pinned, ...others];
  }, [matchingQueryProjects, filter, sortMode, repoSummaries, groupMap]);

  const openCreateGroup = () => {
    setEditingGroupId(null);
    setGroupName('');
    setGroupEmoji('');
    setGroupColor(PROJECT_COLORS[groups.length % PROJECT_COLORS.length].hex);
    setGroupFormOpen(true);
  };

  const openEditGroup = (g: ProjectGroup) => {
    setEditingGroupId(g.id);
    setGroupName(g.name);
    setGroupEmoji(g.emoji ?? '');
    setGroupColor(g.color ?? PROJECT_COLORS[0].hex);
    setGroupFormOpen(true);
  };

  const submitGroupForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || busy) return;
    setBusy(true);
    try {
      if (editingGroupId) {
        await onUpdateGroup(
          editingGroupId,
          groupName.trim(),
          groupColor,
          groupEmoji.trim() || null
        );
      } else {
        await onCreateGroup(groupName.trim(), groupColor, groupEmoji.trim() || null);
      }
      setGroupFormOpen(false);
      setEditingGroupId(null);
      setGroupName('');
      setGroupEmoji('');
    } finally {
      setBusy(false);
    }
  };

  const handleDropProjectOnCard = (
    dragged: Extract<DragPayload, { kind: 'project' }>,
    target: SpaceEntry,
    pos: DropPosition
  ) => {
    if (dragged.spaceId === target.id) return;
    if (pos === 'merge') {
      onRequestCreateGroupWithProjects([dragged.spaceId, target.id]);
      return;
    }
    const insertPos = pos === 'after' ? 'after' : 'before';
    const nextOrder = computeReorderedIds(
      flatVisibleOrderIds,
      dragged.spaceId,
      target.id,
      insertPos
    );
    const targetPinned = target.pinned;
    const targetGroupId = target.pinned ? dragged.groupId : target.group_id;
    void onMoveProjectDrop({
      spaceId: dragged.spaceId,
      updateGroup: !targetPinned,
      targetGroupId,
      pinned: targetPinned,
      orderedIds: nextOrder,
      toastMessage:
        sortMode !== 'manual' ? 'Ordre personnalisé enregistré (tri Manuel)' : undefined,
    });
  };

  const handleDropGroupColumn = (
    draggedGroupId: string,
    targetGroupId: string,
    pos: DropPosition
  ) => {
    if (draggedGroupId === targetGroupId) return;
    const currentOrder = sortedGroups.map((g) => g.id);
    const nextOrder = computeReorderedIds(
      currentOrder,
      draggedGroupId,
      targetGroupId,
      pos === 'after' ? 'after' : 'before'
    );
    void onReorderProjectGroups(nextOrder);
  };

  const renderProjectCard = (proj: SpaceEntry, compact: boolean) => (
    <ProjectCard
      key={proj.id}
      proj={proj}
      compact={compact}
      isActive={proj.id === activeSpaceId}
      summary={repoSummaries.get(proj.id)}
      iconUrl={spaceIcons[proj.id]}
      initialsMode={initialsMode}
      groups={sortedGroups}
      allowMerge={!proj.pinned && !proj.group_id}
      onOpen={() => onOpenProject(proj.id)}
      onTogglePin={() => void onTogglePin(proj.id)}
      onRename={() => onRenameProject(proj.id)}
      onCustomize={() => onCustomizeProject(proj.id)}
      onDetach={() => onDetachProject(proj.id)}
      onMoveToGroup={(gid, pinVal) =>
        void onMoveProjectDrop({
          spaceId: proj.id,
          updateGroup: true,
          targetGroupId: gid,
          pinned: pinVal ?? false,
        })
      }
      onDropProjectOnSelf={(dragged, pos) => handleDropProjectOnCard(dragged, proj, pos)}
    />
  );

  const isDraggingProject = activeDrag?.payload.kind === 'project';
  const showUngroupedColumn =
    boardBuckets.ungrouped.length > 0 || sortedGroups.length === 0 || isDraggingProject;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Uniform h-[52px] Header */}
      <header
        className="h-[52px] px-5 border-b flex items-center justify-between gap-3 shrink-0 select-none"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-[14px] font-bold tracking-tight whitespace-nowrap">
            Mes Projets{' '}
            <span className="font-mono text-xs font-medium text-[var(--text-muted)]">
              ({projects.length})
            </span>
          </h1>

          <div className="relative w-56 sm:w-64">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer (nom, branche, groupe…)"
              className="w-full h-8 pl-8 pr-2.5 rounded-xl border text-xs bg-[var(--bg-canvas)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* View Mode Toggle: Tableau (Columns) | Grille */}
          <div
            role="group"
            aria-label="Mode d'affichage des projets"
            className="inline-flex p-0.5 rounded-xl border text-xs h-8 items-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              aria-pressed={viewMode === 'board'}
              onClick={() => setViewMode('board')}
              className={`h-full px-2.5 rounded-lg inline-flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
                viewMode === 'board'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" aria-hidden="true" />
              Tableau
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
              className={`h-full px-2.5 rounded-lg inline-flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
                viewMode === 'grid'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
              Grille
            </button>
          </div>

          {/* Sort Mode Select */}
          <select
            aria-label="Mode de tri des projets"
            value={sortMode}
            onChange={(e) => void onChangeRailPrefs(e.target.value as ProjectSortMode, railGrouped)}
            className="h-8 px-2.5 rounded-xl border text-xs bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {(['manual', 'recent', 'activity', 'alpha'] as const).map((m) => (
              <option key={m} value={m}>
                Tri : {SORT_MODE_LABELS[m]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void onAutoGroupByFolder()}
            title="Créer automatiquement un groupe par dossier parent (ex. godot, apps) pour les projets non classés"
            className="h-8 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span className="hidden lg:inline">Auto-grouper</span>
          </button>

          <button
            type="button"
            onClick={openCreateGroup}
            className="h-8 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Plus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            Groupe
          </button>

          <button
            type="button"
            onClick={onAddProject}
            className="h-8 px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            Projet
          </button>
        </div>
      </header>

      {/* Inline Create / Edit Group Form */}
      {groupFormOpen && (
        <div
          className="px-5 py-3 border-b shrink-0"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <form
            onSubmit={(e) => void submitGroupForm(e)}
            className="flex flex-wrap items-center gap-2.5 text-xs"
          >
            <span className="font-semibold text-[var(--accent)]">
              {editingGroupId ? 'Modifier le groupe' : 'Nouveau groupe'}
            </span>
            <input
              type="text"
              autoFocus
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Nom (ex: Godot, Suite Nook, Clients…)"
              className="flex-1 min-w-[160px] h-8 px-2.5 rounded-lg border bg-[var(--bg-canvas)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={groupEmoji}
              onChange={(e) => setGroupEmoji(e.target.value)}
              placeholder="Emoji (vide = mosaïque 2×2)"
              className="w-44 h-8 px-2.5 rounded-lg border bg-[var(--bg-canvas)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <div className="flex items-center gap-1">
              {PROJECT_COLORS.slice(0, 10).map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  onClick={() => setGroupColor(c.hex)}
                  className={`w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                    groupColor === c.hex ? 'ring-2 ring-offset-1 ring-[var(--text-primary)]' : ''
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => setGroupFormOpen(false)}
                aria-label="Fermer le formulaire"
                className="h-8 px-2.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!groupName.trim() || busy}
                className="h-8 px-3 rounded-lg font-semibold text-white disabled:opacity-45 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {editingGroupId ? 'Enregistrer' : 'Créer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Subtle drag-tip bar */}
      <div
        className="px-5 py-1.5 border-b flex items-center justify-between gap-3 text-[11px] text-[var(--text-muted)] shrink-0"
        style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
      >
        <span>
          {viewMode === 'board'
            ? 'Glisse un projet d’une colonne à une autre, sur « + Nouveau groupe », ou réordonne les colonnes en glissant leur en-tête.'
            : 'Glisse un projet directement sur une pastille de groupe en haut ou dans une section pour le classer.'}
        </span>
        <span className="font-mono text-[10px] opacity-75 shrink-0 hidden sm:inline">
          Échap annule le glisser
        </span>
      </div>

      {/* BOARD MODE (Kanban Columns by Group) */}
      {viewMode === 'board' ? (
        <div
          data-dnd-scroll="x"
          className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden scroller p-5 flex items-stretch gap-4"
        >
          {/* Column 1: Pinned Favorites */}
          <BoardColumn
            columnId="__pinned__"
            title="Favoris"
            emoji="⭐"
            color="#f59e0b"
            items={boardBuckets.pinned}
            emptyHint="Glisse tes projets prioritaires ici pour les épingler en haut du rail."
            dropLabel="⭐ Épingler en favori"
            onDropProject={(dragged) =>
              void onMoveProjectDrop({
                spaceId: dragged.spaceId,
                pinned: true,
                toastMessage: `« ${dragged.name} » épinglé en favori ⭐`,
              })
            }
            renderCard={(proj) => renderProjectCard(proj, true)}
          />

          {/* Group Columns (including EMPTY groups!) */}
          {boardBuckets.groupCols.map(({ group, items }) => (
            <BoardColumn
              key={group.id}
              columnId={group.id}
              title={group.name}
              emoji={group.emoji}
              color={group.color}
              group={group}
              items={items}
              emptyHint="Groupe vide — glisse un projet ici."
              dropLabel={`→ Déplacer dans « ${group.name} »`}
              onDropProject={(dragged) =>
                void onMoveProjectDrop({
                  spaceId: dragged.spaceId,
                  updateGroup: true,
                  targetGroupId: group.id,
                  pinned: false,
                  toastMessage: `« ${dragged.name} » déplacé dans « ${group.name} »`,
                })
              }
              onDropGroupOnSelf={(draggedGroupId, pos) =>
                handleDropGroupColumn(draggedGroupId, group.id, pos)
              }
              onEditGroup={() => openEditGroup(group)}
              onDeleteGroup={() => void onDeleteGroup(group.id)}
              renderCard={(proj) => renderProjectCard(proj, true)}
            />
          ))}

          {/* Ungrouped Column */}
          {showUngroupedColumn && (
            <BoardColumn
              columnId="__ungrouped__"
              title="Hors groupe"
              items={boardBuckets.ungrouped}
              emptyHint="Dépose ici pour retirer un projet de son groupe."
              dropLabel="→ Retirer du groupe"
              onDropProject={(dragged) =>
                void onMoveProjectDrop({
                  spaceId: dragged.spaceId,
                  updateGroup: true,
                  targetGroupId: null,
                  pinned: false,
                  toastMessage: `« ${dragged.name} » placé hors groupe`,
                })
              }
              renderCard={(proj) => renderProjectCard(proj, true)}
            />
          )}

          {/* "+ Nouveau groupe" Drop Column */}
          <NewGroupDropColumn
            onClickCreate={openCreateGroup}
            onDropProjectToNewGroup={(spaceId) => onRequestCreateGroupWithProjects([spaceId])}
          />
        </div>
      ) : (
        /* GRID MODE (with Droppable Group Filter Pills + Droppable Sections) */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div
            className="px-5 py-3 border-b flex flex-wrap items-center gap-1.5 text-xs shrink-0"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setFilter({ kind: 'all' })}
              className={`px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                filter.kind === 'all'
                  ? 'bg-[var(--accent)] text-white border-transparent'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              style={{ borderColor: filter.kind === 'all' ? 'transparent' : 'var(--border-subtle)' }}
            >
              Tous ({projects.length})
            </button>

            <DroppableFilterPill
              id="__pinned__"
              active={filter.kind === 'pinned'}
              label="Favoris"
              emoji="⭐"
              count={counts.pinned}
              dropLabel="⭐ Épingler en favori"
              onClick={() =>
                setFilter(filter.kind === 'pinned' ? { kind: 'all' } : { kind: 'pinned' })
              }
              onDropProject={(spaceId) =>
                void onMoveProjectDrop({ spaceId, pinned: true })
              }
            />

            <button
              type="button"
              onClick={() =>
                setFilter(filter.kind === 'active' ? { kind: 'all' } : { kind: 'active' })
              }
              className={`px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                filter.kind === 'active'
                  ? 'bg-[var(--accent)] text-white border-transparent'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              style={{
                borderColor: filter.kind === 'active' ? 'transparent' : 'var(--border-subtle)',
              }}
            >
              ● Modifiés / Push ({counts.active})
            </button>

            <button
              type="button"
              onClick={() =>
                setFilter(filter.kind === 'drift' ? { kind: 'all' } : { kind: 'drift' })
              }
              className={`px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                filter.kind === 'drift'
                  ? 'bg-[var(--accent)] text-white border-transparent'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              style={{
                borderColor: filter.kind === 'drift' ? 'transparent' : 'var(--border-subtle)',
              }}
            >
              ⚠️ Drift ({counts.drift})
            </button>

            {sortedGroups.length > 0 && (
              <span className="h-4 w-px mx-1" style={{ backgroundColor: 'var(--border-strong)' }} />
            )}

            {sortedGroups.map((g) => (
              <DroppableFilterPill
                key={g.id}
                id={g.id}
                active={filter.kind === 'group' && filter.groupId === g.id}
                label={g.name}
                emoji={g.emoji}
                color={g.color}
                count={counts.byGroup.get(g.id) ?? 0}
                dropLabel={`→ Déplacer dans « ${g.name} »`}
                onClick={() =>
                  setFilter(
                    filter.kind === 'group' && filter.groupId === g.id
                      ? { kind: 'all' }
                      : { kind: 'group', groupId: g.id }
                  )
                }
                onDropProject={(spaceId) =>
                  void onMoveProjectDrop({
                    spaceId,
                    updateGroup: true,
                    targetGroupId: g.id,
                    pinned: false,
                  })
                }
                onEdit={() => openEditGroup(g)}
                onDelete={() => {
                  if (filter.kind === 'group' && filter.groupId === g.id) {
                    setFilter({ kind: 'all' });
                  }
                  void onDeleteGroup(g.id);
                }}
              />
            ))}

            <DroppableFilterPill
              id="__ungrouped__"
              active={filter.kind === 'ungrouped'}
              label="Hors groupe"
              count={counts.ungrouped}
              dropLabel="→ Retirer du groupe"
              onClick={() =>
                setFilter(filter.kind === 'ungrouped' ? { kind: 'all' } : { kind: 'ungrouped' })
              }
              onDropProject={(spaceId) =>
                void onMoveProjectDrop({
                  spaceId,
                  updateGroup: true,
                  targetGroupId: null,
                  pinned: false,
                })
              }
            />
          </div>

          <div data-dnd-scroll="y" className="flex-1 overflow-y-auto scroller p-5">
            {filter.kind === 'all' && !query.trim() && sortedGroups.length > 0 ? (
              <div className="flex flex-col gap-5 max-w-6xl mx-auto">
                {(boardBuckets.pinned.length > 0 || isDraggingProject) && (
                  <DroppableGridSection
                    id="__pinned__"
                    title="Favoris"
                    emoji="⭐"
                    count={boardBuckets.pinned.length}
                    dropLabel="⭐ Épingler en favori"
                    onDropProject={(spaceId) =>
                      void onMoveProjectDrop({ spaceId, pinned: true })
                    }
                  >
                    {boardBuckets.pinned.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {boardBuckets.pinned.map((p) => renderProjectCard(p, false))}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed py-4 text-center text-xs text-[var(--text-muted)]">
                        Glisse un projet ici pour l’épingler en favori
                      </div>
                    )}
                  </DroppableGridSection>
                )}

                {boardBuckets.groupCols.map(({ group, items }) => (
                  <DroppableGridSection
                    key={group.id}
                    id={group.id}
                    title={group.name}
                    emoji={group.emoji}
                    color={group.color}
                    count={items.length}
                    dropLabel={`→ Déplacer dans « ${group.name} »`}
                    onDropProject={(spaceId) =>
                      void onMoveProjectDrop({
                        spaceId,
                        updateGroup: true,
                        targetGroupId: group.id,
                        pinned: false,
                      })
                    }
                  >
                    {items.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {items.map((p) => renderProjectCard(p, false))}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed py-4 text-center text-xs text-[var(--text-muted)]">
                        Groupe vide — glisse un projet ici
                      </div>
                    )}
                  </DroppableGridSection>
                ))}

                {(boardBuckets.ungrouped.length > 0 || isDraggingProject) && (
                  <DroppableGridSection
                    id="__ungrouped__"
                    title="Hors groupe"
                    count={boardBuckets.ungrouped.length}
                    dropLabel="→ Retirer du groupe"
                    onDropProject={(spaceId) =>
                      void onMoveProjectDrop({
                        spaceId,
                        updateGroup: true,
                        targetGroupId: null,
                        pinned: false,
                      })
                    }
                  >
                    {boardBuckets.ungrouped.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {boardBuckets.ungrouped.map((p) => renderProjectCard(p, false))}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed py-4 text-center text-xs text-[var(--text-muted)]">
                        Glisse un projet ici pour le retirer de son groupe
                      </div>
                    )}
                  </DroppableGridSection>
                )}
              </div>
            ) : gridFilteredProjects.length === 0 ? (
              <div className="py-16 text-center flex flex-col items-center gap-2 text-xs text-[var(--text-muted)]">
                <span>Aucun projet ne correspond à ce filtre.</span>
                {(query || filter.kind !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setFilter({ kind: 'all' });
                    }}
                    className="text-[var(--accent)] font-medium hover:underline cursor-pointer"
                  >
                    Réinitialiser les filtres
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-6xl mx-auto">
                {gridFilteredProjects.map((p) => renderProjectCard(p, false))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
