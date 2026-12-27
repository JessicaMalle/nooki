import { describe, expect, it } from 'vitest';
import {
  buildMovedNoteRelPath,
  canDropGrimoireNode,
  computeDropPosition,
  computeEdgeScrollVelocity,
  resolveDropTarget,
  suggestGroupNameForProjects,
} from '@/lib/dragDrop';
import type { SpaceEntry } from '@/types';

function makeProject(name: string, path: string): SpaceEntry {
  return {
    id: name,
    kind: 'project',
    name,
    path,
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
  };
}

describe('dragDrop pure geometry & guards', () => {
  const rect = { left: 0, top: 100, right: 200, bottom: 200, width: 200, height: 100 };

  it('computes before / merge / after zones accurately on sortable-y-merge', () => {
    expect(computeDropPosition(50, 110, rect, 'sortable-y-merge', true)).toBe('before');
    expect(computeDropPosition(50, 150, rect, 'sortable-y-merge', true)).toBe('merge');
    expect(computeDropPosition(50, 190, rect, 'sortable-y-merge', true)).toBe('after');
    // Without allowMerge, center resolves to 50/50 split
    expect(computeDropPosition(50, 145, rect, 'sortable-y-merge', false)).toBe('before');
    expect(computeDropPosition(50, 155, rect, 'sortable-y-merge', false)).toBe('after');
  });

  it('prefers higher priority and nested smaller bounding box in resolveDropTarget', () => {
    const outer = {
      id: 'folder',
      rect: { left: 0, top: 0, right: 300, bottom: 300, width: 300, height: 300 },
      mode: 'container' as const,
      priority: 5,
    };
    const inner = {
      id: 'card',
      rect: { left: 10, top: 20, right: 290, bottom: 120, width: 280, height: 100 },
      mode: 'sortable-y' as const,
      priority: 10,
    };

    expect(resolveDropTarget(50, 40, [outer, inner])).toEqual({
      id: 'card',
      position: 'before',
    });
    expect(resolveDropTarget(50, 250, [outer, inner])).toEqual({
      id: 'folder',
      position: 'inside',
    });
  });

  it('validates Grimoire folder moves and prevents cycles & no-ops', () => {
    expect(canDropGrimoireNode('lore/world.md', false, 'lore')).toBe(false); // already in lore
    expect(canDropGrimoireNode('lore/world.md', false, '')).toBe(true); // move to root
    expect(canDropGrimoireNode('lore/world.md', false, 'quests')).toBe(true);
    expect(canDropGrimoireNode('lore', true, 'lore')).toBe(false); // into self
    expect(canDropGrimoireNode('lore', true, 'lore/sub')).toBe(false); // into descendant
    expect(canDropGrimoireNode('lore', true, 'archive')).toBe(true);
    expect(buildMovedNoteRelPath('lore/world.md', 'quests')).toBe('quests/world.md');
    expect(buildMovedNoteRelPath('lore/world.md', '')).toBe('world.md');
  });

  it('computes signed edge scroll velocity near boundaries', () => {
    expect(computeEdgeScrollVelocity(10, 0, 400)).toBeLessThan(0);
    expect(computeEdgeScrollVelocity(390, 0, 400)).toBeGreaterThan(0);
    expect(computeEdgeScrollVelocity(200, 0, 400)).toBe(0);
  });

  it('suggests shared parent folder name when grouping projects from the same folder', () => {
    const a = makeProject('aether', '/Users/j/Projects/godot/aether');
    const b = makeProject('ember', '/Users/j/Projects/godot/ember');
    const c = makeProject('docnook', '/Users/j/Projects/apps/docnook');
    expect(suggestGroupNameForProjects([a, b])).toBe('Godot');
    expect(suggestGroupNameForProjects([a, c])).toBe('');
  });
});
