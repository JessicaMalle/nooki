import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  BookPlus,
  Check,
  CheckSquare,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Moon,
  Palette,
  Settings,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useModules } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import {
  buildRailProjectLayout,
  getProjectMetrics,
  SORT_MODE_LABELS,
  type RailFolderGroup,
} from '@/lib/projectOrganization';
import type {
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
  | { kind: 'forge' }
  | { kind: 'space'; spaceId: string };

interface NookiRailProps {
  spaces: SpaceEntry[];
  projectGroups: ProjectGroup[];
  projectSortMode: ProjectSortMode;
  projectRailGrouped: boolean;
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
  onOpenProjectsModal: () => void;
  onChangeProjectRailPrefs: (sortMode: ProjectSortMode, grouped: boolean) => void;
  onAutoGroupByFolder: () => void;
  onToggleGroupCollapsed: (groupId: string) => void;
  onTogglePinProject: (spaceId: string) => void;
  onAssignProjectGroup: (spaceId: string, groupId: string | null) => void;
  onDeleteProjectGroup: (groupId: string) => void;
  onReorderProjects: (
    orderedIds: string[],
    movedSpaceId?: string | null,
    newGroupId?: string | null,
    updateGroup?: boolean
  ) => void;
  onReorderProjectGroups: (orderedGroupIds: string[]) => void;
  onAddProject: () => void;
  onAddGrimoire: () => void;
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

function RailSlot({
  active,
  children,
}: {
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="relative w-full flex items-center justify-center shrink-0">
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

export function NookiRail({
  spaces,
  projectGroups,
  projectSortMode,
  projectRailGrouped,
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
  onOpenProjectsModal,
  onChangeProjectRailPrefs,
  onAutoGroupByFolder,
  onToggleGroupCollapsed,
  onTogglePinProject,
  onAssignProjectGroup,
  onDeleteProjectGroup,
  onReorderProjects,
  onReorderProjectGroups,
  onAddProject,
  onAddGrimoire,
  onCustomizeSpace,
  onDetachSpace,
  onOpenSanctuaryWindow,
  onRemoveSpace,
  onCycleTheme,
  onOpenSettings,
}: NookiRailProps) {
  const modules = useModules();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
  const [sortPopoverTop, setSortPopoverTop] = useState(140);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);
  const sortPopoverRef = useRef<HTMLDivElement>(null);

  // Drag & Drop state
  const [dragItem, setDragItem] = useState<
    { kind: 'project'; id: string } | { kind: 'group'; id: string } | null
  >(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const grimoires = useMemo(() => spaces.filter((s) => s.kind === 'grimoire'), [spaces]);
  const projects = useMemo(() => spaces.filter((s) => s.kind === 'project'), [spaces]);
  const showProjectsZone = modules.git || modules.docs;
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

  const isSpaceActive = (id: string) =>
    activeTarget.kind === 'space' && activeTarget.spaceId === id;

  // Ordered flat list of current visible projects to compute clean reorder arrays
  const currentProjectOrderIds = useMemo(() => {
    const out: string[] = [];
    for (const p of layout.pinned) out.push(p.id);
    for (const f of layout.folders) {
      for (const p of f.projects) out.push(p.id);
    }
    for (const p of layout.ungrouped) out.push(p.id);
    return out;
  }, [layout]);

  const handleDropProjectOnProject = (target: SpaceEntry) => {
    if (!dragItem || dragItem.kind !== 'project' || dragItem.id === target.id) return;
    const ids = currentProjectOrderIds.filter((id) => id !== dragItem.id);
    const idx = ids.indexOf(target.id);
    if (idx === -1) ids.push(dragItem.id);
    else ids.splice(idx, 0, dragItem.id);

    const movedProj = projects.find((p) => p.id === dragItem.id);
    const shouldUpdateGroup =
      projectRailGrouped && !target.pinned && movedProj?.group_id !== target.group_id;
    onReorderProjects(ids, dragItem.id, target.group_id, shouldUpdateGroup);
    setDragItem(null);
    setDropTargetKey(null);
  };

  const handleDropOnFolder = (folder: RailFolderGroup) => {
    if (!dragItem) return;
    if (dragItem.kind === 'project') {
      onAssignProjectGroup(dragItem.id, folder.group.id);
    } else if (dragItem.kind === 'group' && dragItem.id !== folder.group.id) {
      const ids = layout.folders.map((f) => f.group.id).filter((id) => id !== dragItem.id);
      const idx = ids.indexOf(folder.group.id);
      if (idx === -1) ids.push(dragItem.id);
      else ids.splice(idx, 0, dragItem.id);
      // Preserve any empty groups not visible in the rail at the end
      const visibleSet = new Set(ids);
      for (const g of projectGroups) {
        if (!visibleSet.has(g.id)) ids.push(g.id);
      }
      onReorderProjectGroups(ids);
    }
    setDragItem(null);
    setDropTargetKey(null);
  };

  const renderProjectTile = (proj: SpaceEntry, insideFolder = false) => {
    const active = isSpaceActive(proj.id);
    const op = opsBySpace[proj.id];
    const summary = repoSummaries.get(proj.id);
    const metrics = getProjectMetrics(summary);
    const isBusy = Boolean(op && (op.committing || op.pushing || op.pulling || op.fetching));
    const iconUrl = spaceIcons[proj.id];
    const LucideIcon = iconUrl ? null : getLucideIconById(proj.lucide_icon);
    const bg = proj.color || '#7c3aed';
    const fg = getContrastForeground(bg);
    const initials = computeProjectInitials(proj.name, initialsMode);
    const dropKey = `proj:${proj.id}`;
    const isDropTarget = dropTargetKey === dropKey && dragItem?.kind === 'project' && dragItem.id !== proj.id;

    const tile = (
      <button
        type="button"
        draggable
        onDragStart={(e) => {
          setDragItem({ kind: 'project', id: proj.id });
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', proj.id);
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDropTargetKey(null);
        }}
        onDragOver={(e) => {
          if (dragItem?.kind === 'project' && dragItem.id !== proj.id) {
            e.preventDefault();
            setDropTargetKey(dropKey);
          }
        }}
        onDragLeave={() => {
          if (dropTargetKey === dropKey) setDropTargetKey(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropProjectOnProject(proj);
        }}
        onClick={() => onSelectTarget({ kind: 'space', spaceId: proj.id })}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ kind: 'space', space: proj, x: e.clientX, y: e.clientY });
        }}
        title={`${proj.name}${summary?.branch ? ` (${summary.branch})` : ''}${metrics.dirtyCount > 0 ? ` · ${metrics.dirtyCount} modif(s)` : ''}${metrics.aheadCount > 0 ? ` · ↑${metrics.aheadCount}` : ''}${metrics.hasDrift ? ' · doc en drift' : ''}`}
        aria-label={proj.name}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center font-semibold text-xs transition-all cursor-pointer ${
          active ? 'shadow-md opacity-100' : 'opacity-85 hover:opacity-100'
        } ${isDropTarget ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-rail)]' : ''}`}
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

        {/* Tiny star indicator on pinned favorites */}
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

        {/* Top-right dirty badge */}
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

        {/* Bottom-right op/drift status */}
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
      return (
        <div key={proj.id} className="relative w-full flex items-center justify-center">
          {tile}
        </div>
      );
    }
    return (
      <RailSlot key={proj.id} active={active}>
        {tile}
      </RailSlot>
    );
  };

  const renderFolder = (folder: RailFolderGroup) => {
    const { group, projects: members, totalDirty, hasDrift, hasActiveChild, hasBusyChild } = folder;
    const dropKey = `folder:${group.id}`;
    const isDropOver = dropTargetKey === dropKey && dragItem !== null;
    const folderColor = group.color || '#7c3aed';

    if (group.collapsed) {
      return (
        <RailSlot key={group.id} active={hasActiveChild}>
          <button
            type="button"
            draggable
            onDragStart={(e) => {
              setDragItem({ kind: 'group', id: group.id });
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => {
              setDragItem(null);
              setDropTargetKey(null);
            }}
            onDragOver={(e) => {
              if (dragItem) {
                e.preventDefault();
                setDropTargetKey(dropKey);
              }
            }}
            onDragLeave={() => {
              if (dropTargetKey === dropKey) setDropTargetKey(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOnFolder(folder);
            }}
            onClick={() => onToggleGroupCollapsed(group.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ kind: 'group', group, x: e.clientX, y: e.clientY });
            }}
            aria-label={`Dossier ${group.name} (${members.length} projets)`}
            aria-expanded="false"
            title={`${group.name} (${members.length} projet${members.length > 1 ? 's' : ''}) — cliquer pour déplier`}
            className={`relative w-10 h-10 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
              isDropOver ? 'ring-2 ring-[var(--accent)] scale-105' : 'hover:brightness-105'
            }`}
            style={{
              backgroundColor: hexWithAlpha(folderColor, 0.16),
              borderColor: hexWithAlpha(folderColor, 0.35),
            }}
          >
            {group.emoji ? (
              <span className="text-base leading-none pointer-events-none">{group.emoji}</span>
            ) : (
              /* Discord-style 2x2 mini mosaic of its member projects */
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
                        <img
                          src={spaceIcons[m.id]}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        computeProjectInitials(m.name, initialsMode).slice(0, 1)
                      )}
                    </span>
                  );
                })}
              </div>
            )}

            {/* Aggregated dirty badge */}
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

    /* Expanded Discord-style soft vertical capsule, mathematically centered */
    return (
      <div key={group.id} className="relative w-full flex flex-col items-center shrink-0">
        {hasActiveChild && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full"
            style={{ backgroundColor: folderColor }}
          />
        )}
        <div
          onDragOver={(e) => {
            if (dragItem) {
              e.preventDefault();
              setDropTargetKey(dropKey);
            }
          }}
          onDragLeave={() => {
            if (dropTargetKey === dropKey) setDropTargetKey(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            handleDropOnFolder(folder);
          }}
          className={`w-[52px] rounded-2xl border py-1.5 flex flex-col items-center gap-1.5 transition-all ${
            isDropOver ? 'ring-2 ring-[var(--accent)]' : ''
          }`}
          style={{
            backgroundColor: hexWithAlpha(folderColor, 0.1),
            borderColor: hexWithAlpha(folderColor, 0.25),
          }}
        >
          <button
            type="button"
            draggable
            onDragStart={(e) => {
              setDragItem({ kind: 'group', id: group.id });
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => {
              setDragItem(null);
              setDropTargetKey(null);
            }}
            onClick={() => onToggleGroupCollapsed(group.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ kind: 'group', group, x: e.clientX, y: e.clientY });
            }}
            aria-label={`Replier le dossier ${group.name}`}
            aria-expanded="true"
            title={`${group.name} (${members.length}) — cliquer pour replier`}
            className="w-9 h-7 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            style={{ color: folderColor }}
          >
            {group.emoji ? (
              <span className="text-sm leading-none">{group.emoji}</span>
            ) : (
              <FolderOpen className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {members.map((m) => renderProjectTile(m, true))}
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Nooki Navigation Rail"
      className="w-[72px] shrink-0 h-full flex flex-col items-center py-3 border-r select-none overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-rail)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Top Nooki Brand — Universal Command Palette (⌘K) */}
      <div className="w-full flex flex-col items-center pb-3 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Nooki — Recherche globale & Commandes (⌘K)"
          aria-label="Recherche universelle (⌘K)"
          className="w-10 h-10 rounded-xl overflow-hidden shadow-sm ring-1 ring-black/10 dark:ring-white/15 transition-opacity hover:opacity-90 cursor-pointer"
        >
          <img src="/nooki.png" alt="Nooki" className="w-full h-full block object-cover" />
        </button>
      </div>

      {/* Scrollable Zones 1 & 2 */}
      <div className="flex-1 w-full overflow-y-auto rail-scroll flex flex-col items-center gap-3 pb-3">
        {/* ZONE 1: Mind & Sanctuary */}
        {showMindZone && (
          <div className="w-full flex flex-col items-center gap-2">
            <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {modules.sanctuary && (
              <RailSlot active={activeTarget.kind === 'sanctuary'}>
                <button
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'sanctuary' })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onOpenSanctuaryWindow();
                  }}
                  title={
                    openDumpCount > 0
                      ? `Sas de décharge mentale (${openDumpCount} à trier · clic droit : fenêtre Zen)`
                      : 'Sas de décharge mentale (clic droit : fenêtre Zen)'
                  }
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
              </RailSlot>
            )}

            {modules.tasks && (
              <RailSlot active={activeTarget.kind === 'tasks'}>
                <button
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'tasks' })}
                  title={
                    openTasksCount > 0
                      ? `Toutes mes tâches (${openTasksCount} ouvertes)`
                      : 'Toutes mes tâches'
                  }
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
              </RailSlot>
            )}

            {modules.grimoires && (
              <>
                {grimoires.map((g) => {
                  const active = isSpaceActive(g.id);
                  return (
                    <RailSlot key={g.id} active={active}>
                      <button
                        type="button"
                        onClick={() => onSelectTarget({ kind: 'space', spaceId: g.id })}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ kind: 'space', space: g, x: e.clientX, y: e.clientY });
                        }}
                        title={`${g.name} (Grimoire)`}
                        aria-label={g.name}
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-base transition-colors cursor-pointer border ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                            : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                        }`}
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        }}
                      >
                        <span>{g.emoji || '📓'}</span>
                      </button>
                    </RailSlot>
                  );
                })}
                <RailSlot>
                  <button
                    type="button"
                    onClick={onAddGrimoire}
                    title="Nouveau / Ouvrir un Grimoire"
                    aria-label="Ajouter un Grimoire"
                    className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <BookPlus className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>
                </RailSlot>
              </>
            )}
          </div>
        )}

        {/* ZONE 2: Code Projects — Mes Projets (⌘P) + Quick Sort + Pinned + Discord Folders */}
        {showProjectsZone && (
          <div className="w-full flex flex-col items-center gap-2">
            <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {/* Top quick-access controls: Mes Projets modal (⊞) + compact sort/group trigger */}
            <RailSlot>
              <button
                type="button"
                onClick={onOpenProjectsModal}
                title={`Mes Projets (${projects.length}) — ouvrir la bibliothèque & groupes (⌘P)`}
                aria-label="Mes Projets (⌘P)"
                className="w-10 h-10 rounded-xl flex items-center justify-center border bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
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
                onClick={() => {
                  const rect = sortTriggerRef.current?.getBoundingClientRect();
                  if (rect) setSortPopoverTop(Math.min(rect.top, window.innerHeight - 280));
                  setSortPopoverOpen((v) => !v);
                }}
                title={`Tri : ${SORT_MODE_LABELS[projectSortMode]} · ${projectRailGrouped ? 'Groupé' : 'À plat'}`}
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

            {/* Pinned Favorites (never duplicated inside folders) */}
            {layout.pinned.length > 0 && (
              <>
                <div className="w-full flex flex-col items-center gap-2">
                  {layout.pinned.map((proj) => renderProjectTile(proj, false))}
                </div>
                {(layout.folders.length > 0 || layout.ungrouped.length > 0) && (
                  <div className="w-5 h-px my-0.5" style={{ backgroundColor: 'var(--border-subtle)' }} />
                )}
              </>
            )}

            {/* Collapsible Discord-style Project Folders */}
            {layout.folders.map((folder) => renderFolder(folder))}

            {/* Ungrouped (or flat unpinned) projects */}
            {layout.ungrouped.map((proj) => renderProjectTile(proj, false))}

            {/* Add Project Button */}
            <RailSlot>
              <button
                type="button"
                onClick={onAddProject}
                title="Ajouter, scanner, initialiser ou cloner un projet Git"
                aria-label="Ajouter un projet"
                className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <FolderPlus className="w-[17px] h-[17px]" aria-hidden="true" />
              </button>
            </RailSlot>
          </div>
        )}
      </div>

      {/* ZONE 3: Forge & System */}
      <div
        className="w-full flex flex-col items-center gap-1.5 pt-2.5 border-t shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {modules.forge && (
          <RailSlot active={activeTarget.kind === 'forge'}>
            <button
              type="button"
              onClick={() => onSelectTarget({ kind: 'forge' })}
              title="Forge (GitNook & GitHub)"
              aria-label="Forge GitNook et GitHub"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                activeTarget.kind === 'forge'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Globe className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          </RailSlot>
        )}

        <RailSlot>
          <button
            type="button"
            onClick={onCycleTheme}
            title={`Thème : ${theme}`}
            aria-label="Changer de thème"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <ThemeIcon className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </RailSlot>

        <RailSlot>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Paramètres & Modules"
            aria-label="Paramètres"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </RailSlot>
      </div>

      {/* Quick Sort & Grouping Popover anchored right beside the rail */}
      {sortPopoverOpen && (
        <div
          ref={sortPopoverRef}
          role="menu"
          aria-label="Options de tri et regroupement"
          className="fixed z-50 w-60 rounded-2xl border p-2 shadow-xl text-xs flex flex-col gap-1.5"
          style={{
            top: sortPopoverTop,
            left: 78,
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          {/* Grouped vs Flat Segmented Switch */}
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
              onOpenProjectsModal();
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)]" />
              Gérer dans Mes Projets
            </span>
            <kbd className="font-mono text-[10px] text-[var(--text-muted)]">⌘P</kbd>
          </button>
        </div>
      )}

      {/* Right-click context menu on space tiles or folder tiles */}
      {menu && menu.kind === 'space' && (
        <div
          role="menu"
          className="fixed z-50 min-w-[216px] rounded-xl border p-1.5 shadow-xl text-xs"
          style={{
            top: Math.min(menu.y, window.innerHeight - 280),
            left: Math.min(menu.x + 8, window.innerWidth - 236),
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] truncate">
            {menu.space.name}
          </div>

          {menu.space.kind === 'project' && (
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
          )}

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

          {/* Quick group assignment for Projects */}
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
            top: Math.min(menu.y, window.innerHeight - 160),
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
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenProjectsModal();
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
