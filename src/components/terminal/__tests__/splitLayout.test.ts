import { describe, expect, it } from 'vitest';
import {
  MAX_SPLIT_RATIO,
  MAX_VISIBLE_PANES,
  MIN_SPLIT_RATIO,
  countLeaves,
  createLeaf,
  findPaneBySession,
  getAdjacentPaneId,
  listLeaves,
  pruneMissingSessions,
  removePane,
  replacePaneSession,
  splitPane,
  updateSplitRatio,
} from '@/components/terminal/splitLayout';

describe('terminal splitLayout tree helpers', () => {
  it('splits panes horizontally and vertically and lists leaves in order', () => {
    const initial = createLeaf('sess-1');
    const step1 = splitPane(initial, initial.paneId, 'horizontal', 'sess-2');
    expect(step1.newPaneId).toBeTruthy();
    expect(countLeaves(step1.root)).toBe(2);

    const step2 = splitPane(step1.root, step1.newPaneId!, 'vertical', 'sess-3');
    expect(step2.newPaneId).toBeTruthy();
    expect(countLeaves(step2.root)).toBe(3);

    const leaves = listLeaves(step2.root);
    expect(leaves.map((l) => l.sessionId)).toEqual(['sess-1', 'sess-2', 'sess-3']);
  });

  it('collapses parent branches cleanly when removing a pane or pruning exited sessions', () => {
    const initial = createLeaf('sess-1');
    const { root: split2, newPaneId: pane2 } = splitPane(initial, initial.paneId, 'horizontal', 'sess-2');
    const { root: split3 } = splitPane(split2, pane2!, 'vertical', 'sess-3');

    const afterRemove = removePane(split3, pane2!);
    expect(afterRemove).not.toBeNull();
    expect(listLeaves(afterRemove).map((l) => l.sessionId)).toEqual(['sess-1', 'sess-3']);

    const afterPrune = pruneMissingSessions(afterRemove, new Set(['sess-3']));
    expect(afterPrune?.type).toBe('leaf');
    expect(afterPrune?.type === 'leaf' ? afterPrune.sessionId : null).toBe('sess-3');
  });

  it('replaces session in a specific pane and clamps split ratios', () => {
    const initial = createLeaf('sess-1');
    const { root } = splitPane(initial, initial.paneId, 'horizontal', 'sess-2');
    const replaced = replacePaneSession(root, initial.paneId, 'sess-9');
    expect(findPaneBySession(replaced, 'sess-9')?.paneId).toBe(initial.paneId);
    expect(findPaneBySession(replaced, 'sess-1')).toBeNull();

    expect(replaced.type).toBe('split');
    if (replaced.type === 'split') {
      const tooSmall = updateSplitRatio(replaced, replaced.id, 0.01);
      expect(tooSmall.type === 'split' && tooSmall.ratio).toBe(MIN_SPLIT_RATIO);

      const tooLarge = updateSplitRatio(replaced, replaced.id, 0.99);
      expect(tooLarge.type === 'split' && tooLarge.ratio).toBe(MAX_SPLIT_RATIO);
    }
  });

  it('cycles adjacent panes and respects MAX_VISIBLE_PANES cap', () => {
    const initial = createLeaf('s-0');
    let root: ReturnType<typeof splitPane>['root'] = initial;
    let lastPane = initial.paneId;
    for (let i = 1; i < MAX_VISIBLE_PANES + 3; i += 1) {
      const res = splitPane(root, lastPane, 'horizontal', `s-${i}`);
      root = res.root;
      if (res.newPaneId) lastPane = res.newPaneId;
    }
    expect(countLeaves(root)).toBe(MAX_VISIBLE_PANES);

    const leaves = listLeaves(root);
    expect(getAdjacentPaneId(root, leaves[0].paneId, 1)).toBe(leaves[1].paneId);
    expect(getAdjacentPaneId(root, leaves[0].paneId, -1)).toBe(leaves[leaves.length - 1].paneId);
  });
});
