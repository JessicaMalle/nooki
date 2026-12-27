import { describe, expect, it } from 'vitest';
import {
  buildRailProjectLayout,
  computeReorderedIds,
  sortProjects,
} from '@/lib/projectOrganization';
import type { ProjectGroup, RepoSummary, SpaceEntry } from '@/types';

function makeProject(overrides: Partial<SpaceEntry> & { id: string; name: string }): SpaceEntry {
  return {
    kind: 'project',
    path: `/Users/j/Projects/${overrides.name}`,
    color: '#7c3aed',
    emoji: null,
    icon_file: null,
    lucide_icon: null,
    push_target: '__all__',
    pinned: false,
    group_id: null,
    sort_order: 0,
    pinned_paths: [],
    auto_sync_enabled: false,
    auto_sync_interval_secs: 300,
    linked_grimoire_id: null,
    last_opened_at: null,
    ...overrides,
  };
}

function makeSummary(
  id: string,
  opts: Partial<Pick<RepoSummary, 'code_dirty_count' | 'doc_dirty_count' | 'ahead' | 'code_commits_since_doc'>>
): RepoSummary {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    icon: '📚',
    description: '',
    initialized: true,
    doc_count: 2,
    is_git_repo: true,
    branch: 'main',
    doc_dirty_count: opts.doc_dirty_count ?? 0,
    code_dirty_count: opts.code_dirty_count ?? 0,
    code_commits_since_doc: opts.code_commits_since_doc ?? 0,
    recent_code_files: [],
    ahead: opts.ahead ?? 0,
    behind: 0,
    has_remote: true,
    remotes: ['origin'],
    last_commit_message: null,
    last_commit_timestamp: null,
    last_opened_at: null,
  };
}

describe('projectOrganization', () => {
  const groups: ProjectGroup[] = [
    { id: 'g-godot', name: 'Godot', color: '#10b981', emoji: '🎮', collapsed: false, sort_order: 0 },
    { id: 'g-apps', name: 'Apps', color: '#7c3aed', emoji: null, collapsed: true, sort_order: 1 },
  ];

  const projects: SpaceEntry[] = [
    makeProject({ id: 'p-zeta', name: 'zeta', group_id: 'g-godot', sort_order: 0, last_opened_at: 100 }),
    makeProject({ id: 'p-alpha', name: 'alpha', group_id: 'g-apps', sort_order: 1, last_opened_at: 300 }),
    makeProject({ id: 'p-pinned', name: 'fav-game', group_id: 'g-godot', pinned: true, sort_order: 2, last_opened_at: 50 }),
    makeProject({ id: 'p-solo', name: 'standalone', group_id: null, sort_order: 3, last_opened_at: 200 }),
  ];

  it('sorts by alpha, recent, activity, and manual accurately', () => {
    const summaries = new Map<string, RepoSummary>([
      ['p-zeta', makeSummary('p-zeta', { code_dirty_count: 5 })],
      ['p-alpha', makeSummary('p-alpha', { ahead: 3 })],
      ['p-solo', makeSummary('p-solo', { code_commits_since_doc: 2 })],
    ]);

    expect(sortProjects(projects, 'alpha', summaries).map((p) => p.id)).toEqual([
      'p-alpha',
      'p-pinned',
      'p-solo',
      'p-zeta',
    ]);
    expect(sortProjects(projects, 'recent', summaries).map((p) => p.id)).toEqual([
      'p-alpha',
      'p-solo',
      'p-zeta',
      'p-pinned',
    ]);
    expect(sortProjects(projects, 'activity', summaries).map((p) => p.id)).toEqual([
      'p-zeta',
      'p-alpha',
      'p-solo',
      'p-pinned',
    ]);
    expect(sortProjects(projects, 'manual', summaries).map((p) => p.id)).toEqual([
      'p-zeta',
      'p-alpha',
      'p-pinned',
      'p-solo',
    ]);
  });

  it('promotes pinned projects to top without duplicating them inside folders', () => {
    const summaries = new Map<string, RepoSummary>([
      ['p-alpha', makeSummary('p-alpha', { code_dirty_count: 4 })],
    ]);

    const layout = buildRailProjectLayout(
      projects,
      groups,
      'activity',
      true,
      summaries,
      'p-alpha'
    );

    expect(layout.pinned.map((p) => p.id)).toEqual(['p-pinned']);
    // Apps folder has dirty project -> bubbles above Godot in activity mode
    expect(layout.folders.map((f) => f.group.id)).toEqual(['g-apps', 'g-godot']);
    expect(layout.folders[0].totalDirty).toBe(4);
    expect(layout.folders[0].hasActiveChild).toBe(true);
    // Pinned repo 'p-pinned' is NOT duplicated in Godot folder
    expect(layout.folders[1].projects.map((p) => p.id)).toEqual(['p-zeta']);
    expect(layout.ungrouped.map((p) => p.id)).toEqual(['p-solo']);
  });

  it('flattens all unpinned projects when grouped=false while keeping pinned on top', () => {
    const layout = buildRailProjectLayout(
      projects,
      groups,
      'alpha',
      false,
      new Map(),
      null
    );

    expect(layout.pinned.map((p) => p.id)).toEqual(['p-pinned']);
    expect(layout.folders).toEqual([]);
    expect(layout.ungrouped.map((p) => p.id)).toEqual(['p-alpha', 'p-solo', 'p-zeta']);
  });

  it('includes empty groups in grouped rail layout so newly created folders are immediately droppable', () => {
    const groupsWithEmpty: ProjectGroup[] = [
      ...groups,
      { id: 'g-empty', name: 'Clients', color: '#f59e0b', emoji: '💼', collapsed: false, sort_order: 2 },
    ];
    const layout = buildRailProjectLayout(
      projects,
      groupsWithEmpty,
      'manual',
      true,
      new Map(),
      null
    );

    const emptyFolder = layout.folders.find((f) => f.group.id === 'g-empty');
    expect(emptyFolder).toBeDefined();
    expect(emptyFolder?.projects).toEqual([]);
  });

  it('reorders IDs accurately for before and after drop insertions', () => {
    expect(computeReorderedIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b']);
    expect(computeReorderedIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c']);
    expect(computeReorderedIds(['a', 'b', 'c'], 'b', 'b', 'before')).toEqual(['a', 'b', 'c']);
  });
});
