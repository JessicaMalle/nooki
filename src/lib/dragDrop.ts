import type { DumpEntry, SpaceEntry, TicketPriority, TicketType } from '@/types';

export type DragPayload =
  | {
      kind: 'project';
      spaceId: string;
      name: string;
      color: string | null;
      groupId: string | null;
      pinned: boolean;
      initials: string;
      iconUrl?: string;
    }
  | {
      kind: 'project_group';
      groupId: string;
      name: string;
      color: string | null;
      emoji: string | null;
    }
  | {
      kind: 'grimoire_node';
      grimoireId: string;
      path: string;
      name: string;
      isDir: boolean;
    }
  | {
      kind: 'dump_entry';
      entry: DumpEntry;
    }
  | {
      kind: 'ticket';
      spaceId: string;
      ticketId: string;
      title: string;
      ticketType: TicketType;
      priority: TicketPriority;
      status: string;
    };

export type DropPosition = 'inside' | 'before' | 'after' | 'merge';

export type DropMode =
  | 'container'
  | 'sortable-y'
  | 'sortable-y-merge'
  | 'sortable-x'
  | 'sortable-x-merge';

export interface DropRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface DropCandidate {
  id: string;
  rect: DropRect;
  mode: DropMode;
  priority: number;
  allowMerge?: boolean;
  hitSlop?: number;
}

export interface DropMatch {
  id: string;
  position: DropPosition;
}

export const DRAG_THRESHOLD_PX = 6;
export const AUTO_EXPAND_DELAY_MS = 550;
export const EDGE_SCROLL_ZONE_PX = 48;
export const EDGE_SCROLL_MAX_PX_PER_SEC = 540;

export function computeDropPosition(
  x: number,
  y: number,
  rect: DropRect,
  mode: DropMode,
  allowMerge = false
): DropPosition {
  if (mode === 'container') return 'inside';

  if (mode === 'sortable-y' || mode === 'sortable-y-merge') {
    const ratio = rect.height > 0 ? (y - rect.top) / rect.height : 0.5;
    if (mode === 'sortable-y-merge' && allowMerge && ratio >= 0.28 && ratio <= 0.72) {
      return 'merge';
    }
    return ratio < 0.5 ? 'before' : 'after';
  }

  // Horizontal axis
  const ratio = rect.width > 0 ? (x - rect.left) / rect.width : 0.5;
  if (mode === 'sortable-x-merge' && allowMerge && ratio >= 0.25 && ratio <= 0.75) {
    return 'merge';
  }
  return ratio < 0.5 ? 'before' : 'after';
}

export function resolveDropTarget(
  x: number,
  y: number,
  candidates: DropCandidate[]
): DropMatch | null {
  let best: { candidate: DropCandidate; area: number } | null = null;

  for (const c of candidates) {
    if (c.rect.width <= 0 || c.rect.height <= 0) continue;
    const slop = c.hitSlop ?? 0;
    const inside =
      x >= c.rect.left - slop &&
      x <= c.rect.right + slop &&
      y >= c.rect.top - slop &&
      y <= c.rect.bottom + slop;
    if (!inside) continue;

    const area = c.rect.width * c.rect.height;
    if (
      !best ||
      c.priority > best.candidate.priority ||
      (c.priority === best.candidate.priority && area < best.area)
    ) {
      best = { candidate: c, area };
    }
  }

  if (!best) return null;
  return {
    id: best.candidate.id,
    position: computeDropPosition(
      x,
      y,
      best.candidate.rect,
      best.candidate.mode,
      best.candidate.allowMerge
    ),
  };
}

/**
 * Computes signed scroll velocity in px/sec when the pointer is within `edgeZone`
 * of a scrollable container's start or end edge.
 */
export function computeEdgeScrollVelocity(
  pointerPos: number,
  containerStart: number,
  containerEnd: number,
  edgeZone = EDGE_SCROLL_ZONE_PX,
  maxSpeed = EDGE_SCROLL_MAX_PX_PER_SEC
): number {
  const size = containerEnd - containerStart;
  if (size <= 0) return 0;
  const effectiveZone = Math.min(edgeZone, size / 3);
  if (effectiveZone <= 0) return 0;

  if (pointerPos < containerStart + effectiveZone) {
    const depth = Math.min(1.4, (containerStart + effectiveZone - pointerPos) / effectiveZone);
    return -Math.round(depth * maxSpeed);
  }
  if (pointerPos > containerEnd - effectiveZone) {
    const depth = Math.min(1.4, (pointerPos - (containerEnd - effectiveZone)) / effectiveZone);
    return Math.round(depth * maxSpeed);
  }
  return 0;
}

/**
 * Validates whether a Grimoire note or folder can be moved into `targetDir` ("" = vault root).
 * Prevents no-op moves (already in that directory) and cyclic folder moves (into self or descendant).
 */
export function canDropGrimoireNode(
  srcPath: string,
  srcIsDir: boolean,
  targetDir: string
): boolean {
  const cleanSrc = srcPath.replace(/^\/+|\/+$/g, '');
  const cleanTarget = targetDir.replace(/^\/+|\/+$/g, '');
  if (!cleanSrc) return false;

  const lastSlash = cleanSrc.lastIndexOf('/');
  const currentParent = lastSlash === -1 ? '' : cleanSrc.slice(0, lastSlash);
  if (currentParent === cleanTarget) return false;

  if (srcIsDir) {
    if (cleanTarget === cleanSrc) return false;
    if (cleanTarget.startsWith(`${cleanSrc}/`)) return false;
  }

  return true;
}

/**
 * Computes the destination relative path when moving `srcPath` into `targetDir` ("" = root).
 */
export function buildMovedNoteRelPath(srcPath: string, targetDir: string): string {
  const cleanSrc = srcPath.replace(/^\/+|\/+$/g, '');
  const cleanTarget = targetDir.replace(/^\/+|\/+$/g, '');
  const baseName = cleanSrc.includes('/') ? cleanSrc.slice(cleanSrc.lastIndexOf('/') + 1) : cleanSrc;
  return cleanTarget ? `${cleanTarget}/${baseName}` : baseName;
}

/**
 * Suggests a sensible default group name when merging projects or dropping into "+ Nouveau groupe".
 * Uses the shared parent folder name when all projects live in the same parent folder (e.g. `godot`, `apps`).
 */
export function suggestGroupNameForProjects(projects: SpaceEntry[]): string {
  if (projects.length === 0) return '';
  const parents = projects
    .map((p) => {
      const normalized = p.path.replace(/\\/g, '/').replace(/\/+$/, '');
      const parts = normalized.split('/').filter(Boolean);
      return parts.length >= 2 ? parts[parts.length - 2] : '';
    })
    .filter(Boolean);

  if (parents.length === projects.length) {
    const first = parents[0];
    if (parents.every((p) => p.toLowerCase() === first.toLowerCase())) {
      const ignored = new Set(['projects', 'users', 'home', 'desktop', 'documents', 'tmp']);
      if (!ignored.has(first.toLowerCase())) {
        return first.charAt(0).toUpperCase() + first.slice(1);
      }
    }
  }
  return '';
}
