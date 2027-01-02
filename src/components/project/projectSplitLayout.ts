import type { ProjectTabMode } from '@/types';

export type ProjectSplitDirection = 'horizontal' | 'vertical';

export type ProjectLayoutPresetId =
  | 'single'
  | 'doc_terminal'
  | 'doc_git_terminal'
  | 'tickets_terminal'
  | 'tickets_collaboration'
  | 'doc_tickets'
  | 'git_terminal';

export interface ProjectViewLeaf {
  type: 'leaf';
  paneId: string;
  view: ProjectTabMode;
}

export interface ProjectViewSplit {
  type: 'split';
  id: string;
  /**
   * 'horizontal' = side-by-side (left | right)
   * 'vertical'   = stacked (top / bottom)
   */
  direction: ProjectSplitDirection;
  /** Fraction allocated to `first`, clamped between 0.20 and 0.80 */
  ratio: number;
  first: ProjectViewNode;
  second: ProjectViewNode;
}

export type ProjectViewNode = ProjectViewLeaf | ProjectViewSplit;

export interface ProjectWorkspaceLayoutState {
  root: ProjectViewNode;
  focusedPaneId: string;
  /** Persistent horizontal bottom tier ("Étage Terminal") docked below the upper split canvas */
  bottomTerminalOpen: boolean;
  /** Fraction of height allocated to the bottom terminal tier, clamped 0.18..0.68 */
  bottomTerminalRatio: number;
  /** Remembers last non-terminal view so toggling Étage Terminal from full-screen Terminal restores upper content */
  lastNonTerminalView: ProjectTabMode;
}

export const MAX_UPPER_PROJECT_PANES = 3;
export const MIN_PROJECT_SPLIT_RATIO = 0.2;
export const MAX_PROJECT_SPLIT_RATIO = 0.8;
export const MIN_BOTTOM_TERMINAL_RATIO = 0.18;
export const MAX_BOTTOM_TERMINAL_RATIO = 0.68;
export const DEFAULT_BOTTOM_TERMINAL_RATIO = 0.34;

const STORAGE_PREFIX = 'nooki:project-layout:v1:';

let nextProjectNodeCounter = 1;

function nextNodeId(prefix: string): string {
  nextProjectNodeCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${nextProjectNodeCounter}`;
}

export function createProjectLeaf(view: ProjectTabMode): ProjectViewLeaf {
  return {
    type: 'leaf',
    paneId: nextNodeId('proj-pane'),
    view,
  };
}

export function listProjectLeaves(node: ProjectViewNode): ProjectViewLeaf[] {
  if (node.type === 'leaf') return [node];
  return [...listProjectLeaves(node.first), ...listProjectLeaves(node.second)];
}

export function countProjectLeaves(node: ProjectViewNode): number {
  if (node.type === 'leaf') return 1;
  return countProjectLeaves(node.first) + countProjectLeaves(node.second);
}

export function findProjectLeafById(
  node: ProjectViewNode,
  paneId: string
): ProjectViewLeaf | null {
  if (node.type === 'leaf') {
    return node.paneId === paneId ? node : null;
  }
  return findProjectLeafById(node.first, paneId) ?? findProjectLeafById(node.second, paneId);
}

export function findProjectLeafByView(
  node: ProjectViewNode,
  view: ProjectTabMode
): ProjectViewLeaf | null {
  if (node.type === 'leaf') {
    return node.view === view ? node : null;
  }
  return findProjectLeafByView(node.first, view) ?? findProjectLeafByView(node.second, view);
}

export function replaceProjectPaneView(
  node: ProjectViewNode,
  targetPaneId: string,
  nextView: ProjectTabMode
): ProjectViewNode {
  if (node.type === 'leaf') {
    return node.paneId === targetPaneId ? { ...node, view: nextView } : node;
  }
  const nextFirst = replaceProjectPaneView(node.first, targetPaneId, nextView);
  const nextSecond = replaceProjectPaneView(node.second, targetPaneId, nextView);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function splitProjectPane(
  root: ProjectViewNode,
  targetPaneId: string,
  direction: ProjectSplitDirection,
  newView: ProjectTabMode,
  ratio = 0.5
): { root: ProjectViewNode; newPaneId: string | null } {
  if (countProjectLeaves(root) >= MAX_UPPER_PROJECT_PANES) {
    return { root, newPaneId: null };
  }
  const clampedRatio = Math.min(MAX_PROJECT_SPLIT_RATIO, Math.max(MIN_PROJECT_SPLIT_RATIO, ratio));
  let createdPaneId: string | null = null;

  function visit(node: ProjectViewNode): ProjectViewNode {
    if (node.type === 'leaf') {
      if (node.paneId !== targetPaneId) return node;
      const sibling = createProjectLeaf(newView);
      createdPaneId = sibling.paneId;
      return {
        type: 'split',
        id: nextNodeId('proj-split'),
        direction,
        ratio: clampedRatio,
        first: node,
        second: sibling,
      };
    }
    const nextFirst = visit(node.first);
    if (createdPaneId) return { ...node, first: nextFirst };
    const nextSecond = visit(node.second);
    if (createdPaneId) return { ...node, second: nextSecond };
    return node;
  }

  return { root: visit(root), newPaneId: createdPaneId };
}

export function removeProjectPane(
  node: ProjectViewNode,
  targetPaneId: string
): ProjectViewNode | null {
  if (node.type === 'leaf') {
    return node.paneId === targetPaneId ? null : node;
  }
  const nextFirst = removeProjectPane(node.first, targetPaneId);
  const nextSecond = removeProjectPane(node.second, targetPaneId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function updateProjectSplitRatio(
  node: ProjectViewNode,
  splitId: string,
  ratio: number
): ProjectViewNode {
  const clamped = Math.min(MAX_PROJECT_SPLIT_RATIO, Math.max(MIN_PROJECT_SPLIT_RATIO, ratio));
  if (node.type === 'leaf') return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  const nextFirst = updateProjectSplitRatio(node.first, splitId, clamped);
  const nextSecond = updateProjectSplitRatio(node.second, splitId, clamped);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function clampBottomTerminalRatio(ratio: number): number {
  return Math.min(MAX_BOTTOM_TERMINAL_RATIO, Math.max(MIN_BOTTOM_TERMINAL_RATIO, ratio));
}

export function createInitialProjectLayout(initialView: ProjectTabMode): ProjectWorkspaceLayoutState {
  const leaf = createProjectLeaf(initialView);
  return {
    root: leaf,
    focusedPaneId: leaf.paneId,
    bottomTerminalOpen: false,
    bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
    lastNonTerminalView: initialView === 'terminal' ? 'docs' : initialView,
  };
}

function pickBestView(
  preferred: ProjectTabMode[],
  allowed: Set<ProjectTabMode>,
  fallback: ProjectTabMode
): ProjectTabMode {
  for (const v of preferred) {
    if (allowed.has(v)) return v;
  }
  return fallback;
}

export function buildPresetProjectLayout(
  preset: ProjectLayoutPresetId,
  allowed: Set<ProjectTabMode>,
  fallback: ProjectTabMode,
  currentFocusedView?: ProjectTabMode
): ProjectWorkspaceLayoutState {
  const hasTerminal = allowed.has('terminal');

  if (preset === 'single') {
    const target =
      currentFocusedView && currentFocusedView !== 'terminal' && allowed.has(currentFocusedView)
        ? currentFocusedView
        : pickBestView(['docs', 'git', 'tickets', 'tasks'], allowed, fallback);
    return createInitialProjectLayout(target);
  }

  if (preset === 'doc_terminal') {
    const top = createProjectLeaf(pickBestView(['docs', 'git', 'tickets'], allowed, fallback));
    return {
      root: top,
      focusedPaneId: top.paneId,
      bottomTerminalOpen: hasTerminal,
      bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
      lastNonTerminalView: top.view,
    };
  }

  if (preset === 'doc_git_terminal') {
    const leftView = pickBestView(['docs', 'tickets', 'tasks'], allowed, fallback);
    const rightView = pickBestView(
      ['git', 'tickets', 'tasks'].filter((v) => v !== leftView) as ProjectTabMode[],
      allowed,
      leftView
    );
    const left = createProjectLeaf(leftView);
    if (rightView === leftView) {
      return {
        root: left,
        focusedPaneId: left.paneId,
        bottomTerminalOpen: hasTerminal,
        bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
        lastNonTerminalView: left.view,
      };
    }
    const right = createProjectLeaf(rightView);
    return {
      root: {
        type: 'split',
        id: nextNodeId('proj-split'),
        direction: 'horizontal',
        ratio: 0.52,
        first: left,
        second: right,
      },
      focusedPaneId: left.paneId,
      bottomTerminalOpen: hasTerminal,
      bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
      lastNonTerminalView: left.view,
    };
  }

  if (preset === 'tickets_terminal') {
    const top = createProjectLeaf(pickBestView(['tickets', 'tasks', 'docs'], allowed, fallback));
    return {
      root: top,
      focusedPaneId: top.paneId,
      bottomTerminalOpen: hasTerminal,
      bottomTerminalRatio: 0.36,
      lastNonTerminalView: top.view,
    };
  }

  if (preset === 'tickets_collaboration') {
    const firstView = pickBestView(['tickets', 'docs', 'tasks'], allowed, fallback);
    const secondView = allowed.has('collaboration') && firstView !== 'collaboration'
      ? 'collaboration'
      : pickBestView(
          ['docs', 'tasks', 'git'].filter((v) => v !== firstView) as ProjectTabMode[],
          allowed,
          firstView
        );
    const first = createProjectLeaf(firstView);
    if (secondView === firstView) {
      return createInitialProjectLayout(firstView);
    }
    const second = createProjectLeaf(secondView);
    return {
      root: {
        type: 'split',
        id: nextNodeId('proj-split'),
        direction: 'horizontal',
        ratio: 0.54,
        first,
        second,
      },
      focusedPaneId: first.paneId,
      bottomTerminalOpen: false,
      bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
      lastNonTerminalView: first.view,
    };
  }

  if (preset === 'git_terminal') {
    const top = createProjectLeaf(pickBestView(['git', 'docs', 'tickets'], allowed, fallback));
    return {
      root: top,
      focusedPaneId: top.paneId,
      bottomTerminalOpen: hasTerminal,
      bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
      lastNonTerminalView: top.view,
    };
  }

  // 'doc_tickets': Cadrage Produit (Docs | Tickets)
  const firstView = pickBestView(['docs', 'git'], allowed, fallback);
  const secondView = pickBestView(
    ['tickets', 'tasks', 'git'].filter((v) => v !== firstView) as ProjectTabMode[],
    allowed,
    firstView
  );
  const first = createProjectLeaf(firstView);
  if (secondView === firstView) {
    return createInitialProjectLayout(firstView);
  }
  const second = createProjectLeaf(secondView);
  return {
    root: {
      type: 'split',
      id: nextNodeId('proj-split'),
      direction: 'horizontal',
      ratio: 0.5,
      first,
      second,
    },
    focusedPaneId: first.paneId,
    bottomTerminalOpen: false,
    bottomTerminalRatio: DEFAULT_BOTTOM_TERMINAL_RATIO,
    lastNonTerminalView: first.view,
  };
}

/**
 * Ensures every leaf in the layout tree references an enabled module view,
 * pruning disabled views gracefully without losing valid sibling splits.
 */
export function sanitizeProjectLayout(
  state: ProjectWorkspaceLayoutState,
  allowed: Set<ProjectTabMode>,
  fallback: ProjectTabMode
): ProjectWorkspaceLayoutState {
  function cleanNode(node: ProjectViewNode): ProjectViewNode | null {
    if (node.type === 'leaf') {
      return allowed.has(node.view) ? node : null;
    }
    const first = cleanNode(node.first);
    const second = cleanNode(node.second);
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
  }

  const nextRoot = cleanNode(state.root) ?? createProjectLeaf(fallback);
  const leaves = listProjectLeaves(nextRoot);
  const nextFocused = leaves.some((l) => l.paneId === state.focusedPaneId)
    ? state.focusedPaneId
    : leaves[0].paneId;
  const onlySingleTerminal = leaves.length === 1 && leaves[0].view === 'terminal';
  const nextBottomOpen =
    state.bottomTerminalOpen && allowed.has('terminal') && !onlySingleTerminal;
  const nextLastNonTerminal =
    allowed.has(state.lastNonTerminalView) && state.lastNonTerminalView !== 'terminal'
      ? state.lastNonTerminalView
      : fallback === 'terminal'
        ? 'docs'
        : fallback;

  return {
    root: nextRoot,
    focusedPaneId: nextFocused,
    bottomTerminalOpen: nextBottomOpen,
    bottomTerminalRatio: clampBottomTerminalRatio(state.bottomTerminalRatio),
    lastNonTerminalView: nextLastNonTerminal,
  };
}

function isValidNode(raw: unknown): raw is ProjectViewNode {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (obj.type === 'leaf') {
    return typeof obj.paneId === 'string' && typeof obj.view === 'string';
  }
  if (obj.type === 'split') {
    return (
      typeof obj.id === 'string' &&
      (obj.direction === 'horizontal' || obj.direction === 'vertical') &&
      typeof obj.ratio === 'number' &&
      isValidNode(obj.first) &&
      isValidNode(obj.second)
    );
  }
  return false;
}

export function loadPersistedProjectLayout(spaceId: string): ProjectWorkspaceLayoutState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${spaceId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProjectWorkspaceLayoutState>;
    if (!isValidNode(parsed.root)) return null;
    const leaves = listProjectLeaves(parsed.root);
    if (leaves.length === 0 || leaves.length > MAX_UPPER_PROJECT_PANES) return null;
    return {
      root: parsed.root,
      focusedPaneId:
        typeof parsed.focusedPaneId === 'string' ? parsed.focusedPaneId : leaves[0].paneId,
      bottomTerminalOpen: Boolean(parsed.bottomTerminalOpen),
      bottomTerminalRatio:
        typeof parsed.bottomTerminalRatio === 'number'
          ? clampBottomTerminalRatio(parsed.bottomTerminalRatio)
          : DEFAULT_BOTTOM_TERMINAL_RATIO,
      lastNonTerminalView:
        typeof parsed.lastNonTerminalView === 'string'
          ? (parsed.lastNonTerminalView as ProjectTabMode)
          : 'docs',
    };
  } catch {
    return null;
  }
}

export function savePersistedProjectLayout(
  spaceId: string,
  state: ProjectWorkspaceLayoutState
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${STORAGE_PREFIX}${spaceId}`, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
