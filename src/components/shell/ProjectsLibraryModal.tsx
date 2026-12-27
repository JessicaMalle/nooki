import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpFromLine,
  Check,
  ExternalLink,
  FolderPlus,
  GitBranch,
  Layers,
  List,
  Palette,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById, PROJECT_COLORS } from '@/lib/projectIcons';
import {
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

type FilterScope =
  | { kind: 'all' }
  | { kind: 'pinned' }
  | { kind: 'active' }
  | { kind: 'drift' }
  | { kind: 'ungrouped' }
  | { kind: 'group'; groupId: string };

interface ProjectsLibraryModalProps {
  open: boolean;
  projects: SpaceEntry[];
  groups: ProjectGroup[];
  sortMode: ProjectSortMode;
  railGrouped: boolean;
  activeSpaceId: string | null;
  repoSummaries: Map<string, RepoSummary>;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  onClose: () => void;
  onOpenProject: (spaceId: string) => void;
  onDetachProject: (spaceId: string) => void;
  onRenameProject: (spaceId: string) => void;
  onCustomizeProject: (spaceId: string) => void;
  onAddProject: () => void;
  onChangeRailPrefs: (sortMode: ProjectSortMode, grouped: boolean) => Promise<void>;
  onTogglePin: (spaceId: string) => Promise<void>;
  onAssignGroup: (spaceId: string, groupId: string | null) => Promise<void>;
  onCreateGroup: (name: string, color: string | null, emoji: string | null) => Promise<void>;
  onUpdateGroup: (
    groupId: string,
    name: string,
    color: string | null,
    emoji: string | null
  ) => Promise<void>;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onAutoGroupByFolder: () => Promise<void>;
}

export function ProjectsLibraryModal({
  open,
  projects,
  groups,
  sortMode,
  railGrouped,
  activeSpaceId,
  repoSummaries,
  spaceIcons,
  initialsMode,
  onClose,
  onOpenProject,
  onDetachProject,
  onRenameProject,
  onCustomizeProject,
  onAddProject,
  onChangeRailPrefs,
  onTogglePin,
  onAssignGroup,
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onAutoGroupByFolder,
}: ProjectsLibraryModalProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterScope>({ kind: 'all' });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  // Inline create / edit group form
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupEmoji, setGroupEmoji] = useState('');
  const [groupColor, setGroupColor] = useState<string>(PROJECT_COLORS[0].hex);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setGroupFormOpen(false);
      setEditingGroupId(null);
      window.setTimeout(() => searchRef.current?.focus(), 30);
    }
  }, [open]);

  const groupMap = useMemo(() => {
    const map = new Map<string, ProjectGroup>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  // Filter counts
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
      if (p.group_id && groupMap.has(p.group_id)) {
        byGroup.set(p.group_id, (byGroup.get(p.group_id) ?? 0) + 1);
      } else {
        ungrouped += 1;
      }
    }
    return { pinned, active, drift, ungrouped, byGroup };
  }, [projects, repoSummaries, groupMap]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = projects.filter((p) => {
      const summary = repoSummaries.get(p.id);
      const metrics = getProjectMetrics(summary);
      const grp = p.group_id ? groupMap.get(p.group_id) : undefined;

      if (filter.kind === 'pinned' && !p.pinned) return false;
      if (filter.kind === 'active' && metrics.dirtyCount === 0 && metrics.aheadCount === 0) {
        return false;
      }
      if (filter.kind === 'drift' && !metrics.hasDrift) return false;
      if (filter.kind === 'ungrouped' && p.group_id && groupMap.has(p.group_id)) return false;
      if (filter.kind === 'group' && p.group_id !== filter.groupId) return false;

      if (q) {
        const hay = `${p.name} ${p.path} ${summary?.branch ?? ''} ${grp?.name ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Keep pinned projects on top inside the modal, then apply active sortMode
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
  }, [projects, query, filter, sortMode, repoSummaries, groupMap]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, filter, sortMode]);

  const showGroupedSections =
    filter.kind === 'all' && !query.trim() && railGrouped && groups.length > 0;

  const groupedSections = useMemo(() => {
    if (!showGroupedSections) return null;
    const sections: Array<{
      id: string;
      title: string;
      emoji?: string | null;
      color?: string | null;
      items: SpaceEntry[];
    }> = [];

    const pinned = filteredProjects.filter((p) => p.pinned);
    if (pinned.length > 0) {
      sections.push({ id: '__pinned__', title: 'Favoris', emoji: '⭐', items: pinned });
    }

    const unpinned = filteredProjects.filter((p) => !p.pinned);
    const sortedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order);
    for (const g of sortedGroups) {
      const items = unpinned.filter((p) => p.group_id === g.id);
      if (items.length > 0) {
        sections.push({
          id: g.id,
          title: g.name,
          emoji: g.emoji,
          color: g.color,
          items,
        });
      }
    }

    const ungrouped = unpinned.filter((p) => !p.group_id || !groupMap.has(p.group_id));
    if (ungrouped.length > 0) {
      sections.push({ id: '__ungrouped__', title: 'Hors groupe', items: ungrouped });
    }
    return sections;
  }, [showGroupedSections, filteredProjects, groups, groupMap]);

  const orderedVisibleFlat = useMemo(() => {
    if (!groupedSections) return filteredProjects;
    return groupedSections.flatMap((s) => s.items);
  }, [groupedSections, filteredProjects]);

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

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (groupFormOpen) return;
    if (orderedVisibleFlat.length === 0) return;

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (i + 1) % orderedVisibleFlat.length);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => (i - 1 + orderedVisibleFlat.length) % orderedVisibleFlat.length);
    } else if (e.key === 'Enter') {
      const target = orderedVisibleFlat[selectedIndex];
      if (target) {
        e.preventDefault();
        onOpenProject(target.id);
        onClose();
      }
    }
  };

  const renderCard = (proj: SpaceEntry) => {
    const flatIdx = orderedVisibleFlat.findIndex((p) => p.id === proj.id);
    const isKeyboardFocused = flatIdx === selectedIndex;
    const isActive = proj.id === activeSpaceId;
    const summary = repoSummaries.get(proj.id);
    const metrics = getProjectMetrics(summary);
    const iconUrl = spaceIcons[proj.id];
    const LucideIcon = iconUrl ? null : getLucideIconById(proj.lucide_icon);
    const bg = proj.color || '#7c3aed';
    const fg = getContrastForeground(bg);
    const initials = computeProjectInitials(proj.name, initialsMode);
    const group = proj.group_id ? groupMap.get(proj.group_id) : undefined;

    return (
      <div
        key={proj.id}
        onMouseEnter={() => {
          if (flatIdx >= 0) setSelectedIndex(flatIdx);
        }}
        className={`group rounded-2xl border p-3.5 flex flex-col gap-3 transition-all ${
          isKeyboardFocused || isActive
            ? 'ring-2 ring-[var(--accent)]'
            : 'hover:border-[var(--border-strong)]'
        }`}
        style={{
          backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
          borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
        }}
      >
        {/* Clickable top identity area -> opens project */}
        <button
          type="button"
          onClick={() => {
            onOpenProject(proj.id);
            onClose();
          }}
          className="flex items-start gap-3 text-left min-w-0 cursor-pointer"
        >
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center font-semibold text-xs shrink-0 shadow-xs"
            style={{
              backgroundColor: iconUrl ? 'var(--bg-elevated)' : bg,
              color: fg,
            }}
          >
            {iconUrl ? (
              <img
                src={iconUrl}
                alt={proj.name}
                className="w-full h-full block object-cover rounded-xl"
              />
            ) : LucideIcon ? (
              <LucideIcon className="w-[18px] h-[18px]" aria-hidden="true" />
            ) : (
              <span>{initials}</span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-[13.5px] truncate">{proj.name}</span>
              {isActive && (
                <span
                  className="px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold uppercase tracking-wide shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  ouvert
                </span>
              )}
            </div>
            <div
              title={proj.path}
              className="text-[11px] font-mono text-[var(--text-muted)] truncate mt-0.5"
            >
              {formatShortDiskPath(proj.path)}
            </div>

            {/* Live Git + Doc Status Badges */}
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {summary?.branch && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <GitBranch className="w-2.5 h-2.5 text-[var(--accent)]" aria-hidden="true" />
                  {summary.branch}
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

        {/* Bottom quick-organization row */}
        <div
          className="pt-2 border-t flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <select
            aria-label={`Groupe pour ${proj.name}`}
            value={group?.id ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              void onAssignGroup(proj.id, val || null);
            }}
            className="flex-1 min-w-0 h-7 px-2 rounded-lg border text-[11px] bg-[var(--bg-canvas)] text-[var(--text-secondary)] outline-none cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <option value="">Hors groupe</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.emoji ? `${g.emoji} ` : ''}
                {g.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => void onTogglePin(proj.id)}
              title={proj.pinned ? 'Retirer des favoris' : 'Épingler en favori'}
              aria-label={proj.pinned ? `Retirer ${proj.name} des favoris` : `Épingler ${proj.name}`}
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                proj.pinned
                  ? 'text-amber-500 bg-amber-500/10'
                  : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${proj.pinned ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onRenameProject(proj.id);
              }}
              title="Renommer le projet / dossier disque"
              aria-label={`Renommer ${proj.name}`}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onCustomizeProject(proj.id);
              }}
              title="Apparence & icône"
              aria-label={`Apparence de ${proj.name}`}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                onDetachProject(proj.id);
                onClose();
              }}
              title="Ouvrir dans une fenêtre séparée"
              aria-label={`Détacher ${proj.name}`}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Mes Projets (${projects.length})`}
      maxWidthClass="w-[920px]"
    >
      <div
        className="flex flex-col max-h-[80vh] overflow-hidden"
        onKeyDown={handleKeyDown}
      >
        {/* Top Search + Sort + Actions Bar */}
        <div
          className="px-5 py-3.5 border-b flex flex-col gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Trouver un projet (nom, branche, groupe, dossier)… — ↵ pour ouvrir"
                className="w-full h-9 pl-9 pr-3 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {/* Sort Mode Select */}
            <select
              aria-label="Mode de tri des projets"
              value={sortMode}
              onChange={(e) => void onChangeRailPrefs(e.target.value as ProjectSortMode, railGrouped)}
              className="h-9 px-2.5 rounded-xl border text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] outline-none cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {(['manual', 'recent', 'activity', 'alpha'] as const).map((m) => (
                <option key={m} value={m}>
                  Tri : {SORT_MODE_LABELS[m]}
                </option>
              ))}
            </select>

            {/* Grouped vs Flat Toggle */}
            <div
              className="inline-flex p-0.5 rounded-xl border text-xs h-9 items-center"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                aria-pressed={railGrouped}
                onClick={() => void onChangeRailPrefs(sortMode, true)}
                className={`h-full px-2.5 rounded-lg inline-flex items-center gap-1 font-medium cursor-pointer ${
                  railGrouped
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Groupé
              </button>
              <button
                type="button"
                aria-pressed={!railGrouped}
                onClick={() => void onChangeRailPrefs(sortMode, false)}
                className={`h-full px-2.5 rounded-lg inline-flex items-center gap-1 font-medium cursor-pointer ${
                  !railGrouped
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                À plat
              </button>
            </div>

            <button
              type="button"
              onClick={() => void onAutoGroupByFolder()}
              title="Créer automatiquement un groupe par dossier parent (ex. godot, apps) pour les projets non classés"
              className="h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              Auto-grouper
            </button>

            <button
              type="button"
              onClick={openCreateGroup}
              className="h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Plus className="w-3.5 h-3.5 text-[var(--accent)]" />
              Groupe
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onAddProject();
              }}
              className="h-9 px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Projet
            </button>
          </div>

          {/* Filter Pills Row (Status + Custom Groups) */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                [{ kind: 'all' } as FilterScope, `Tous (${projects.length})`],
                [{ kind: 'pinned' } as FilterScope, `⭐ Favoris (${counts.pinned})`],
                [{ kind: 'active' } as FilterScope, `● Modifiés / Push (${counts.active})`],
                [{ kind: 'drift' } as FilterScope, `⚠️ Drift (${counts.drift})`],
              ] as const
            ).map(([scope, label]) => {
              const active = filter.kind === scope.kind;
              return (
                <button
                  key={scope.kind}
                  type="button"
                  onClick={() => setFilter(scope)}
                  className={`px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent)] text-white border-transparent'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                  style={{ borderColor: active ? 'transparent' : 'var(--border-subtle)' }}
                >
                  {label}
                </button>
              );
            })}

            {groups.length > 0 && (
              <span className="h-4 w-px mx-1" style={{ backgroundColor: 'var(--border-strong)' }} />
            )}

            {groups.map((g) => {
              const active = filter.kind === 'group' && filter.groupId === g.id;
              const cnt = counts.byGroup.get(g.id) ?? 0;
              return (
                <div
                  key={g.id}
                  className={`group/pill inline-flex items-center rounded-full border transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                  style={{ borderColor: active ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setFilter(active ? { kind: 'all' } : { kind: 'group', groupId: g.id })
                    }
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 font-medium cursor-pointer"
                  >
                    {g.emoji ? (
                      <span>{g.emoji}</span>
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: g.color || '#7c3aed' }}
                      />
                    )}
                    <span>{g.name}</span>
                    <span className="text-[10px] opacity-70">{cnt}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditGroup(g)}
                    title={`Modifier le groupe ${g.name}`}
                    aria-label={`Modifier le groupe ${g.name}`}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (filter.kind === 'group' && filter.groupId === g.id) {
                        setFilter({ kind: 'all' });
                      }
                      void onDeleteGroup(g.id);
                    }}
                    title={`Dissoudre le groupe ${g.name} (les repos sont conservés)`}
                    aria-label={`Supprimer le groupe ${g.name}`}
                    className="pr-2 py-1 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              );
            })}

            {groups.length > 0 && counts.ungrouped > 0 && (
              <button
                type="button"
                onClick={() =>
                  setFilter(filter.kind === 'ungrouped' ? { kind: 'all' } : { kind: 'ungrouped' })
                }
                className={`px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                  filter.kind === 'ungrouped'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
                style={{
                  borderColor:
                    filter.kind === 'ungrouped' ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                Hors groupe ({counts.ungrouped})
              </button>
            )}
          </div>

          {/* Inline Create / Edit Group Form */}
          {groupFormOpen && (
            <form
              onSubmit={(e) => void submitGroupForm(e)}
              className="rounded-xl border p-3 flex flex-wrap items-center gap-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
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
          )}
        </div>

        {/* Scrollable Project Cards Grid */}
        <div className="flex-1 overflow-y-auto scroller p-5 bg-[var(--bg-canvas)]">
          {orderedVisibleFlat.length === 0 ? (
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
          ) : groupedSections ? (
            <div className="flex flex-col gap-6">
              {groupedSections.map((sec) => (
                <section key={sec.id} className="flex flex-col gap-2.5">
                  <div className="flex items-center gap-2 px-0.5">
                    {sec.emoji ? (
                      <span className="text-sm leading-none">{sec.emoji}</span>
                    ) : sec.color ? (
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: sec.color }}
                      />
                    ) : null}
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {sec.title}
                    </h2>
                    <span className="text-[11px] font-mono text-[var(--text-muted)] opacity-75">
                      ({sec.items.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {sec.items.map((proj) => renderCard(proj))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {orderedVisibleFlat.map((proj) => renderCard(proj))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
