import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Globe,
  GripVertical,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Server,
  Settings,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { MoveProjectDropInput } from '@/components/projects/ProjectsHubView';
import { RailTooltip, type RailTooltipData } from '@/components/shell/RailTooltip';
import { useActiveDrag, useDraggable, useDropTarget } from '@/context/DragDropContext';
import { NookiIcon } from '@/context/AppIconContext';
import { useModules } from '@/context/ModulesContext';
import type { DragPayload, DropPosition } from '@/lib/dragDrop';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import {
  buildRailProjectLayout,
  computeReorderedIds,
  getProjectMetrics,
  SORT_MODE_LABELS,
  type RailFolderGroup,
} from '@/lib/projectOrganization';
import type {
  DumpEntry,
  InitialsMode,
  ProjectGroup,
  ProjectOpState,
  ProjectSortMode,
  RepoSummary,
  SpaceEntry,
  ThemeMode,
} from '@/types';

export type ActiveNavTarget =
  | { kind: 'sanctuary' }
  | { kind: 'tasks' }
  | { kind: 'projects' }
  | { kind: 'forge' }
  | { kind: 'ssh' }
  | { kind: 'space'; spaceId: string };

const COMPACT_WIDTH = 72;
const EXPANDED_DEFAULT_WIDTH = 248;
const EXPAND_SNAP_THRESHOLD = 120;
const EXPANDED_MIN_WIDTH = 180;
const EXPANDED_MAX_WIDTH = 360;

interface NookiRailProps {
  spaces: SpaceEntry[];
  projectGroups: ProjectGroup[];
  projectSortMode: ProjectSortMode;
  projectRailGrouped: boolean;
  railWidth: number;
  repoSummaries: Map<string, RepoSummary>;
  activeTarget: ActiveNavTarget;
  opsBySpace: Record<string, ProjectOpState>;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  theme: ThemeMode;
  openDumpCount: number;
  openTasksCount: number;
  onSelectTarget: (target: ActiveNavTarget) => void;
  onOpenPalette: () => void;
  onOpenProjectsHub: () => void;
  onChangeRailWidth: (width: number) => void;
  onChangeProjectRailPrefs: (sortMode: ProjectSortMode, grouped: boolean) => void;
  onAutoGroupByFolder: () => void;
  onToggleGroupCollapsed: (groupId: string) => void;
  onTogglePinProject: (spaceId: string) => void;
  onAssignProjectGroup: (spaceId: string, groupId: string | null) => void;
  onDeleteProjectGroup: (groupId: string) => void;
  onMoveProjectDrop: (params: MoveProjectDropInput) => void;
  onRequestCreateGroupWithProjects: (projectIds: string[]) => void;
  onReorderProjectGroups: (orderedGroupIds: string[]) => void;
  onDropDumpOnSpace?: (entry: DumpEntry, targetSpace: SpaceEntry) => void;
  onAddProject: () => void;
  onAddGrimoire: () => void;
  onRenameSpace: (spaceId: string) => void;
  onCustomizeSpace: (spaceId: string) => void;
  onDetachSpace: (spaceId: string) => void;
  onOpenSanctuaryWindow: () => void;
  onRemoveSpace: (spaceId: string) => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
}

type ContextMenuState =
  | { kind: 'space'; space: SpaceEntry; x: number; y: number }
  | { kind: 'group'; group: ProjectGroup; x: number; y: number };

interface ActiveTooltipState {
  key: string;
  data: RailTooltipData;
  top: number;
  height: number;
}

function RailSlot({
  active,
  expanded,
  children,
}: {
  active?: boolean;
  expanded?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`relative w-full flex items-center shrink-0 ${
        expanded ? 'px-2.5' : 'justify-center'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0 w-[3px] rounded-r-full transition-all duration-150 ${
          active ? 'h-5 opacity-100' : 'h-0 opacity-0'
        }`}
        style={{ backgroundColor: 'var(--accent)' }}
      />
      {children}
    </div>
  );
}

function hexWithAlpha(hex: string | null | undefined, alpha: number): string {
  const clean = (hex || '#7c3aed').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(124, 58, 237, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Grimoire Rail Item (accepts Sanctuary dump drops) ─────────────────────────

function RailGrimoireItem({
  grimoire,
  active,
  isExpanded,
  onSelect,
  onContextMenu,
  onHoverTooltip,
  onLeaveTooltip,
  onDropDump,
}: {
  grimoire: SpaceEntry;
  active: boolean;
  isExpanded: boolean;
  onSelect: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onHoverTooltip: (el: HTMLElement) => void;
  onLeaveTooltip: () => void;
  onDropDump?: (entry: DumpEntry) => void;
}) {
  const { ref, isOver, isValidTarget } = useDropTarget({
    id: `rail:grimoire:${grimoire.id}`,
    mode: 'container',
    priority: 10,
    disabled: !onDropDump,
    accepts: (p) => p.kind === 'dump_entry',
    getLabel: () => `📥 Ranger dans « ${grimoire.name} »`,
    onDrop: (p) => {
      if (p.kind === 'dump_entry') onDropDump?.(p.entry);
    },
  });

  return (
    <RailSlot active={active} expanded={isExpanded}>
      {isExpanded ? (
        <button
          ref={ref}
          type="button"
          onClick={onSelect}
          onContextMenu={onContextMenu}
          aria-label={grimoire.name}
          className={`w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-xs transition-all cursor-pointer text-left ${
            isOver
              ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
              : isValidTarget
                ? 'ring-1 ring-dashed ring-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span className="text-sm leading-none shrink-0">{grimoire.emoji || '📓'}</span>
          <span className="truncate">{grimoire.name}</span>
        </button>
      ) : (
        <button
          ref={ref}
          type="button"
          onMouseEnter={(e) => onHoverTooltip(e.currentTarget)}
          onMouseLeave={onLeaveTooltip}
          onClick={onSelect}
          onContextMenu={onContextMenu}
          aria-label={grimoire.name}
          className={`w-10 h-10 rounded-xl flex items-center justify-center text-base transition-all cursor-pointer border ${
            isOver
              ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] scale-105'
              : isValidTarget
                ? 'border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/50'
                : active
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
          }`}
          style={{
            borderColor: isOver || active ? 'var(--accent)' : undefined,
          }}
        >
          <span>{grimoire.emoji || '📓'}</span>
        </button>
      )}
    </RailSlot>
  );
}

// ── Project Rail Item (Pointer draggable + drop target for reorder/merge/dump) ─

interface RailProjectItemProps {
  proj: SpaceEntry;
  insideFolder: boolean;
  isExpanded: boolean;
  active: boolean;
  op: ProjectOpState | undefined;
  summary: RepoSummary | undefined;
  group: ProjectGroup | undefined;
  iconUrl: string | undefined;
  initialsMode: InitialsMode;
  projectRailGrouped: boolean;
  tooltipId: string;
  isTooltipVisible: boolean;
  onShowTooltip: (key: string, data: RailTooltipData, el: HTMLElement, delayMs?: number) => void;
  onHideTooltip: () => void;
  onSelect: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDropProjectOnSelf: (dragged: Extract<DragPayload, { kind: 'project' }>, pos: DropPosition) => void;
  onDropDump?: (entry: DumpEntry) => void;
}

function RailProjectItem({
  proj,
  insideFolder,
  isExpanded,
  active,
  op,
  summary,
  group,
  iconUrl,
  initialsMode,
  projectRailGrouped,
  tooltipId,
  isTooltipVisible,
  onShowTooltip,
  onHideTooltip,
  onSelect,
  onContextMenu,
  onDropProjectOnSelf,
  onDropDump,
}: RailProjectItemProps) {
  const metrics = getProjectMetrics(summary);
  const isBusy = Boolean(op && (op.committing || op.pushing || op.pulling || op.fetching));
  const LucideIcon = iconUrl ? null : getLucideIconById(proj.lucide_icon);
  const bg = proj.color || '#7c3aed';
  const fg = getContrastForeground(bg);
  const initials = computeProjectInitials(proj.name, initialsMode);
  const tooltipKey = `proj:${proj.id}`;
  const tooltipPayload: RailTooltipData = {
    kind: 'project',
    space: proj,
    summary,
    group,
    iconUrl,
  };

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

  const { isDragging, dragHandlers } = useDraggable(payload, { allowFromInteractive: true });

  const canMerge = projectRailGrouped && !proj.pinned && !proj.group_id;

  const { ref: dropRef, isOver, dropPosition, isValidTarget, activeDrag } = useDropTarget({
    id: `rail:proj:${proj.id}`,
    mode: canMerge ? 'sortable-y-merge' : 'sortable-y',
    priority: 10,
    accepts: (p) =>
      (p.kind === 'project' && p.spaceId !== proj.id) ||
      (p.kind === 'dump_entry' && Boolean(onDropDump)),
    allowMerge: (p) => canMerge && p.kind === 'project' && p.spaceId !== proj.id,
    getLabel: (p, pos) => {
      if (p.kind === 'dump_entry') return `📥 Ranger dans « ${proj.name} »`;
      if (p.kind !== 'project') return null;
      if (pos === 'merge') return `✨ Créer un groupe avec « ${proj.name} »`;
      return pos === 'before' ? `↑ Avant « ${proj.name} »` : `↓ Après « ${proj.name} »`;
    },
    onDrop: (p, pos) => {
      if (p.kind === 'project') {
        onDropProjectOnSelf(p, pos);
      } else if (p.kind === 'dump_entry') {
        onDropDump?.(p.entry);
      }
    },
  });

  const isDumpDrag = activeDrag?.payload.kind === 'dump_entry';
  const dropIndicatorClass = isOver
    ? isDumpDrag
      ? 'ring-2 ring-[var(--accent)] scale-105'
      : dropPosition === 'merge'
        ? 'dnd-merge-target'
        : dropPosition === 'before'
          ? 'dnd-line-before'
          : dropPosition === 'after'
            ? 'dnd-line-after'
            : ''
    : isDumpDrag && isValidTarget
      ? 'ring-1 ring-[var(--accent)]/60'
      : '';

  if (isExpanded) {
    const row = (
      <button
        ref={dropRef}
        type="button"
        {...dragHandlers}
        onMouseEnter={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget)}
        onMouseLeave={onHideTooltip}
        onFocus={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget, 0)}
        onBlur={onHideTooltip}
        onClick={() => {
          onHideTooltip();
          onSelect();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onHideTooltip();
          onContextMenu(e);
        }}
        aria-label={proj.name}
        aria-describedby={isTooltipVisible ? tooltipId : undefined}
        className={`group/row w-full h-9 px-2 rounded-xl flex items-center gap-2 text-left transition-all cursor-pointer ${
          active
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
        } ${isDragging ? 'dnd-source-active' : ''} ${dropIndicatorClass}`}
      >
        <GripVertical
          className="w-3 h-3 shrink-0 text-[var(--text-muted)] opacity-0 group-hover/row:opacity-70 group-focus-visible/row:opacity-70 -ml-1 transition-opacity pointer-events-none"
          aria-hidden="true"
        />
        <span
          className="relative w-7 h-7 rounded-lg flex items-center justify-center font-semibold text-[10px] shrink-0"
          style={{
            backgroundColor: iconUrl ? 'var(--bg-surface)' : bg,
            color: fg,
          }}
        >
          {iconUrl ? (
            <img
              src={iconUrl}
              alt=""
              className="w-full h-full block object-cover rounded-lg pointer-events-none"
            />
          ) : LucideIcon ? (
            <LucideIcon className="w-3.5 h-3.5 pointer-events-none" aria-hidden="true" />
          ) : (
            <span className="pointer-events-none">{initials}</span>
          )}
          {proj.pinned && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -left-1 w-3 h-3 rounded-full flex items-center justify-center text-white ring-1"
              style={{
                backgroundColor: '#f59e0b',
                ['--tw-ring-color' as string]: 'var(--bg-rail)',
              }}
            >
              <Star className="w-2 h-2 fill-current" />
            </span>
          )}
        </span>

        <div className="flex-1 min-w-0">
          <div className="text-[12.5px] leading-tight truncate">{proj.name}</div>
          {summary?.branch && (
            <div className="text-[10px] font-mono text-[var(--text-muted)] truncate flex items-center gap-1 mt-0.5">
              <GitBranch className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
              <span className="truncate">{summary.branch}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />}
          {!isBusy && metrics.dirtyCount > 0 && (
            <span
              className="min-w-[18px] h-[18px] px-1 rounded-full text-[9.5px] font-bold flex items-center justify-center text-white"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {metrics.dirtyCount > 99 ? '99+' : metrics.dirtyCount}
            </span>
          )}
          {!isBusy && metrics.dirtyCount === 0 && metrics.aheadCount > 0 && (
            <span
              className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              ↑{metrics.aheadCount}
            </span>
          )}
          {metrics.hasDrift && (
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--status-warning)' }}
            />
          )}
        </div>
      </button>
    );

    if (insideFolder) {
      return <div className="w-full">{row}</div>;
    }
    return (
      <RailSlot active={active} expanded>
        {row}
      </RailSlot>
    );
  }

  // Compact 40x40 Icon Tile
  const tile = (
    <button
      ref={dropRef}
      type="button"
      {...dragHandlers}
      onMouseEnter={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget)}
      onMouseLeave={onHideTooltip}
      onFocus={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget, 0)}
      onBlur={onHideTooltip}
      onClick={() => {
        onHideTooltip();
        onSelect();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onHideTooltip();
        onContextMenu(e);
      }}
      aria-label={proj.name}
      aria-describedby={isTooltipVisible ? tooltipId : undefined}
      className={`relative w-10 h-10 rounded-xl flex items-center justify-center font-semibold text-xs transition-all cursor-pointer ${
        active ? 'shadow-md opacity-100' : 'opacity-85 hover:opacity-100'
      } ${isDragging ? 'dnd-source-active' : ''} ${dropIndicatorClass}`}
      style={{
        backgroundColor: iconUrl ? 'var(--bg-surface)' : bg,
        color: fg,
      }}
    >
      {iconUrl ? (
        <img
          src={iconUrl}
          alt={proj.name}
          className="w-full h-full block object-cover rounded-xl pointer-events-none"
        />
      ) : LucideIcon ? (
        <LucideIcon className="w-[18px] h-[18px] pointer-events-none" aria-hidden="true" />
      ) : (
        <span className="pointer-events-none">{initials}</span>
      )}

      {proj.pinned && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -left-1 w-3.5 h-3.5 rounded-full flex items-center justify-center text-white ring-2"
          style={{
            backgroundColor: '#f59e0b',
            ['--tw-ring-color' as string]: 'var(--bg-rail)',
          }}
        >
          <Star className="w-2 h-2 fill-current" />
        </span>
      )}

      {metrics.dirtyCount > 0 && !isBusy && (
        <span
          className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white ring-2"
          style={{
            backgroundColor: 'var(--accent-strong)',
            ['--tw-ring-color' as string]: 'var(--bg-rail)',
          }}
        >
          {metrics.dirtyCount > 99 ? '99+' : metrics.dirtyCount}
        </span>
      )}

      {isBusy ? (
        <span
          className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[var(--bg-surface)] flex items-center justify-center shadow ring-2"
          style={{ ['--tw-ring-color' as string]: 'var(--bg-rail)' }}
        >
          <Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--accent)]" />
        </span>
      ) : op?.badge === 'done' ? (
        <span
          className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-white ring-2"
          style={{
            backgroundColor: 'var(--status-success)',
            ['--tw-ring-color' as string]: 'var(--bg-rail)',
          }}
        >
          <Check className="w-2.5 h-2.5" />
        </span>
      ) : op?.badge === 'error' ? (
        <span
          className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-white ring-2"
          style={{
            backgroundColor: 'var(--status-danger)',
            ['--tw-ring-color' as string]: 'var(--bg-rail)',
          }}
        >
          <AlertCircle className="w-2.5 h-2.5" />
        </span>
      ) : metrics.hasDrift ? (
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2"
          style={{
            backgroundColor: 'var(--status-warning)',
            ['--tw-ring-color' as string]: 'var(--bg-rail)',
          }}
        />
      ) : null}
    </button>
  );

  if (insideFolder) {
    return <div className="relative w-full flex items-center justify-center">{tile}</div>;
  }
  return <RailSlot active={active}>{tile}</RailSlot>;
}

// ── Folder Rail Item (supports empty groups, auto-expand on hover, reorder) ───

interface RailFolderItemProps {
  folder: RailFolderGroup;
  isExpanded: boolean;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  tooltipId: string;
  isTooltipVisible: boolean;
  onShowTooltip: (key: string, data: RailTooltipData, el: HTMLElement, delayMs?: number) => void;
  onHideTooltip: () => void;
  onToggleCollapsed: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDropProjectInFolder: (dragged: Extract<DragPayload, { kind: 'project' }>) => void;
  onDropGroupOnSelf: (draggedGroupId: string, pos: DropPosition) => void;
  renderMember: (proj: SpaceEntry) => React.ReactNode;
}

function RailFolderItem({
  folder,
  isExpanded,
  spaceIcons,
  initialsMode,
  tooltipId,
  isTooltipVisible,
  onShowTooltip,
  onHideTooltip,
  onToggleCollapsed,
  onContextMenu,
  onDropProjectInFolder,
  onDropGroupOnSelf,
  renderMember,
}: RailFolderItemProps) {
  const { group, projects: members, totalDirty, hasDrift, hasActiveChild, hasBusyChild } = folder;
  const folderColor = group.color || '#7c3aed';
  const tooltipKey = `folder:${group.id}`;
  const tooltipPayload: RailTooltipData = { kind: 'folder', folder };

  const groupPayload = useMemo<DragPayload>(
    () => ({
      kind: 'project_group',
      groupId: group.id,
      name: group.name,
      color: group.color,
      emoji: group.emoji,
    }),
    [group.id, group.name, group.color, group.emoji]
  );

  const { isDragging: isDraggingGroup, dragHandlers: groupDragHandlers } = useDraggable(
    groupPayload,
    { allowFromInteractive: true }
  );

  // Drop target for projects (container inside) + group reordering (before/after) + dump auto-expand
  const { ref: dropRef, isOver, dropPosition, activeDrag } = useDropTarget({
    id: `rail:folder:${group.id}`,
    mode: 'sortable-y',
    priority: 5,
    accepts: (p) =>
      p.kind === 'project' ||
      (p.kind === 'project_group' && p.groupId !== group.id) ||
      (p.kind === 'dump_entry' && group.collapsed && members.length > 0),
    getLabel: (p, pos) => {
      if (p.kind === 'project') return `→ Déplacer dans « ${group.name} »`;
      if (p.kind === 'dump_entry') return `📂 Ouverture de « ${group.name} »…`;
      if (p.kind === 'project_group') {
        return pos === 'before' ? `↑ Avant « ${group.name} »` : `↓ Après « ${group.name} »`;
      }
      return null;
    },
    onHoverExpand: group.collapsed ? onToggleCollapsed : undefined,
    onDrop: (p, pos) => {
      if (p.kind === 'project') {
        onDropProjectInFolder(p);
      } else if (p.kind === 'project_group' && p.groupId !== group.id) {
        onDropGroupOnSelf(p.groupId, pos);
      }
    },
  });

  const isProjectOver = isOver && activeDrag?.payload.kind === 'project';
  const isDumpOver = isOver && activeDrag?.payload.kind === 'dump_entry';
  const isGroupOver = isOver && activeDrag?.payload.kind === 'project_group';
  const groupOrderClass =
    isGroupOver && dropPosition === 'before'
      ? 'dnd-line-before'
      : isGroupOver && dropPosition === 'after'
        ? 'dnd-line-after'
        : '';

  if (isExpanded) {
    return (
      <div
        className={`w-full px-2.5 shrink-0 ${isDraggingGroup ? 'dnd-source-active' : ''} ${groupOrderClass}`}
      >
        <div
          ref={dropRef}
          data-testid={`rail-folder-${group.id}`}
          className={`rounded-xl border transition-all ${
            isProjectOver || isDumpOver ? 'ring-2 ring-[var(--accent)]' : ''
          }`}
          style={{
            backgroundColor: hexWithAlpha(
              folderColor,
              isProjectOver ? 0.16 : group.collapsed ? 0.08 : 0.07
            ),
            borderColor: isProjectOver
              ? 'var(--accent)'
              : hexWithAlpha(folderColor, group.collapsed ? 0.2 : 0.24),
          }}
        >
          <button
            type="button"
            {...groupDragHandlers}
            onMouseEnter={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget)}
            onMouseLeave={onHideTooltip}
            onClick={() => {
              onHideTooltip();
              onToggleCollapsed();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              onHideTooltip();
              onContextMenu(e);
            }}
            aria-label={
              group.collapsed
                ? `Dossier ${group.name} (${members.length} projets)`
                : `Replier le dossier ${group.name}`
            }
            aria-expanded={!group.collapsed}
            className="group/hdr w-full h-8 px-2 flex items-center justify-between gap-2 text-left rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              {group.collapsed ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
              )}
              {group.emoji ? (
                <span className="text-xs leading-none shrink-0">{group.emoji}</span>
              ) : (
                <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: folderColor }} />
              )}
              <span className="text-xs font-semibold truncate text-[var(--text-primary)]">
                {group.name}
              </span>
            </span>

            <span className="flex items-center gap-1.5 shrink-0">
              {group.collapsed && totalDirty > 0 && (
                <span
                  className="min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  {totalDirty > 99 ? '99+' : totalDirty}
                </span>
              )}
              {group.collapsed && hasDrift && (
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--status-warning)' }}
                />
              )}
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                {members.length}
              </span>
            </span>
          </button>

          {!group.collapsed && (
            <div className="px-1.5 pb-1.5 pt-0.5 flex flex-col gap-0.5">
              {members.length === 0 ? (
                <div className="px-2 py-2 rounded-lg border border-dashed text-center text-[10.5px] text-[var(--text-muted)] border-[var(--border-subtle)]">
                  {isProjectOver ? 'Déposer ici' : 'Glisse un projet ici'}
                </div>
              ) : (
                members.map((m) => renderMember(m))
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Compact Discord-style Folder Tile (Collapsed)
  if (group.collapsed) {
    return (
      <RailSlot active={hasActiveChild}>
        <button
          ref={dropRef}
          type="button"
          {...groupDragHandlers}
          data-testid={`rail-folder-${group.id}`}
          onMouseEnter={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget)}
          onMouseLeave={onHideTooltip}
          onFocus={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget, 0)}
          onBlur={onHideTooltip}
          onClick={() => {
            onHideTooltip();
            onToggleCollapsed();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onHideTooltip();
            onContextMenu(e);
          }}
          aria-label={`Dossier ${group.name} (${members.length} projets)`}
          aria-expanded="false"
          aria-describedby={isTooltipVisible ? tooltipId : undefined}
          className={`relative w-10 h-10 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
            isDraggingGroup ? 'dnd-source-active' : ''
          } ${groupOrderClass} ${
            isProjectOver || isDumpOver
              ? 'ring-2 ring-[var(--accent)] scale-105'
              : 'hover:brightness-105'
          }`}
          style={{
            backgroundColor: hexWithAlpha(folderColor, isProjectOver ? 0.25 : 0.16),
            borderColor: isProjectOver ? 'var(--accent)' : hexWithAlpha(folderColor, 0.35),
            borderStyle: members.length === 0 ? 'dashed' : 'solid',
          }}
        >
          {group.emoji ? (
            <span className="text-base leading-none pointer-events-none">{group.emoji}</span>
          ) : members.length === 0 ? (
            <Folder
              className="w-[18px] h-[18px] pointer-events-none opacity-80"
              style={{ color: folderColor }}
              aria-hidden="true"
            />
          ) : (
            <div className="grid grid-cols-2 gap-[3px] p-1.5 w-full h-full pointer-events-none">
              {members.slice(0, 4).map((m) => {
                const mColor = m.color || folderColor;
                const mFg = getContrastForeground(mColor);
                return (
                  <span
                    key={m.id}
                    className="rounded-[4px] flex items-center justify-center text-[7px] font-bold leading-none overflow-hidden"
                    style={{ backgroundColor: mColor, color: mFg }}
                  >
                    {spaceIcons[m.id] ? (
                      <img src={spaceIcons[m.id]} alt="" className="w-full h-full object-cover" />
                    ) : (
                      computeProjectInitials(m.name, initialsMode).slice(0, 1)
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {totalDirty > 0 && !hasBusyChild && (
            <span
              className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white ring-2"
              style={{
                backgroundColor: 'var(--accent-strong)',
                ['--tw-ring-color' as string]: 'var(--bg-rail)',
              }}
            >
              {totalDirty > 99 ? '99+' : totalDirty}
            </span>
          )}

          {hasBusyChild ? (
            <span
              className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[var(--bg-surface)] flex items-center justify-center shadow ring-2"
              style={{ ['--tw-ring-color' as string]: 'var(--bg-rail)' }}
            >
              <Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--accent)]" />
            </span>
          ) : hasDrift ? (
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2"
              style={{
                backgroundColor: 'var(--status-warning)',
                ['--tw-ring-color' as string]: 'var(--bg-rail)',
              }}
            />
          ) : null}
        </button>
      </RailSlot>
    );
  }

  // Expanded Compact Capsule
  return (
    <div
      className={`relative w-full flex flex-col items-center shrink-0 ${
        isDraggingGroup ? 'dnd-source-active' : ''
      } ${groupOrderClass}`}
    >
      {hasActiveChild && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full"
          style={{ backgroundColor: folderColor }}
        />
      )}
      <div
        ref={dropRef}
        data-testid={`rail-folder-${group.id}`}
        className={`w-[52px] rounded-2xl border py-1.5 flex flex-col items-center gap-1.5 transition-all ${
          isProjectOver ? 'ring-2 ring-[var(--accent)]' : ''
        }`}
        style={{
          backgroundColor: hexWithAlpha(folderColor, isProjectOver ? 0.18 : 0.1),
          borderColor: isProjectOver ? 'var(--accent)' : hexWithAlpha(folderColor, 0.25),
        }}
      >
        <button
          type="button"
          {...groupDragHandlers}
          onMouseEnter={(e) => onShowTooltip(tooltipKey, tooltipPayload, e.currentTarget)}
          onMouseLeave={onHideTooltip}
          onClick={() => {
            onHideTooltip();
            onToggleCollapsed();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onHideTooltip();
            onContextMenu(e);
          }}
          aria-label={`Replier le dossier ${group.name}`}
          aria-expanded="true"
          className="w-9 h-7 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          style={{ color: folderColor }}
        >
          {group.emoji ? (
            <span className="text-sm leading-none">{group.emoji}</span>
          ) : (
            <FolderOpen className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        {members.length === 0 ? (
          <div
            aria-hidden="true"
            className="w-8 h-8 rounded-lg border border-dashed flex items-center justify-center text-[var(--text-muted)] opacity-70"
            style={{ borderColor: hexWithAlpha(folderColor, 0.45) }}
          >
            <Plus className="w-3 h-3" />
          </div>
        ) : (
          members.map((m) => renderMember(m))
        )}
      </div>
    </div>
  );
}

// ── Dynamic Rail Drop Zones (Favoris / Hors groupe / + Nouveau groupe) ────────

function RailDynamicDropZone({
  id,
  testId,
  isExpanded,
  compactIcon,
  label,
  dropLabel,
  accent,
  onDropProject,
}: {
  id: string;
  testId: string;
  isExpanded: boolean;
  compactIcon: React.ReactNode;
  label: string;
  dropLabel: string;
  accent?: string;
  onDropProject: (dragged: Extract<DragPayload, { kind: 'project' }>) => void;
}) {
  const { ref, isOver } = useDropTarget({
    id,
    mode: 'container',
    priority: 7,
    accepts: (p) => p.kind === 'project',
    getLabel: () => dropLabel,
    onDrop: (p) => {
      if (p.kind === 'project') onDropProject(p);
    },
  });

  if (isExpanded) {
    return (
      <div className="w-full px-2.5 shrink-0">
        <div
          ref={ref}
          data-testid={testId}
          className={`w-full h-8 px-2.5 rounded-xl border border-dashed flex items-center justify-center gap-1.5 text-[11px] font-medium transition-all ${
            isOver
              ? 'dnd-drop-zone-active text-[var(--accent)]'
              : 'dnd-drop-zone-ready text-[var(--text-muted)]'
          }`}
          style={{
            borderColor: isOver ? accent || 'var(--accent)' : undefined,
            color: isOver && accent ? accent : undefined,
          }}
        >
          {compactIcon}
          <span className="truncate">{isOver ? dropLabel : label}</span>
        </div>
      </div>
    );
  }

  return (
    <RailSlot>
      <div
        ref={ref}
        data-testid={testId}
        title={label}
        aria-label={label}
        className={`w-10 h-9 rounded-xl border border-dashed flex items-center justify-center transition-all ${
          isOver
            ? 'dnd-drop-zone-active text-[var(--accent)] scale-105'
            : 'dnd-drop-zone-ready text-[var(--text-muted)]'
        }`}
        style={{
          borderColor: isOver ? accent || 'var(--accent)' : undefined,
          color: isOver && accent ? accent : undefined,
        }}
      >
        {compactIcon}
      </div>
    </RailSlot>
  );
}

// ── Main NookiRail ────────────────────────────────────────────────────────────

export function NookiRail({
  spaces,
  projectGroups,
  projectSortMode,
  projectRailGrouped,
  railWidth,
  repoSummaries,
  activeTarget,
  opsBySpace,
  spaceIcons,
  initialsMode,
  theme,
  openDumpCount,
  openTasksCount,
  onSelectTarget,
  onOpenPalette,
  onOpenProjectsHub,
  onChangeRailWidth,
  onChangeProjectRailPrefs,
  onAutoGroupByFolder,
  onToggleGroupCollapsed,
  onTogglePinProject,
  onAssignProjectGroup,
  onDeleteProjectGroup,
  onMoveProjectDrop,
  onRequestCreateGroupWithProjects,
  onReorderProjectGroups,
  onDropDumpOnSpace,
  onAddProject,
  onAddGrimoire,
  onRenameSpace,
  onCustomizeSpace,
  onDetachSpace,
  onOpenSanctuaryWindow,
  onRemoveSpace,
  onCycleTheme,
  onOpenSettings,
}: NookiRailProps) {
  const modules = useModules();
  const activeDrag = useActiveDrag();
  const tooltipId = useId();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
  const [sortPopoverTop, setSortPopoverTop] = useState(140);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);
  const sortPopoverRef = useRef<HTMLDivElement>(null);

  // Live smooth drag-resize width
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const lastExpandedWidthRef = useRef(
    railWidth > EXPAND_SNAP_THRESHOLD ? railWidth : EXPANDED_DEFAULT_WIDTH
  );

  useEffect(() => {
    if (railWidth > EXPAND_SNAP_THRESHOLD) {
      lastExpandedWidthRef.current = railWidth;
    }
  }, [railWidth]);

  const effectiveWidth = dragWidth ?? (railWidth > EXPAND_SNAP_THRESHOLD ? railWidth : COMPACT_WIDTH);
  const isExpanded = effectiveWidth > EXPAND_SNAP_THRESHOLD;

  // Rich hover tooltip state with instant handoff between icons (interest-delay pattern)
  const [tooltip, setTooltip] = useState<ActiveTooltipState | null>(null);
  const tooltipTimerRef = useRef<number | null>(null);
  const tooltipVisibleRef = useRef(false);
  tooltipVisibleRef.current = Boolean(tooltip);

  const hideTooltip = useCallback(() => {
    if (tooltipTimerRef.current) {
      window.clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
    setTooltip(null);
  }, []);

  const showTooltipFor = useCallback(
    (key: string, data: RailTooltipData, el: HTMLElement, delayMs?: number) => {
      if (menu || sortPopoverOpen || isResizing || activeDrag) return;
      if (tooltipTimerRef.current) {
        window.clearTimeout(tooltipTimerRef.current);
        tooltipTimerRef.current = null;
      }
      const rect = el.getBoundingClientRect();
      const apply = () => {
        setTooltip({
          key,
          data,
          top: rect.top,
          height: rect.height,
        });
      };
      const resolvedDelay =
        delayMs !== undefined
          ? delayMs
          : tooltipVisibleRef.current
            ? 0
            : isExpanded
              ? 320
              : 130;
      if (resolvedDelay <= 0) {
        apply();
      } else {
        tooltipTimerRef.current = window.setTimeout(apply, resolvedDelay);
      }
    },
    [menu, sortPopoverOpen, isResizing, isExpanded, activeDrag]
  );

  useEffect(() => {
    return () => {
      if (tooltipTimerRef.current) window.clearTimeout(tooltipTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (menu || sortPopoverOpen || isResizing || activeDrag) hideTooltip();
  }, [menu, sortPopoverOpen, isResizing, activeDrag, hideTooltip]);

  const grimoires = useMemo(() => spaces.filter((s) => s.kind === 'grimoire'), [spaces]);
  const projects = useMemo(() => spaces.filter((s) => s.kind === 'project'), [spaces]);
  const groupMap = useMemo(() => {
    const map = new Map<string, ProjectGroup>();
    for (const g of projectGroups) map.set(g.id, g);
    return map;
  }, [projectGroups]);

  const showProjectsZone = modules.git || modules.docs || modules.tickets || modules.tasks || modules.terminal;
  const showMindZone = modules.sanctuary || modules.tasks || modules.grimoires;
  const activeSpaceId = activeTarget.kind === 'space' ? activeTarget.spaceId : null;

  const layout = useMemo(
    () =>
      buildRailProjectLayout(
        projects,
        projectGroups,
        projectSortMode,
        projectRailGrouped,
        repoSummaries,
        activeSpaceId,
        opsBySpace
      ),
    [
      projects,
      projectGroups,
      projectSortMode,
      projectRailGrouped,
      repoSummaries,
      activeSpaceId,
      opsBySpace,
    ]
  );

  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;
  const themeLabel = theme === 'light' ? 'Clair' : theme === 'dark' ? 'Sombre' : 'Système';

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!sortPopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !sortPopoverRef.current?.contains(target) &&
        !sortTriggerRef.current?.contains(target)
      ) {
        setSortPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortPopoverOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sortPopoverOpen]);

  useEffect(() => {
    if (!tooltip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hideTooltip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tooltip, hideTooltip]);

  const toggleRailExpanded = useCallback(() => {
    hideTooltip();
    if (isExpanded) {
      onChangeRailWidth(COMPACT_WIDTH);
    } else {
      onChangeRailWidth(
        Math.max(EXPANDED_MIN_WIDTH, Math.min(EXPANDED_MAX_WIDTH, lastExpandedWidthRef.current))
      );
    }
  }, [isExpanded, onChangeRailWidth, hideTooltip]);

  // Smooth horizontal drag resize on right rail edge
  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    hideTooltip();
    setIsResizing(true);
    let latestWidth = effectiveWidth;

    const onMove = (ev: PointerEvent) => {
      const raw = ev.clientX;
      if (raw <= EXPAND_SNAP_THRESHOLD) {
        latestWidth = COMPACT_WIDTH;
      } else {
        latestWidth = Math.max(EXPANDED_MIN_WIDTH, Math.min(EXPANDED_MAX_WIDTH, Math.round(raw)));
      }
      setDragWidth(latestWidth);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setIsResizing(false);
      setDragWidth(null);
      if (latestWidth !== railWidth) {
        onChangeRailWidth(latestWidth);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const isSpaceActive = (id: string) =>
    activeTarget.kind === 'space' && activeTarget.spaceId === id;

  const currentProjectOrderIds = useMemo(() => {
    const out: string[] = [];
    for (const p of layout.pinned) out.push(p.id);
    for (const f of layout.folders) {
      for (const p of f.projects) out.push(p.id);
    }
    for (const p of layout.ungrouped) out.push(p.id);
    return out;
  }, [layout]);

  const handleDropProjectOnProject = (
    dragged: Extract<DragPayload, { kind: 'project' }>,
    target: SpaceEntry,
    position: DropPosition
  ) => {
    if (dragged.spaceId === target.id) return;
    if (position === 'merge') {
      onRequestCreateGroupWithProjects([dragged.spaceId, target.id]);
      return;
    }
    const nextIds = computeReorderedIds(
      currentProjectOrderIds,
      dragged.spaceId,
      target.id,
      position === 'after' ? 'after' : 'before'
    );
    const targetPinned = target.pinned;
    onMoveProjectDrop({
      spaceId: dragged.spaceId,
      updateGroup: projectRailGrouped && !targetPinned,
      targetGroupId: target.group_id,
      pinned: targetPinned,
      orderedIds: nextIds,
      toastMessage:
        projectSortMode !== 'manual' ? 'Ordre personnalisé enregistré (tri Manuel)' : undefined,
    });
  };

  const handleDropGroupOnFolder = (
    draggedGroupId: string,
    targetGroupId: string,
    position: DropPosition
  ) => {
    if (draggedGroupId === targetGroupId) return;
    const visibleIds = layout.folders.map((f) => f.group.id);
    const reordered = computeReorderedIds(
      visibleIds,
      draggedGroupId,
      targetGroupId,
      position === 'after' ? 'after' : 'before'
    );
    const seen = new Set(reordered);
    for (const g of projectGroups) {
      if (!seen.has(g.id)) reordered.push(g.id);
    }
    onReorderProjectGroups(reordered);
  };

  const handleMoveProjectStep = (spaceId: string, direction: 'up' | 'down') => {
    const idx = currentProjectOrderIds.indexOf(spaceId);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= currentProjectOrderIds.length) return;
    const next = [...currentProjectOrderIds];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    onMoveProjectDrop({ spaceId, orderedIds: next });
  };

  const handleMoveGroupStep = (groupId: string, direction: 'up' | 'down') => {
    const ids = layout.folders.map((f) => f.group.id);
    const idx = ids.indexOf(groupId);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= ids.length) return;
    const next = [...ids];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    onReorderProjectGroups(next);
  };

  const isDraggingProject = activeDrag?.payload.kind === 'project';
  const draggedProjectPayload =
    activeDrag?.payload.kind === 'project' ? activeDrag.payload : null;

  const showPinnedDropZone = isDraggingProject && !draggedProjectPayload?.pinned;
  const showUngroupedDropZone =
    isDraggingProject &&
    projectRailGrouped &&
    Boolean(draggedProjectPayload?.groupId || draggedProjectPayload?.pinned);

  const renderProjectItem = (proj: SpaceEntry, insideFolder = false) => (
    <RailProjectItem
      key={proj.id}
      proj={proj}
      insideFolder={insideFolder}
      isExpanded={isExpanded}
      active={isSpaceActive(proj.id)}
      op={opsBySpace[proj.id]}
      summary={repoSummaries.get(proj.id)}
      group={proj.group_id ? groupMap.get(proj.group_id) : undefined}
      iconUrl={spaceIcons[proj.id]}
      initialsMode={initialsMode}
      projectRailGrouped={projectRailGrouped}
      tooltipId={tooltipId}
      isTooltipVisible={tooltip?.key === `proj:${proj.id}`}
      onShowTooltip={showTooltipFor}
      onHideTooltip={hideTooltip}
      onSelect={() => onSelectTarget({ kind: 'space', spaceId: proj.id })}
      onContextMenu={(e) => setMenu({ kind: 'space', space: proj, x: e.clientX, y: e.clientY })}
      onDropProjectOnSelf={(dragged, pos) => handleDropProjectOnProject(dragged, proj, pos)}
      onDropDump={onDropDumpOnSpace ? (entry) => onDropDumpOnSpace(entry, proj) : undefined}
    />
  );

  return (
    <aside
      aria-label="Nooki Navigation Rail"
      className={`relative shrink-0 h-full flex flex-col py-3 border-r select-none overflow-hidden ${
        isResizing ? '' : 'transition-[width] duration-150 ease-out'
      }`}
      style={{
        width: `${effectiveWidth}px`,
        backgroundColor: 'var(--bg-rail)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Top Nooki Brand Bar + Global Universal Search */}
      {isExpanded ? (
        <div className="w-full px-3 pb-2.5 flex flex-col gap-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <NookiIcon
                alt="Nooki"
                className="w-7 h-7 rounded-lg block object-cover shrink-0 shadow-xs ring-1 ring-black/10 dark:ring-white/15"
              />
              <span className="text-[13.5px] font-bold tracking-tight leading-none truncate">
                Nooki
              </span>
            </div>

            <button
              type="button"
              onClick={toggleRailExpanded}
              aria-label="Réduire la barre latérale"
              title="Réduire la barre latérale (⌘\)"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenPalette}
            aria-label="Recherche universelle (⌘K)"
            title="Recherche universelle & Commandes (⌘K)"
            className="nooki-a11y-focus w-full h-8 px-2.5 rounded-xl border flex items-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shadow-2xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left truncate">Rechercher…</span>
            <kbd
              className="px-1.5 py-0.5 rounded-md border font-mono text-[10px] leading-none text-[var(--text-muted)] shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              ⌘K
            </kbd>
          </button>
        </div>
      ) : (
        <div className="w-full flex flex-col items-center gap-2 pb-2.5 shrink-0">
          <div className="w-10 h-10 rounded-xl overflow-hidden shadow-sm ring-1 ring-black/10 dark:ring-white/15">
            <NookiIcon alt="Nooki" className="w-full h-full block object-cover" />
          </div>

          <button
            type="button"
            onMouseEnter={(e) =>
              showTooltipFor(
                'search',
                { kind: 'simple', title: 'Recherche universelle & Commandes', shortcut: '⌘K' },
                e.currentTarget
              )
            }
            onMouseLeave={hideTooltip}
            onClick={() => {
              hideTooltip();
              onOpenPalette();
            }}
            aria-label="Recherche universelle (⌘K)"
            className="nooki-a11y-focus w-10 h-8 rounded-xl border flex items-center justify-center bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer shadow-2xs"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Search className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onMouseEnter={(e) =>
              showTooltipFor(
                'expand-rail',
                { kind: 'simple', title: 'Agrandir la barre latérale', shortcut: '⌘\\' },
                e.currentTarget
              )
            }
            onMouseLeave={hideTooltip}
            onClick={toggleRailExpanded}
            aria-label="Agrandir la barre latérale"
            className="w-10 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Scrollable Zones 1 & 2 */}
      <div
        data-dnd-scroll="y"
        className={`flex-1 w-full overflow-y-auto flex flex-col gap-3 pb-3 ${
          isExpanded ? 'scroller' : 'rail-scroll items-center'
        }`}
      >
        {/* ZONE 1: Mind & Sanctuary */}
        {showMindZone && (
          <div className={`w-full flex flex-col ${isExpanded ? 'gap-1' : 'items-center gap-2'}`}>
            {isExpanded ? (
              <div className="px-3.5 pt-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Esprit
              </div>
            ) : (
              <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
            )}

            {modules.sanctuary && (
              <RailSlot active={activeTarget.kind === 'sanctuary'} expanded={isExpanded}>
                {isExpanded ? (
                  <button
                    type="button"
                    onClick={() => onSelectTarget({ kind: 'sanctuary' })}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onOpenSanctuaryWindow();
                    }}
                    aria-label="Sas de décharge mentale"
                    className={`w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      activeTarget.kind === 'sanctuary'
                        ? 'text-white font-semibold shadow-xs'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                    style={{
                      background:
                        activeTarget.kind === 'sanctuary' ? 'var(--brand-gradient)' : undefined,
                    }}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Sparkles
                        className={`w-4 h-4 shrink-0 ${
                          activeTarget.kind === 'sanctuary' ? 'text-white' : 'text-[var(--accent)]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">Sas de décharge</span>
                    </span>
                    {openDumpCount > 0 && (
                      <span
                        className="min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center text-white shrink-0"
                        style={{
                          backgroundColor:
                            activeTarget.kind === 'sanctuary'
                              ? 'rgba(255,255,255,0.25)'
                              : 'var(--accent-rose)',
                        }}
                      >
                        {openDumpCount}
                      </span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onMouseEnter={(e) =>
                      showTooltipFor(
                        'sanctuary',
                        {
                          kind: 'simple',
                          title: 'Sas de décharge mentale',
                          subtitle:
                            openDumpCount > 0
                              ? `${openDumpCount} à trier · Clic droit : fenêtre Zen`
                              : 'Clic droit : fenêtre Zen détachée',
                        },
                        e.currentTarget
                      )
                    }
                    onMouseLeave={hideTooltip}
                    onClick={() => {
                      hideTooltip();
                      onSelectTarget({ kind: 'sanctuary' });
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      hideTooltip();
                      onOpenSanctuaryWindow();
                    }}
                    aria-label="Sas de décharge mentale"
                    className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                      activeTarget.kind === 'sanctuary'
                        ? 'shadow-sm text-white'
                        : 'text-[var(--accent)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border'
                    }`}
                    style={{
                      background:
                        activeTarget.kind === 'sanctuary' ? 'var(--brand-gradient)' : undefined,
                      borderColor:
                        activeTarget.kind === 'sanctuary' ? 'transparent' : 'var(--border-subtle)',
                    }}
                  >
                    <Sparkles className="w-[18px] h-[18px]" aria-hidden="true" />
                    {openDumpCount > 0 && (
                      <span
                        className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white ring-2"
                        style={{
                          backgroundColor: 'var(--accent-rose)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      >
                        {openDumpCount > 9 ? '9+' : openDumpCount}
                      </span>
                    )}
                  </button>
                )}
              </RailSlot>
            )}

            {modules.tasks && (
              <RailSlot active={activeTarget.kind === 'tasks'} expanded={isExpanded}>
                {isExpanded ? (
                  <button
                    type="button"
                    onClick={() => onSelectTarget({ kind: 'tasks' })}
                    aria-label="Toutes mes tâches"
                    className={`w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      activeTarget.kind === 'tasks'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <CheckSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">Toutes mes tâches</span>
                    </span>
                    {openTasksCount > 0 && (
                      <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                        {openTasksCount}
                      </span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onMouseEnter={(e) =>
                      showTooltipFor(
                        'tasks',
                        {
                          kind: 'simple',
                          title: 'Toutes mes tâches',
                          subtitle:
                            openTasksCount > 0
                              ? `${openTasksCount} ouverte${openTasksCount > 1 ? 's' : ''}`
                              : 'Aucune tâche ouverte',
                        },
                        e.currentTarget
                      )
                    }
                    onMouseLeave={hideTooltip}
                    onClick={() => {
                      hideTooltip();
                      onSelectTarget({ kind: 'tasks' });
                    }}
                    aria-label="Toutes mes tâches"
                    className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                      activeTarget.kind === 'tasks'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <CheckSquare className="w-[18px] h-[18px]" aria-hidden="true" />
                    {openTasksCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2"
                        style={{
                          backgroundColor: 'var(--accent)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      />
                    )}
                  </button>
                )}
              </RailSlot>
            )}

            {modules.grimoires && (
              <>
                {grimoires.map((g) => (
                  <RailGrimoireItem
                    key={g.id}
                    grimoire={g}
                    active={isSpaceActive(g.id)}
                    isExpanded={isExpanded}
                    onSelect={() => {
                      hideTooltip();
                      onSelectTarget({ kind: 'space', spaceId: g.id });
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      hideTooltip();
                      setMenu({ kind: 'space', space: g, x: e.clientX, y: e.clientY });
                    }}
                    onHoverTooltip={(el) =>
                      showTooltipFor(
                        `grim:${g.id}`,
                        { kind: 'simple', title: g.name, subtitle: 'Grimoire Markdown' },
                        el
                      )
                    }
                    onLeaveTooltip={hideTooltip}
                    onDropDump={
                      onDropDumpOnSpace ? (entry) => onDropDumpOnSpace(entry, g) : undefined
                    }
                  />
                ))}

                <RailSlot expanded={isExpanded}>
                  {isExpanded ? (
                    <button
                      type="button"
                      onClick={onAddGrimoire}
                      aria-label="Ajouter un Grimoire"
                      className="w-full h-8 px-2.5 rounded-xl flex items-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <BookPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">Nouveau Grimoire</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onMouseEnter={(e) =>
                        showTooltipFor(
                          'add-grimoire',
                          { kind: 'simple', title: 'Ajouter / Ouvrir un Grimoire' },
                          e.currentTarget
                        )
                      }
                      onMouseLeave={hideTooltip}
                      onClick={() => {
                        hideTooltip();
                        onAddGrimoire();
                      }}
                      aria-label="Ajouter un Grimoire"
                      className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <BookPlus className="w-[17px] h-[17px]" aria-hidden="true" />
                    </button>
                  )}
                </RailSlot>
              </>
            )}
          </div>
        )}

        {/* ZONE 2: Code Projects */}
        {showProjectsZone && (
          <div className={`w-full flex flex-col ${isExpanded ? 'gap-1.5' : 'items-center gap-2'}`}>
            {isExpanded ? (
              <div className="px-3.5 pt-2 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={onOpenProjectsHub}
                  aria-label="Mes Projets (⌘P)"
                  className={`text-[10px] font-semibold uppercase tracking-wider cursor-pointer transition-colors ${
                    activeTarget.kind === 'projects'
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Projets ({projects.length})
                </button>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={onOpenProjectsHub}
                    title="Mes Projets — Tableau & Groupes (⌘P)"
                    aria-label="Ouvrir le tableau Mes Projets"
                    className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                      activeTarget.kind === 'projects'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    ref={sortTriggerRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={sortPopoverOpen}
                    onClick={() => {
                      const rect = sortTriggerRef.current?.getBoundingClientRect();
                      if (rect) setSortPopoverTop(Math.min(rect.top, window.innerHeight - 280));
                      setSortPopoverOpen((v) => !v);
                    }}
                    title={`Tri : ${SORT_MODE_LABELS[projectSortMode]}`}
                    aria-label="Trier et grouper les projets"
                    className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                      sortPopoverOpen
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={onAddProject}
                    title="Ajouter un projet"
                    aria-label="Ajouter un projet"
                    className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

                <RailSlot active={activeTarget.kind === 'projects'}>
                  <button
                    type="button"
                    onMouseEnter={(e) =>
                      showTooltipFor(
                        'projects-hub',
                        {
                          kind: 'simple',
                          title: `Mes Projets (${projects.length})`,
                          subtitle: 'Tableau par groupes, filtres & glisser/déposer',
                          shortcut: '⌘P',
                        },
                        e.currentTarget
                      )
                    }
                    onMouseLeave={hideTooltip}
                    onClick={() => {
                      hideTooltip();
                      onOpenProjectsHub();
                    }}
                    aria-label="Mes Projets (⌘P)"
                    className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors cursor-pointer ${
                      activeTarget.kind === 'projects'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)]'
                    }`}
                    style={{
                      borderColor:
                        activeTarget.kind === 'projects'
                          ? 'var(--accent)'
                          : 'var(--border-subtle)',
                    }}
                  >
                    <LayoutGrid className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>
                </RailSlot>

                <RailSlot>
                  <button
                    ref={sortTriggerRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={sortPopoverOpen}
                    onMouseEnter={(e) =>
                      showTooltipFor(
                        'sort-btn',
                        {
                          kind: 'simple',
                          title: 'Trier & grouper',
                          subtitle: `${SORT_MODE_LABELS[projectSortMode]} · ${projectRailGrouped ? 'Groupé' : 'À plat'}`,
                        },
                        e.currentTarget
                      )
                    }
                    onMouseLeave={hideTooltip}
                    onClick={() => {
                      hideTooltip();
                      const rect = sortTriggerRef.current?.getBoundingClientRect();
                      if (rect) setSortPopoverTop(Math.min(rect.top, window.innerHeight - 280));
                      setSortPopoverOpen((v) => !v);
                    }}
                    aria-label="Trier et grouper les projets"
                    className={`w-10 h-7 rounded-lg flex items-center justify-center gap-1 text-[10px] transition-colors cursor-pointer ${
                      sortPopoverOpen
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </RailSlot>
              </>
            )}

            {/* Dynamic Pin Drop Zone when dragging an unpinned project */}
            {showPinnedDropZone && (
              <RailDynamicDropZone
                id="rail:zone:pinned"
                testId="rail-drop-pinned"
                isExpanded={isExpanded}
                compactIcon={<Star className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />}
                label="Épingler en favori"
                dropLabel="⭐ Épingler en favori"
                accent="#f59e0b"
                onDropProject={(dragged) =>
                  onMoveProjectDrop({
                    spaceId: dragged.spaceId,
                    pinned: true,
                    toastMessage: `« ${dragged.name} » épinglé en favori ⭐`,
                  })
                }
              />
            )}

            {/* Pinned Favorites */}
            {layout.pinned.length > 0 && (
              <>
                <div className={`w-full flex flex-col ${isExpanded ? 'gap-0.5' : 'items-center gap-2'}`}>
                  {layout.pinned.map((proj) => renderProjectItem(proj, false))}
                </div>
                {(layout.folders.length > 0 || layout.ungrouped.length > 0) && (
                  <div
                    className={isExpanded ? 'mx-3.5 h-px my-0.5' : 'w-5 h-px my-0.5'}
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                  />
                )}
              </>
            )}

            {/* Collapsible Folders (including EMPTY groups!) */}
            {layout.folders.map((folder) => (
              <RailFolderItem
                key={folder.group.id}
                folder={folder}
                isExpanded={isExpanded}
                spaceIcons={spaceIcons}
                initialsMode={initialsMode}
                tooltipId={tooltipId}
                isTooltipVisible={tooltip?.key === `folder:${folder.group.id}`}
                onShowTooltip={showTooltipFor}
                onHideTooltip={hideTooltip}
                onToggleCollapsed={() => onToggleGroupCollapsed(folder.group.id)}
                onContextMenu={(e) =>
                  setMenu({ kind: 'group', group: folder.group, x: e.clientX, y: e.clientY })
                }
                onDropProjectInFolder={(dragged) =>
                  onMoveProjectDrop({
                    spaceId: dragged.spaceId,
                    updateGroup: true,
                    targetGroupId: folder.group.id,
                    pinned: false,
                    toastMessage: `« ${dragged.name} » déplacé dans « ${folder.group.name} »`,
                  })
                }
                onDropGroupOnSelf={(draggedGroupId, pos) =>
                  handleDropGroupOnFolder(draggedGroupId, folder.group.id, pos)
                }
                renderMember={(m) => renderProjectItem(m, true)}
              />
            ))}

            {/* Dynamic Ungrouped Drop Zone when dragging a grouped/pinned project */}
            {showUngroupedDropZone && (
              <RailDynamicDropZone
                id="rail:zone:ungrouped"
                testId="rail-drop-ungrouped"
                isExpanded={isExpanded}
                compactIcon={<List className="w-3.5 h-3.5" aria-hidden="true" />}
                label="Hors groupe"
                dropLabel="→ Retirer du groupe"
                onDropProject={(dragged) =>
                  onMoveProjectDrop({
                    spaceId: dragged.spaceId,
                    updateGroup: true,
                    targetGroupId: null,
                    pinned: false,
                    toastMessage: `« ${dragged.name} » placé hors groupe`,
                  })
                }
              />
            )}

            {/* Ungrouped (or flat unpinned) projects */}
            {layout.ungrouped.map((proj) => renderProjectItem(proj, false))}

            {/* Dynamic "+ Nouveau groupe" Drop Zone during any project drag */}
            {isDraggingProject && (
              <RailDynamicDropZone
                id="rail:zone:new-group"
                testId="rail-drop-new-group"
                isExpanded={isExpanded}
                compactIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                label="Nouveau groupe"
                dropLabel="✨ Créer un nouveau groupe"
                onDropProject={(dragged) => onRequestCreateGroupWithProjects([dragged.spaceId])}
              />
            )}

            {/* Add Project Button (Compact mode) */}
            {!isExpanded && !isDraggingProject && (
              <RailSlot>
                <button
                  type="button"
                  onMouseEnter={(e) =>
                    showTooltipFor(
                      'add-project',
                      { kind: 'simple', title: 'Ajouter un projet Git' },
                      e.currentTarget
                    )
                  }
                  onMouseLeave={hideTooltip}
                  onClick={() => {
                    hideTooltip();
                    onAddProject();
                  }}
                  aria-label="Ajouter un projet"
                  className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <FolderPlus className="w-[17px] h-[17px]" aria-hidden="true" />
                </button>
              </RailSlot>
            )}
          </div>
        )}
      </div>

      {/* ZONE 3: Forge & System */}
      <div
        className={`w-full flex flex-col pt-2.5 border-t shrink-0 ${
          isExpanded ? 'gap-1' : 'items-center gap-1.5'
        }`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {modules.ssh && (
          <RailSlot active={activeTarget.kind === 'ssh'} expanded={isExpanded}>
            {isExpanded ? (
              <button
                type="button"
                onClick={() => onSelectTarget({ kind: 'ssh' })}
                aria-label="Serveurs SSH et SFTP"
                className={`w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                  activeTarget.kind === 'ssh'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Server className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Serveurs & SSH</span>
              </button>
            ) : (
              <button
                type="button"
                onMouseEnter={(e) =>
                  showTooltipFor(
                    'ssh',
                    { kind: 'simple', title: 'Serveurs & SSH', subtitle: 'Explorateur SFTP & terminal distant' },
                    e.currentTarget
                  )
                }
                onMouseLeave={hideTooltip}
                onClick={() => {
                  hideTooltip();
                  onSelectTarget({ kind: 'ssh' });
                }}
                aria-label="Serveurs SSH et SFTP"
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                  activeTarget.kind === 'ssh'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Server className="w-[18px] h-[18px]" aria-hidden="true" />
              </button>
            )}
          </RailSlot>
        )}

        {modules.forge && (
          <RailSlot active={activeTarget.kind === 'forge'} expanded={isExpanded}>
            {isExpanded ? (
              <button
                type="button"
                onClick={() => onSelectTarget({ kind: 'forge' })}
                aria-label="Forge GitNook et GitHub"
                className={`w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                  activeTarget.kind === 'forge'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Forge (GitNook & GitHub)</span>
              </button>
            ) : (
              <button
                type="button"
                onMouseEnter={(e) =>
                  showTooltipFor(
                    'forge',
                    { kind: 'simple', title: 'Forge', subtitle: 'GitNook Server & GitHub' },
                    e.currentTarget
                  )
                }
                onMouseLeave={hideTooltip}
                onClick={() => {
                  hideTooltip();
                  onSelectTarget({ kind: 'forge' });
                }}
                aria-label="Forge GitNook et GitHub"
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                  activeTarget.kind === 'forge'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="w-[18px] h-[18px]" aria-hidden="true" />
              </button>
            )}
          </RailSlot>
        )}

        <RailSlot expanded={isExpanded}>
          {isExpanded ? (
            <button
              type="button"
              onClick={onCycleTheme}
              aria-label="Changer de thème"
              className="w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <ThemeIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Thème</span>
              </span>
              <span className="text-[10.5px] text-[var(--text-muted)]">{themeLabel}</span>
            </button>
          ) : (
            <button
              type="button"
              onMouseEnter={(e) =>
                showTooltipFor(
                  'theme',
                  { kind: 'simple', title: `Thème : ${themeLabel}` },
                  e.currentTarget
                )
              }
              onMouseLeave={hideTooltip}
              onClick={() => {
                hideTooltip();
                onCycleTheme();
              }}
              aria-label="Changer de thème"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <ThemeIcon className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          )}
        </RailSlot>

        <RailSlot expanded={isExpanded}>
          {isExpanded ? (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Paramètres"
              className="w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Paramètres & Modules</span>
            </button>
          ) : (
            <button
              type="button"
              onMouseEnter={(e) =>
                showTooltipFor(
                  'settings',
                  { kind: 'simple', title: 'Paramètres & Modules' },
                  e.currentTarget
                )
              }
              onMouseLeave={hideTooltip}
              onClick={() => {
                hideTooltip();
                onOpenSettings();
              }}
              aria-label="Paramètres"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          )}
        </RailSlot>
      </div>

      {/* Smooth Drag-Resize Handle on Right Edge (double-click to toggle compact/expanded) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Redimensionner la barre latérale"
        title="Glisser pour redimensionner · Double-clic pour basculer (⌘\)"
        onPointerDown={handleResizePointerDown}
        onDoubleClick={toggleRailExpanded}
        className={`absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize transition-colors z-20 ${
          isResizing
            ? 'bg-[var(--accent)] opacity-70'
            : 'hover:bg-[var(--accent)] hover:opacity-45'
        }`}
      />

      {/* Floating Rich Hover Tooltip */}
      {tooltip && !activeDrag && (
        <RailTooltip
          id={tooltipId}
          data={tooltip.data}
          anchorTop={tooltip.top}
          anchorHeight={tooltip.height}
          railWidth={effectiveWidth}
          initialsMode={initialsMode}
          repoSummaries={repoSummaries}
        />
      )}

      {/* Quick Sort & Grouping Popover anchored right beside the rail */}
      {sortPopoverOpen && (
        <div
          ref={sortPopoverRef}
          role="menu"
          aria-label="Options de tri et regroupement"
          className="fixed z-50 w-60 rounded-2xl border p-2 shadow-xl text-xs flex flex-col gap-1.5"
          style={{
            top: sortPopoverTop,
            left: effectiveWidth + 6,
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="grid grid-cols-2 p-0.5 rounded-xl border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => onChangeProjectRailPrefs(projectSortMode, true)}
              className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                projectRailGrouped
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Groupé
            </button>
            <button
              type="button"
              onClick={() => onChangeProjectRailPrefs(projectSortMode, false)}
              className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                !projectRailGrouped
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              À plat
            </button>
          </div>

          <div className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Trier par
          </div>

          {(['manual', 'recent', 'activity', 'alpha'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={projectSortMode === mode}
              onClick={() => {
                onChangeProjectRailPrefs(mode, projectRailGrouped);
                setSortPopoverOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                projectSortMode === mode
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
              }`}
            >
              <span>{SORT_MODE_LABELS[mode]}</span>
              {projectSortMode === mode && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>
          ))}

          <hr
            aria-hidden="true"
            className="my-0.5 border-0 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAutoGroupByFolder();
              setSortPopoverOpen(false);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
            Grouper auto par dossier
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setSortPopoverOpen(false);
              onOpenProjectsHub();
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)]" />
              Ouvrir Tableau Mes Projets
            </span>
            <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘P</kbd>
          </button>
        </div>
      )}

      {/* Right-click context menus */}
      {menu && menu.kind === 'space' && (
        <div
          role="menu"
          className="fixed z-50 min-w-[220px] rounded-xl border p-1.5 shadow-xl text-xs"
          style={{
            top: Math.min(menu.y, window.innerHeight - 320),
            left: Math.min(menu.x + 8, window.innerWidth - 240),
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] truncate">
            {menu.space.name}
          </div>

          {menu.space.kind === 'project' && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onTogglePinProject(menu.space.id);
                  setMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
              >
                <Star
                  className={`w-3.5 h-3.5 ${menu.space.pinned ? 'fill-amber-400 text-amber-500' : 'text-[var(--accent)]'}`}
                />
                {menu.space.pinned ? 'Retirer des favoris' : 'Épingler en favori'}
              </button>

              <div className="flex items-center gap-1 px-1 py-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleMoveProjectStep(menu.space.id, 'up');
                    setMenu(null);
                  }}
                  className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3" />
                  Monter
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleMoveProjectStep(menu.space.id, 'down');
                    setMenu(null);
                  }}
                  className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  <ArrowDown className="w-3 h-3" />
                  Descendre
                </button>
              </div>
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRenameSpace(menu.space.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-[var(--accent)]" />
            {menu.space.kind === 'grimoire'
              ? 'Renommer Grimoire / dossier…'
              : 'Renommer projet / dossier…'}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDetachSpace(menu.space.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)]" />
            Détacher dans une fenêtre
          </button>

          {menu.space.kind === 'project' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCustomizeSpace(menu.space.id);
                setMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
              Apparence & icône
            </button>
          )}

          {menu.space.kind === 'project' && projectGroups.length > 0 && (
            <>
              <hr
                aria-hidden="true"
                className="my-1 border-0 border-t"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Groupe
              </div>
              <div className="max-h-32 overflow-y-auto scroller">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onAssignProjectGroup(menu.space.id, null);
                    setMenu(null);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left text-[var(--text-muted)] cursor-pointer"
                >
                  <span>Hors groupe</span>
                  {!menu.space.group_id && <Check className="w-3 h-3 text-[var(--accent)]" />}
                </button>
                {projectGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onAssignProjectGroup(menu.space.id, g.id);
                      setMenu(null);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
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
                    {menu.space.group_id === g.id && (
                      <Check className="w-3 h-3 text-[var(--accent)] shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}

          <hr
            aria-hidden="true"
            className="my-1 border-0 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRemoveSpace(menu.space.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
            style={{ color: 'var(--status-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Retirer de Nooki
          </button>
        </div>
      )}

      {menu && menu.kind === 'group' && (
        <div
          role="menu"
          className="fixed z-50 min-w-[200px] rounded-xl border p-1.5 shadow-xl text-xs"
          style={{
            top: Math.min(menu.y, window.innerHeight - 200),
            left: Math.min(menu.x + 8, window.innerWidth - 220),
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] truncate flex items-center gap-1.5">
            {menu.group.emoji ? <span>{menu.group.emoji}</span> : <Folder className="w-3 h-3" />}
            {menu.group.name}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onToggleGroupCollapsed(menu.group.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)]" />
            {menu.group.collapsed ? 'Déplier le dossier' : 'Replier le dossier'}
          </button>
          <div className="flex items-center gap-1 px-1 py-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleMoveGroupStep(menu.group.id, 'up');
                setMenu(null);
              }}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <ArrowUp className="w-3 h-3" />
              Monter
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleMoveGroupStep(menu.group.id, 'down');
                setMenu(null);
              }}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <ArrowDown className="w-3 h-3" />
              Descendre
            </button>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenProjectsHub();
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)]" />
            Modifier dans Mes Projets
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDeleteProjectGroup(menu.group.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
            style={{ color: 'var(--status-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Dissoudre le groupe
          </button>
        </div>
      )}
    </aside>
  );
}
