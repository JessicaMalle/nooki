// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_UPPER_PROJECT_PANES,
  buildPresetProjectLayout,
  clampBottomTerminalRatio,
  countProjectLeaves,
  createInitialProjectLayout,
  listProjectLeaves,
  loadPersistedProjectLayout,
  removeProjectPane,
  replaceProjectPaneView,
  sanitizeProjectLayout,
  savePersistedProjectLayout,
  splitProjectPane,
  updateProjectSplitRatio,
} from '@/components/project/projectSplitLayout';
import type { ProjectTabMode } from '@/types';

const ALL_VIEWS = new Set<ProjectTabMode>([
  'git',
  'docs',
  'tickets',
  'tasks',
  'terminal',
  'linked_notes',
]);

describe('projectSplitLayout multi-view engine', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('builds the doc_git_terminal cockpit preset with Docs | Git and bottom Étage Terminal', () => {
    const state = buildPresetProjectLayout('doc_git_terminal', ALL_VIEWS, 'git');
    expect(state.bottomTerminalOpen).toBe(true);
    const leaves = listProjectLeaves(state.root);
    expect(leaves.map((l) => l.view)).toEqual(['docs', 'git']);
    expect(state.focusedPaneId).toBe(leaves[0].paneId);
  });

  it('splits, replaces, resizes, and removes panes up to MAX_UPPER_PROJECT_PANES', () => {
    const initial = createInitialProjectLayout('docs');
    const firstId = initial.focusedPaneId;

    const s1 = splitProjectPane(initial.root, firstId, 'horizontal', 'git');
    expect(s1.newPaneId).toBeTruthy();
    expect(countProjectLeaves(s1.root)).toBe(2);

    const s2 = splitProjectPane(s1.root, s1.newPaneId!, 'vertical', 'tickets');
    expect(s2.newPaneId).toBeTruthy();
    expect(countProjectLeaves(s2.root)).toBe(MAX_UPPER_PROJECT_PANES);

    // 4th upper split is refused cleanly
    const s3 = splitProjectPane(s2.root, s2.newPaneId!, 'horizontal', 'tasks');
    expect(s3.newPaneId).toBeNull();
    expect(countProjectLeaves(s3.root)).toBe(MAX_UPPER_PROJECT_PANES);

    // Replace middle pane and clamp split ratio
    const replaced = replaceProjectPaneView(s2.root, s1.newPaneId!, 'tasks');
    expect(listProjectLeaves(replaced).map((l) => l.view)).toEqual([
      'docs',
      'tasks',
      'tickets',
    ]);

    if (replaced.type === 'split') {
      const resized = updateProjectSplitRatio(replaced, replaced.id, 0.95);
      expect(resized.type === 'split' && resized.ratio).toBe(0.8);
    }

    const afterClose = removeProjectPane(replaced, firstId);
    expect(afterClose).not.toBeNull();
    expect(listProjectLeaves(afterClose!).map((l) => l.view)).toEqual(['tasks', 'tickets']);
  });

  it('sanitizes disabled modules and hides duplicate bottom terminal when upper view is single terminal', () => {
    const cockpit = buildPresetProjectLayout('doc_git_terminal', ALL_VIEWS, 'docs');
    const docsAndTerminalOnly = new Set<ProjectTabMode>(['docs', 'terminal']);
    const cleaned = sanitizeProjectLayout(cockpit, docsAndTerminalOnly, 'docs');

    expect(listProjectLeaves(cleaned.root).map((l) => l.view)).toEqual(['docs']);
    expect(cleaned.bottomTerminalOpen).toBe(true);

    const fullTerminal = {
      ...createInitialProjectLayout('terminal'),
      bottomTerminalOpen: true,
      bottomTerminalRatio: clampBottomTerminalRatio(0.9),
    };
    const sanitizedTerm = sanitizeProjectLayout(fullTerminal, docsAndTerminalOnly, 'docs');
    expect(sanitizedTerm.bottomTerminalOpen).toBe(false);
    expect(sanitizedTerm.bottomTerminalRatio).toBe(0.68);
  });

  it('persists and reloads layout per project spaceId', () => {
    const state = buildPresetProjectLayout('tickets_terminal', ALL_VIEWS, 'git');
    savePersistedProjectLayout('space-42', state);

    const loaded = loadPersistedProjectLayout('space-42');
    expect(loaded).not.toBeNull();
    expect(loaded?.bottomTerminalOpen).toBe(true);
    expect(listProjectLeaves(loaded!.root).map((l) => l.view)).toEqual(['tickets']);
  });
});
