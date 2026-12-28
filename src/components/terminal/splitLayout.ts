export type SplitDirection = 'horizontal' | 'vertical';

export interface SplitLeaf {
  type: 'leaf';
  paneId: string;
  sessionId: string;
}

export interface SplitBranch {
  type: 'split';
  id: string;
  /**
   * 'horizontal' places panes side-by-side (left | right).
   * 'vertical' stacks panes top-to-bottom (top / bottom).
   */
  direction: SplitDirection;
  /** Fraction allocated to `first` child, clamped between 0.15 and 0.85. */
  ratio: number;
  first: SplitNode;
  second: SplitNode;
}

export type SplitNode = SplitLeaf | SplitBranch;

export const MAX_VISIBLE_PANES = 6;
export const MIN_SPLIT_RATIO = 0.15;
export const MAX_SPLIT_RATIO = 0.85;

let nextNodeCounter = 1;

function nextId(prefix: string): string {
  nextNodeCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${nextNodeCounter}`;
}

export function createLeaf(sessionId: string): SplitLeaf {
  return {
    type: 'leaf',
    paneId: nextId('pane'),
    sessionId,
  };
}

export function listLeaves(root: SplitNode | null): SplitLeaf[] {
  if (!root) return [];
  if (root.type === 'leaf') return [root];
  return [...listLeaves(root.first), ...listLeaves(root.second)];
}

export function countLeaves(root: SplitNode | null): number {
  if (!root) return 0;
  if (root.type === 'leaf') return 1;
  return countLeaves(root.first) + countLeaves(root.second);
}

export function findPaneBySession(root: SplitNode | null, sessionId: string): SplitLeaf | null {
  if (!root) return null;
  if (root.type === 'leaf') {
    return root.sessionId === sessionId ? root : null;
  }
  return findPaneBySession(root.first, sessionId) ?? findPaneBySession(root.second, sessionId);
}

export function findPaneById(root: SplitNode | null, paneId: string): SplitLeaf | null {
  if (!root) return null;
  if (root.type === 'leaf') {
    return root.paneId === paneId ? root : null;
  }
  return findPaneById(root.first, paneId) ?? findPaneById(root.second, paneId);
}

export function splitPane(
  root: SplitNode,
  targetPaneId: string,
  direction: SplitDirection,
  newSessionId: string
): { root: SplitNode; newPaneId: string | null } {
  if (countLeaves(root) >= MAX_VISIBLE_PANES) {
    return { root, newPaneId: null };
  }
  let createdPaneId: string | null = null;

  function visit(node: SplitNode): SplitNode {
    if (node.type === 'leaf') {
      if (node.paneId !== targetPaneId) return node;
      const sibling = createLeaf(newSessionId);
      createdPaneId = sibling.paneId;
      return {
        type: 'split',
        id: nextId('split'),
        direction,
        ratio: 0.5,
        first: node,
        second: sibling,
      };
    }
    const nextFirst = visit(node.first);
    if (createdPaneId) {
      return { ...node, first: nextFirst };
    }
    const nextSecond = visit(node.second);
    if (createdPaneId) {
      return { ...node, second: nextSecond };
    }
    return node;
  }

  return { root: visit(root), newPaneId: createdPaneId };
}

export function removePane(root: SplitNode, targetPaneId: string): SplitNode | null {
  if (root.type === 'leaf') {
    return root.paneId === targetPaneId ? null : root;
  }
  const nextFirst = removePane(root.first, targetPaneId);
  const nextSecond = removePane(root.second, targetPaneId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

export function replacePaneSession(
  root: SplitNode,
  targetPaneId: string,
  newSessionId: string
): SplitNode {
  if (root.type === 'leaf') {
    return root.paneId === targetPaneId ? { ...root, sessionId: newSessionId } : root;
  }
  const nextFirst = replacePaneSession(root.first, targetPaneId, newSessionId);
  const nextSecond = replacePaneSession(root.second, targetPaneId, newSessionId);
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

export function updateSplitRatio(root: SplitNode, splitId: string, ratio: number): SplitNode {
  const clamped = Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
  if (root.type === 'leaf') return root;
  if (root.id === splitId) {
    return { ...root, ratio: clamped };
  }
  const nextFirst = updateSplitRatio(root.first, splitId, clamped);
  const nextSecond = updateSplitRatio(root.second, splitId, clamped);
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

export function pruneMissingSessions(
  root: SplitNode | null,
  validSessionIds: Set<string>
): SplitNode | null {
  if (!root) return null;
  if (root.type === 'leaf') {
    return validSessionIds.has(root.sessionId) ? root : null;
  }
  const nextFirst = pruneMissingSessions(root.first, validSessionIds);
  const nextSecond = pruneMissingSessions(root.second, validSessionIds);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

export function getAdjacentPaneId(
  root: SplitNode | null,
  currentPaneId: string | null,
  delta: 1 | -1
): string | null {
  const leaves = listLeaves(root);
  if (leaves.length <= 1) return leaves[0]?.paneId ?? null;
  const idx = leaves.findIndex((l) => l.paneId === currentPaneId);
  if (idx === -1) return leaves[0].paneId;
  const nextIdx = (idx + delta + leaves.length) % leaves.length;
  return leaves[nextIdx].paneId;
}

/**
 * In-memory per-project layout cache so navigating between Git/Docs/Tasks or projects
 * restores the user's exact split layout when returning to the Terminal tab.
 */
export interface PersistedSpaceSplitLayout {
  root: SplitNode;
  focusedPaneId: string;
}

const spaceSplitLayoutCache = new Map<string, PersistedSpaceSplitLayout>();

export function getCachedSpaceSplitLayout(spaceId: string): PersistedSpaceSplitLayout | null {
  return spaceSplitLayoutCache.get(spaceId) ?? null;
}

export function setCachedSpaceSplitLayout(
  spaceId: string,
  layout: PersistedSpaceSplitLayout | null
): void {
  if (!layout) {
    spaceSplitLayoutCache.delete(spaceId);
  } else {
    spaceSplitLayoutCache.set(spaceId, layout);
  }
}
