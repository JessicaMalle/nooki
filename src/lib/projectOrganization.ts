import type {
  ProjectGroup,
  ProjectOpState,
  ProjectSortMode,
  RepoSummary,
  SpaceEntry,
} from '@/types';

export interface ProjectMetrics {
  dirtyCount: number;
  aheadCount: number;
  behindCount: number;
  hasDrift: boolean;
  activityScore: number;
}

export interface RailFolderGroup {
  group: ProjectGroup;
  projects: SpaceEntry[];
  totalDirty: number;
  totalAhead: number;
  hasDrift: boolean;
  hasActiveChild: boolean;
  hasBusyChild: boolean;
  maxActivityScore: number;
  maxLastOpenedAt: number;
}

export interface RailProjectLayout {
  pinned: SpaceEntry[];
  folders: RailFolderGroup[];
  ungrouped: SpaceEntry[];
  flatUnpinned: SpaceEntry[];
}

export function getProjectMetrics(summary: RepoSummary | undefined): ProjectMetrics {
  if (!summary) {
    return {
      dirtyCount: 0,
      aheadCount: 0,
      behindCount: 0,
      hasDrift: false,
      activityScore: 0,
    };
  }
  const dirtyCount = (summary.code_dirty_count ?? 0) + (summary.doc_dirty_count ?? 0);
  const aheadCount = summary.ahead ?? 0;
  const behindCount = summary.behind ?? 0;
  const hasDrift = (summary.code_commits_since_doc ?? 0) > 0;
  const activityScore =
    (dirtyCount > 0 ? 1000 + dirtyCount * 10 : 0) +
    aheadCount * 5 +
    (hasDrift ? 3 : 0) +
    (behindCount > 0 ? 1 : 0);

  return {
    dirtyCount,
    aheadCount,
    behindCount,
    hasDrift,
    activityScore,
  };
}

export function sortProjects(
  projects: SpaceEntry[],
  sortMode: ProjectSortMode,
  repoSummaries: Map<string, RepoSummary>
): SpaceEntry[] {
  const list = [...projects];
  list.sort((a, b) => {
    if (sortMode === 'alpha') {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'recent') {
      const diff = (b.last_opened_at ?? 0) - (a.last_opened_at ?? 0);
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'activity') {
      const ma = getProjectMetrics(repoSummaries.get(a.id));
      const mb = getProjectMetrics(repoSummaries.get(b.id));
      if (mb.activityScore !== ma.activityScore) return mb.activityScore - ma.activityScore;
      const rec = (b.last_opened_at ?? 0) - (a.last_opened_at ?? 0);
      if (rec !== 0) return rec;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    // manual
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return list;
}

/**
 * Builds the exact left-rail Project layout:
 * - Pinned favorites always appear at top (without duplicating inside folders).
 * - When `grouped` is true, unpinned projects in a valid group render inside Discord-style folders,
 *   with both intra-folder items and folder order respecting `sortMode`.
 * - When `grouped` is false, all unpinned projects render flat in `flatUnpinned`.
 */
export function buildRailProjectLayout(
  allProjects: SpaceEntry[],
  groups: ProjectGroup[],
  sortMode: ProjectSortMode,
  grouped: boolean,
  repoSummaries: Map<string, RepoSummary>,
  activeSpaceId: string | null,
  opsBySpace: Record<string, ProjectOpState> = {}
): RailProjectLayout {
  const pinnedRaw = allProjects.filter((p) => p.pinned);
  const unpinnedRaw = allProjects.filter((p) => !p.pinned);

  const pinned = sortProjects(pinnedRaw, sortMode, repoSummaries);
  const flatUnpinned = sortProjects(unpinnedRaw, sortMode, repoSummaries);

  if (!grouped) {
    return {
      pinned,
      folders: [],
      ungrouped: flatUnpinned,
      flatUnpinned,
    };
  }

  const groupMap = new Map<string, ProjectGroup>();
  for (const g of groups) groupMap.set(g.id, g);

  const membersByGroup = new Map<string, SpaceEntry[]>();
  const ungroupedRaw: SpaceEntry[] = [];

  for (const proj of unpinnedRaw) {
    if (proj.group_id && groupMap.has(proj.group_id)) {
      const arr = membersByGroup.get(proj.group_id) ?? [];
      arr.push(proj);
      membersByGroup.set(proj.group_id, arr);
    } else {
      ungroupedRaw.push(proj);
    }
  }

  const folders: RailFolderGroup[] = [];
  for (const group of groups) {
    const rawMembers = membersByGroup.get(group.id) ?? [];
    const sortedMembers = sortProjects(rawMembers, sortMode, repoSummaries);

    let totalDirty = 0;
    let totalAhead = 0;
    let hasDrift = false;
    let hasActiveChild = false;
    let hasBusyChild = false;
    let maxActivityScore = 0;
    let maxLastOpenedAt = 0;

    for (const m of sortedMembers) {
      const metrics = getProjectMetrics(repoSummaries.get(m.id));
      totalDirty += metrics.dirtyCount;
      totalAhead += metrics.aheadCount;
      if (metrics.hasDrift) hasDrift = true;
      if (m.id === activeSpaceId) hasActiveChild = true;
      const op = opsBySpace[m.id];
      if (op && (op.committing || op.pushing || op.pulling || op.fetching)) {
        hasBusyChild = true;
      }
      if (metrics.activityScore > maxActivityScore) maxActivityScore = metrics.activityScore;
      if ((m.last_opened_at ?? 0) > maxLastOpenedAt) maxLastOpenedAt = m.last_opened_at ?? 0;
    }

    folders.push({
      group,
      projects: sortedMembers,
      totalDirty,
      totalAhead,
      hasDrift,
      hasActiveChild,
      hasBusyChild,
      maxActivityScore,
      maxLastOpenedAt,
    });
  }

  folders.sort((a, b) => {
    if (sortMode === 'alpha') {
      return a.group.name.localeCompare(b.group.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'recent') {
      if (b.maxLastOpenedAt !== a.maxLastOpenedAt) return b.maxLastOpenedAt - a.maxLastOpenedAt;
      return a.group.name.localeCompare(b.group.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'activity') {
      if (b.maxActivityScore !== a.maxActivityScore) {
        return b.maxActivityScore - a.maxActivityScore;
      }
      if (b.totalDirty !== a.totalDirty) return b.totalDirty - a.totalDirty;
      return a.group.name.localeCompare(b.group.name, undefined, { sensitivity: 'base' });
    }
    if (a.group.sort_order !== b.group.sort_order) {
      return a.group.sort_order - b.group.sort_order;
    }
    return a.group.name.localeCompare(b.group.name, undefined, { sensitivity: 'base' });
  });

  return {
    pinned,
    folders,
    ungrouped: sortProjects(ungroupedRaw, sortMode, repoSummaries),
    flatUnpinned,
  };
}

export function formatShortDiskPath(fullPath: string): string {
  const homeNormalized = fullPath.replace(/^\/Users\/[^/]+/, '~');
  const parts = homeNormalized.split('/').filter(Boolean);
  if (parts.length <= 3) return homeNormalized;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

export const SORT_MODE_LABELS: Record<ProjectSortMode, string> = {
  manual: 'Manuel (glisser-déposer)',
  recent: 'Récemment ouvert',
  activity: 'Activité Git en premier',
  alpha: 'Alphabétique (A → Z)',
};

/**
 * Inserts `draggedId` immediately before or after `targetId` inside `currentIds`.
 */
export function computeReorderedIds(
  currentIds: string[],
  draggedId: string,
  targetId: string,
  position: 'before' | 'after'
): string[] {
  if (draggedId === targetId) return currentIds;
  const filtered = currentIds.filter((id) => id !== draggedId);
  const idx = filtered.indexOf(targetId);
  if (idx === -1) {
    filtered.push(draggedId);
    return filtered;
  }
  const insertAt = position === 'after' ? idx + 1 : idx;
  filtered.splice(insertAt, 0, draggedId);
  return filtered;
}
