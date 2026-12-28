import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { FileText, Folder, Kanban, Sparkles } from 'lucide-react';
import {
  AUTO_EXPAND_DELAY_MS,
  computeEdgeScrollVelocity,
  DRAG_THRESHOLD_PX,
  resolveDropTarget,
  type DragPayload,
  type DropCandidate,
  type DropMatch,
  type DropMode,
  type DropPosition,
} from '@/lib/dragDrop';
import { getContrastForeground } from '@/lib/projectIcons';

interface RegisteredDropZone {
  id: string;
  element: HTMLElement;
  mode: DropMode;
  priority: number;
  hitSlop?: number;
  accepts: (payload: DragPayload) => boolean;
  allowMerge?: (payload: DragPayload) => boolean;
  getLabel?: (payload: DragPayload, position: DropPosition) => string | null;
  onDrop: (payload: DragPayload, position: DropPosition) => void;
  onHoverExpand?: () => void;
}

export interface ActiveDragState {
  payload: DragPayload;
  x: number;
  y: number;
  match: DropMatch | null;
  actionLabel: string | null;
}

interface DragDropContextValue {
  activeDrag: ActiveDragState | null;
  announce: (message: string) => void;
  startPendingDrag: (
    e: ReactPointerEvent<HTMLElement>,
    payload: DragPayload,
    options?: { allowFromInteractive?: boolean }
  ) => void;
  registerDropZone: (zone: RegisteredDropZone) => () => void;
}

const DragDropContext = createContext<DragDropContextValue | null>(null);

const INTERACTIVE_SELECTOR = 'input, textarea, select, option, [contenteditable="true"]';

function isInteractiveDescendant(
  target: EventTarget | null,
  root: HTMLElement,
  allowFromInteractive: boolean
): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest(INTERACTIVE_SELECTOR)) return true;
  if (allowFromInteractive) return false;
  const closestBtn = target.closest('button, a');
  if (closestBtn && closestBtn !== root && !closestBtn.hasAttribute('data-drag-allow')) {
    return true;
  }
  return false;
}

export function DragDropProvider({ children }: { children: ReactNode }) {
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [liveMessage, setLiveMessage] = useState('');

  const zonesRef = useRef<Map<string, RegisteredDropZone>>(new Map());
  const activeDragRef = useRef<ActiveDragState | null>(null);
  activeDragRef.current = activeDrag;

  const pendingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    payload: DragPayload;
    sourceEl: HTMLElement;
    activated: boolean;
  } | null>(null);

  const pointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const suppressNextClickSourceRef = useRef<HTMLElement | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);
  const autoExpandTargetIdRef = useRef<string | null>(null);
  const expandedInDragRef = useRef<Set<string>>(new Set());
  const scrollRafRef = useRef<number | null>(null);
  const liveTimerRef = useRef<number | null>(null);

  const announce = useCallback((message: string) => {
    setLiveMessage('');
    if (liveTimerRef.current) window.clearTimeout(liveTimerRef.current);
    liveTimerRef.current = window.setTimeout(() => {
      setLiveMessage(message);
    }, 30);
  }, []);

  const clearAutoExpand = useCallback(() => {
    if (autoExpandTimerRef.current) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    autoExpandTargetIdRef.current = null;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (scrollRafRef.current) {
      window.cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);

  const evaluateAt = useCallback(
    (x: number, y: number, payload: DragPayload): { match: DropMatch | null; label: string | null } => {
      const candidates: DropCandidate[] = [];
      for (const z of zonesRef.current.values()) {
        if (!z.accepts(payload)) continue;
        const rect = z.element.getBoundingClientRect();
        candidates.push({
          id: z.id,
          rect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          mode: z.mode,
          priority: z.priority,
          hitSlop: z.hitSlop,
          allowMerge: z.allowMerge ? z.allowMerge(payload) : false,
        });
      }

      const match = resolveDropTarget(x, y, candidates);
      const matchedZone = match ? zonesRef.current.get(match.id) : undefined;
      const label =
        match && matchedZone?.getLabel ? matchedZone.getLabel(payload, match.position) : null;

      // Spring-loaded auto-expand when hovering a collapsed folder
      if (match && matchedZone?.onHoverExpand && !expandedInDragRef.current.has(match.id)) {
        if (autoExpandTargetIdRef.current !== match.id) {
          clearAutoExpand();
          autoExpandTargetIdRef.current = match.id;
          const targetId = match.id;
          autoExpandTimerRef.current = window.setTimeout(() => {
            expandedInDragRef.current.add(targetId);
            zonesRef.current.get(targetId)?.onHoverExpand?.();
            autoExpandTargetIdRef.current = null;
            autoExpandTimerRef.current = null;
          }, AUTO_EXPAND_DELAY_MS);
        }
      } else if (!match || autoExpandTargetIdRef.current !== match.id) {
        clearAutoExpand();
      }

      return { match, label };
    },
    [clearAutoExpand]
  );

  const finishDrag = useCallback(
    (cancelled: boolean) => {
      const current = activeDragRef.current;
      const pending = pendingRef.current;
      pendingRef.current = null;
      clearAutoExpand();
      stopAutoScroll();
      expandedInDragRef.current.clear();
      document.documentElement.removeAttribute('data-dragging');

      if (pending?.sourceEl) {
        try {
          if (pending.sourceEl.hasPointerCapture?.(pending.pointerId)) {
            pending.sourceEl.releasePointerCapture(pending.pointerId);
          }
        } catch {
          // ignore synthetic pointer release errors
        }
      }

      if (!current) return;

      // Prevent immediate post-drag click on the dragged source element from triggering navigation
      const sourceEl = pending?.sourceEl ?? null;
      suppressNextClickSourceRef.current = sourceEl;
      window.setTimeout(() => {
        if (suppressNextClickSourceRef.current === sourceEl) {
          suppressNextClickSourceRef.current = null;
        }
      }, 0);

      setActiveDrag(null);
      activeDragRef.current = null;

      if (cancelled) {
        announce('Déplacement annulé.');
        return;
      }

      if (current.match) {
        const zone = zonesRef.current.get(current.match.id);
        if (zone && zone.accepts(current.payload)) {
          zone.onDrop(current.payload, current.match.position);
          if (current.actionLabel) {
            announce(current.actionLabel);
          }
        }
      }
    },
    [announce, clearAutoExpand, stopAutoScroll]
  );

  const startAutoScrollLoop = useCallback(() => {
    stopAutoScroll();
    let lastTime = performance.now();

    const step = (now: number) => {
      const drag = activeDragRef.current;
      if (!drag) {
        scrollRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;
      const { x, y } = pointerPosRef.current;

      const scrollers = document.querySelectorAll<HTMLElement>('[data-dnd-scroll]');
      let didScroll = false;

      scrollers.forEach((el) => {
        const axis = el.getAttribute('data-dnd-scroll');
        const rect = el.getBoundingClientRect();
        if (x < rect.left - 24 || x > rect.right + 24 || y < rect.top - 24 || y > rect.bottom + 24) {
          return;
        }
        if ((axis === 'y' || axis === 'both') && el.scrollHeight > el.clientHeight) {
          const vy = computeEdgeScrollVelocity(y, rect.top, rect.bottom);
          if (vy !== 0) {
            const prev = el.scrollTop;
            el.scrollTop += vy * dt;
            if (el.scrollTop !== prev) didScroll = true;
          }
        }
        if ((axis === 'x' || axis === 'both') && el.scrollWidth > el.clientWidth) {
          const vx = computeEdgeScrollVelocity(x, rect.left, rect.right);
          if (vx !== 0) {
            const prev = el.scrollLeft;
            el.scrollLeft += vx * dt;
            if (el.scrollLeft !== prev) didScroll = true;
          }
        }
      });

      if (didScroll && activeDragRef.current) {
        const { match, label } = evaluateAt(x, y, activeDragRef.current.payload);
        setActiveDrag((prev) =>
          prev
            ? {
                ...prev,
                match,
                actionLabel: label,
              }
            : null
        );
      }

      scrollRafRef.current = window.requestAnimationFrame(step);
    };

    scrollRafRef.current = window.requestAnimationFrame(step);
  }, [evaluateAt, stopAutoScroll]);

  // Global window pointer + keyboard + click suppression handlers
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;

      pointerPosRef.current = { x: e.clientX, y: e.clientY };

      if (!pending.activated) {
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;

        pending.activated = true;
        document.documentElement.setAttribute('data-dragging', 'true');
        try {
          pending.sourceEl.setPointerCapture?.(e.pointerId);
        } catch {
          // synthetic pointer events in tests do not support capture
        }
        const { match, label } = evaluateAt(e.clientX, e.clientY, pending.payload);
        const next: ActiveDragState = {
          payload: pending.payload,
          x: e.clientX,
          y: e.clientY,
          match,
          actionLabel: label,
        };
        activeDragRef.current = next;
        setActiveDrag(next);
        startAutoScrollLoop();
        return;
      }

      const { match, label } = evaluateAt(e.clientX, e.clientY, pending.payload);
      const next: ActiveDragState = {
        payload: pending.payload,
        x: e.clientX,
        y: e.clientY,
        match,
        actionLabel: label,
      };
      activeDragRef.current = next;
      setActiveDrag(next);
    };

    const onPointerUp = (e: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      if (!pending.activated) {
        pendingRef.current = null;
        return;
      }
      // Final hit-test at exact drop coordinates
      const { match, label } = evaluateAt(e.clientX, e.clientY, pending.payload);
      activeDragRef.current = {
        payload: pending.payload,
        x: e.clientX,
        y: e.clientY,
        match,
        actionLabel: label,
      };
      finishDrag(false);
    };

    const onPointerCancel = (e: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      finishDrag(true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (activeDragRef.current || pendingRef.current)) {
        e.preventDefault();
        e.stopPropagation();
        finishDrag(true);
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      const sourceEl = suppressNextClickSourceRef.current;
      if (sourceEl && e.target instanceof Node && sourceEl.contains(e.target)) {
        suppressNextClickSourceRef.current = null;
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('click', onClickCapture, true);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('click', onClickCapture, true);
      clearAutoExpand();
      stopAutoScroll();
      document.documentElement.removeAttribute('data-dragging');
    };
  }, [clearAutoExpand, evaluateAt, finishDrag, startAutoScrollLoop, stopAutoScroll]);

  const startPendingDrag = useCallback(
    (
      e: ReactPointerEvent<HTMLElement>,
      payload: DragPayload,
      options?: { allowFromInteractive?: boolean }
    ) => {
      // Only primary pointer button; ignore right-click / middle-click
      if (e.button !== 0) return;
      if (pendingRef.current) return;
      if (
        isInteractiveDescendant(
          e.target,
          e.currentTarget,
          Boolean(options?.allowFromInteractive)
        )
      ) {
        return;
      }
      pointerPosRef.current = { x: e.clientX, y: e.clientY };
      pendingRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        payload,
        sourceEl: e.currentTarget,
        activated: false,
      };
    },
    []
  );

  const registerDropZone = useCallback((zone: RegisteredDropZone) => {
    zonesRef.current.set(zone.id, zone);
    return () => {
      const existing = zonesRef.current.get(zone.id);
      if (existing === zone) {
        zonesRef.current.delete(zone.id);
      }
    };
  }, []);

  const value = useMemo<DragDropContextValue>(
    () => ({
      activeDrag,
      announce,
      startPendingDrag,
      registerDropZone,
    }),
    [activeDrag, announce, startPendingDrag, registerDropZone]
  );

  return (
    <DragDropContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveMessage}
      </div>
      {activeDrag && typeof document !== 'undefined'
        ? createPortal(<DragGhost drag={activeDrag} />, document.body)
        : null}
    </DragDropContext.Provider>
  );
}

function DragGhost({ drag }: { drag: ActiveDragState }) {
  const { payload, x, y, actionLabel } = drag;

  return (
    <div
      aria-hidden="true"
      className="dnd-ghost fixed top-0 left-0 z-[9999] pointer-events-none flex flex-col items-start gap-1.5"
      style={{
        transform: `translate3d(${Math.round(x + 14)}px, ${Math.round(y + 12)}px, 0)`,
      }}
    >
      <div
        className="rounded-xl border px-2.5 py-1.5 shadow-xl flex items-center gap-2 text-xs font-medium max-w-[240px]"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--accent)',
          color: 'var(--text-primary)',
        }}
      >
        {payload.kind === 'project' && (
          <>
            <span
              className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 overflow-hidden"
              style={{
                backgroundColor: payload.iconUrl ? 'var(--bg-elevated)' : payload.color || '#7c3aed',
                color: getContrastForeground(payload.color || '#7c3aed'),
              }}
            >
              {payload.iconUrl ? (
                <img src={payload.iconUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                payload.initials
              )}
            </span>
            <span className="truncate">{payload.name}</span>
          </>
        )}

        {payload.kind === 'project_group' && (
          <>
            {payload.emoji ? (
              <span className="text-sm leading-none shrink-0">{payload.emoji}</span>
            ) : (
              <Folder
                className="w-4 h-4 shrink-0"
                style={{ color: payload.color || 'var(--accent)' }}
              />
            )}
            <span className="truncate">{payload.name}</span>
          </>
        )}

        {payload.kind === 'grimoire_node' && (
          <>
            {payload.isDir ? (
              <Folder className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            ) : (
              <FileText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            )}
            <span className="truncate">{payload.name.replace(/\.md$/i, '')}</span>
          </>
        )}

        {payload.kind === 'dump_entry' && (
          <>
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="truncate">
              {payload.entry.content.split('\n')[0].slice(0, 42) || 'Pensée'}
            </span>
          </>
        )}

        {payload.kind === 'ticket' && (
          <>
            <Kanban className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="font-mono text-[10px] font-bold text-[var(--accent)] shrink-0">
              {payload.ticketId}
            </span>
            <span className="truncate">{payload.title}</span>
          </>
        )}
      </div>

      {actionLabel && (
        <div
          className="px-2 py-0.5 rounded-lg text-[10.5px] font-semibold text-white shadow-md whitespace-nowrap"
          style={{ backgroundColor: 'var(--accent-strong)' }}
        >
          {actionLabel}
        </div>
      )}
    </div>
  );
}

export function useDragDropContext(): DragDropContextValue | null {
  return useContext(DragDropContext);
}

export function useActiveDrag(): ActiveDragState | null {
  return useContext(DragDropContext)?.activeDrag ?? null;
}

export function useDraggable(
  payload: DragPayload,
  options?: { disabled?: boolean; allowFromInteractive?: boolean }
) {
  const ctx = useContext(DragDropContext);
  const disabled = Boolean(options?.disabled);
  const allowFromInteractive = Boolean(options?.allowFromInteractive);

  const isDragging = useMemo(() => {
    const active = ctx?.activeDrag?.payload;
    if (!active || active.kind !== payload.kind) return false;
    if (active.kind === 'project' && payload.kind === 'project') {
      return active.spaceId === payload.spaceId;
    }
    if (active.kind === 'project_group' && payload.kind === 'project_group') {
      return active.groupId === payload.groupId;
    }
    if (active.kind === 'grimoire_node' && payload.kind === 'grimoire_node') {
      return active.grimoireId === payload.grimoireId && active.path === payload.path;
    }
    if (active.kind === 'dump_entry' && payload.kind === 'dump_entry') {
      return active.entry.id === payload.entry.id;
    }
    if (active.kind === 'ticket' && payload.kind === 'ticket') {
      return active.spaceId === payload.spaceId && active.ticketId === payload.ticketId;
    }
    return false;
  }, [ctx?.activeDrag?.payload, payload]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (disabled || !ctx) return;
      ctx.startPendingDrag(e, payload, { allowFromInteractive });
    },
    [disabled, ctx, payload, allowFromInteractive]
  );

  return {
    isDragging,
    dragHandlers: disabled ? {} : { onPointerDown },
  };
}

export interface UseDropTargetOptions {
  id: string;
  mode?: DropMode;
  priority?: number;
  hitSlop?: number;
  disabled?: boolean;
  accepts: (payload: DragPayload) => boolean;
  allowMerge?: (payload: DragPayload) => boolean;
  getLabel?: (payload: DragPayload, position: DropPosition) => string | null;
  onDrop: (payload: DragPayload, position: DropPosition) => void;
  onHoverExpand?: () => void;
}

export function useDropTarget(options: UseDropTargetOptions) {
  const ctx = useContext(DragDropContext);
  const [element, setElement] = useState<HTMLElement | null>(null);

  const latestRef = useRef(options);
  latestRef.current = options;

  const ref = useCallback((node: HTMLElement | null) => {
    setElement(node);
  }, []);

  const hasHoverExpand = Boolean(options.onHoverExpand);

  useEffect(() => {
    if (!ctx || !element || options.disabled) return;
    const unregister = ctx.registerDropZone({
      id: options.id,
      element,
      mode: options.mode ?? 'container',
      priority: options.priority ?? 1,
      hitSlop: options.hitSlop,
      accepts: (p) => latestRef.current.accepts(p),
      allowMerge: (p) => (latestRef.current.allowMerge ? latestRef.current.allowMerge(p) : false),
      getLabel: (p, pos) =>
        latestRef.current.getLabel ? latestRef.current.getLabel(p, pos) : null,
      onDrop: (p, pos) => latestRef.current.onDrop(p, pos),
      onHoverExpand: hasHoverExpand
        ? () => latestRef.current.onHoverExpand?.()
        : undefined,
    });
    return unregister;
  }, [
    ctx,
    element,
    options.id,
    options.mode,
    options.priority,
    options.hitSlop,
    options.disabled,
    hasHoverExpand,
  ]);

  const activeDrag = ctx?.activeDrag ?? null;
  const isValidTarget = Boolean(
    activeDrag && !options.disabled && options.accepts(activeDrag.payload)
  );
  const isOver = Boolean(activeDrag && activeDrag.match?.id === options.id);
  const dropPosition: DropPosition | null = isOver ? (activeDrag?.match?.position ?? null) : null;

  return {
    ref,
    isOver,
    dropPosition,
    isValidTarget,
    activeDrag,
  };
}
