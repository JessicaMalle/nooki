import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@/lib/windowEvents';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Columns2,
  Eraser,
  FolderRoot,
  History,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RotateCw,
  Rows2,
  Search,
  ShieldCheck,
  Square,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import {
  TerminalViewport,
  type TerminalViewportHandle,
} from '@/components/terminal/TerminalViewport';
import { TerminalHistoryPopover } from '@/components/terminal/TerminalHistoryPopover';
import {
  MAX_VISIBLE_PANES,
  countLeaves,
  createLeaf,
  findPaneById,
  findPaneBySession,
  getAdjacentPaneId,
  getCachedSpaceSplitLayout,
  listLeaves,
  pruneMissingSessions,
  removePane,
  replacePaneSession,
  setCachedSpaceSplitLayout,
  splitPane,
  updateSplitRatio,
  type SplitBranch,
  type SplitDirection,
  type SplitLeaf,
  type SplitNode,
} from '@/components/terminal/splitLayout';
import {
  isMultilinePaste,
  countPasteLines,
  escapePosixShellPath,
  resolveTerminalIsDark,
  stripTrailingNewlines,
} from '@/components/terminal/terminalTheme';
import { Modal } from '@/components/ui/Modal';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useAppearance } from '@/context/AppearanceContext';
import { useContextMenu } from '@/context/ContextMenuContext';
import { api } from '@/lib/tauri';
import type {
  NookiConfig,
  SpaceEntry,
  TerminalConfig,
  TerminalSessionInfo,
  TerminalSessionsChangedEvent,
  TerminalShellOption,
} from '@/types';

const DEFAULT_TERMINAL_CONFIG: TerminalConfig = {
  shell: '',
  font_size: 13,
  theme_mode: 'auto',
  confirm_multiline_paste: true,
};

export interface TerminalExternalDraft {
  id: string;
  title: string;
  text: string;
  execute?: boolean;
}

interface TerminalWorkspaceProps {
  space: SpaceEntry;
  config: NookiConfig;
  isBottomDock?: boolean;
  externalDraft?: TerminalExternalDraft | null;
  onConsumeExternalDraft?: () => void;
  onCloseDock?: () => void;
  onConfigChanged?: () => void;
  onToast: (msg: string) => void;
}

interface PendingPasteState {
  paneId: string;
  text: string;
}

interface SplitBranchViewProps {
  node: SplitBranch;
  renderNode: (child: SplitNode) => React.ReactNode;
  onResizeSplit: (splitId: string, ratio: number) => void;
}

function SplitBranchView({ node, renderNode, onResizeSplit }: SplitBranchViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const isHorizontal = node.direction === 'horizontal';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    setDragging(true);
    document.documentElement.setAttribute('data-dragging', 'true');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (isHorizontal && rect.width > 0) {
      onResizeSplit(node.id, (e.clientX - rect.left) / rect.width);
    } else if (!isHorizontal && rect.height > 0) {
      onResizeSplit(node.id, (e.clientY - rect.top) / rect.height);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    document.documentElement.removeAttribute('data-dragging');
  };

  return (
    <div
      ref={containerRef}
      className={`flex-1 flex min-w-0 min-h-0 overflow-hidden ${isHorizontal ? 'flex-row' : 'flex-col'}`}
    >
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flexGrow: node.ratio, flexShrink: 1, flexBasis: 0 }}
      >
        {renderNode(node.first)}
      </div>

      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        aria-label={
          isHorizontal
            ? 'Redimensionner les volets gauche et droite'
            : 'Redimensionner les volets haut et bas'
        }
        title="Glisser pour redimensionner · Double-cliquer pour 50/50"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => onResizeSplit(node.id, 0.5)}
        className={`nooki-terminal-splitter shrink-0 flex items-center justify-center select-none touch-none ${
          isHorizontal ? 'w-1.5 cursor-col-resize' : 'h-1.5 cursor-row-resize'
        } ${dragging ? 'is-dragging' : ''}`}
      >
        <span
          className={`rounded-full transition-colors ${
            isHorizontal ? 'w-[1.5px] h-full' : 'h-[1.5px] w-full'
          }`}
          style={{
            backgroundColor: dragging ? 'var(--accent)' : 'var(--border-subtle)',
          }}
        />
      </div>

      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flexGrow: 1 - node.ratio, flexShrink: 1, flexBasis: 0 }}
      >
        {renderNode(node.second)}
      </div>
    </div>
  );
}

export function TerminalWorkspace({
  space,
  config,
  isBottomDock = false,
  externalDraft = null,
  onConsumeExternalDraft,
  onCloseDock,
  onToast,
}: TerminalWorkspaceProps) {
  const terminalCfg = config.terminal ?? DEFAULT_TERMINAL_CONFIG;
  const bridgeMode = config.ui_bridge_mode ?? true;
  const { effectiveTheme, effectivePreset, systemDark } = useAppearance();
  const { openContextMenu } = useContextMenu();
  const viewportRefs = useRef<Map<string, TerminalViewportHandle>>(new Map());
  const autoSpawnedSpaceRef = useRef<string | null>(null);
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const shellPickerRef = useRef<HTMLDivElement>(null);
  const historyPickerRef = useRef<HTMLDivElement>(null);
  const consumedDraftIdRef = useRef<string | null>(null);

  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const [availableShells, setAvailableShells] = useState<TerminalShellOption[]>([]);
  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [layoutRoot, setLayoutRoot] = useState<SplitNode | null>(() => {
    return getCachedSpaceSplitLayout(space.id)?.root ?? null;
  });
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(() => {
    return getCachedSpaceSplitLayout(space.id)?.focusedPaneId ?? null;
  });
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [pendingPaste, setPendingPaste] = useState<PendingPasteState | null>(null);
  const [pendingCloseSession, setPendingCloseSession] = useState<TerminalSessionInfo | null>(null);

  useEffect(() => {
    const cached = getCachedSpaceSplitLayout(space.id);
    setLayoutRoot(cached?.root ?? null);
    setFocusedPaneId(cached?.focusedPaneId ?? null);
    setHistoryOpen(false);
  }, [space.id]);

  // Discover installed shells (`zsh`, `bash`, `fish`, etc.) for 1-click per-tab selection
  useEffect(() => {
    let active = true;
    void api
      .terminalListShells()
      .then((list) => {
        if (active) setAvailableShells(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!shellMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!shellPickerRef.current?.contains(e.target as Node)) {
        setShellMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShellMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [shellMenuOpen]);

  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!historyPickerRef.current?.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [historyOpen]);

  useEffect(() => {
    if (layoutRoot && focusedPaneId) {
      setCachedSpaceSplitLayout(space.id, { root: layoutRoot, focusedPaneId });
    } else if (!layoutRoot) {
      setCachedSpaceSplitLayout(space.id, null);
    }
  }, [space.id, layoutRoot, focusedPaneId]);

  const isDark = useMemo(
    () => resolveTerminalIsDark(effectiveTheme, terminalCfg.theme_mode, systemDark),
    [effectiveTheme, terminalCfg.theme_mode, systemDark]
  );

  const reconcileLayout = useCallback((list: TerminalSessionInfo[]) => {
    const validIds = new Set(list.map((s) => s.id));
    setLayoutRoot((prevRoot) => {
      const pruned = pruneMissingSessions(prevRoot, validIds);
      if (pruned) {
        setFocusedPaneId((prevFocus) => {
          if (prevFocus && findPaneById(pruned, prevFocus)) return prevFocus;
          return listLeaves(pruned)[0]?.paneId ?? null;
        });
        return pruned;
      }
      if (list.length > 0) {
        const leaf = createLeaf(list[0].id);
        setFocusedPaneId(leaf.paneId);
        return leaf;
      }
      setFocusedPaneId(null);
      return null;
    });
  }, []);

  const loadSessions = useCallback(
    async (autoCreateIfEmpty: boolean) => {
      try {
        const list = await api.terminalListSessions(space.id);
        if (
          list.length === 0 &&
          autoCreateIfEmpty &&
          autoSpawnedSpaceRef.current !== space.id
        ) {
          autoSpawnedSpaceRef.current = space.id;
          const created = await api.terminalCreateSession({ spaceId: space.id });
          const nextList = [created];
          setSessions(nextList);
          reconcileLayout(nextList);
          return;
        }
        setSessions(list);
        reconcileLayout(list);
      } catch (err) {
        onToast(String(err));
      } finally {
        setLoading(false);
      }
    },
    [space.id, onToast, reconcileLayout]
  );

  useEffect(() => {
    setLoading(true);
    void loadSessions(true);
  }, [loadSessions]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    const bind = async () => {
      try {
        unlisten = await listen<TerminalSessionsChangedEvent>(
          'nooki:terminal-sessions-changed',
          (ev) => {
            if (!active || ev.payload.space_id !== space.id) return;
            void loadSessions(false);
          }
        );
      } catch {
        // Ignore in non-Tauri test environments
      }
    };
    void bind();
    return () => {
      active = false;
      unlisten?.();
    };
  }, [space.id, loadSessions]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void api
        .terminalListSessions(space.id)
        .then((list) => setSessions(list))
        .catch(() => {});
    }, 2500);
    return () => window.clearInterval(id);
  }, [space.id]);

  const sessionMap = useMemo(() => {
    const map = new Map<string, TerminalSessionInfo>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const visibleLeaves = useMemo(() => listLeaves(layoutRoot), [layoutRoot]);
  const visiblePaneCount = visibleLeaves.length;
  const visibleSessionIds = useMemo(
    () => new Set(visibleLeaves.map((l) => l.sessionId)),
    [visibleLeaves]
  );

  const focusedLeaf = useMemo(
    () => findPaneById(layoutRoot, focusedPaneId ?? '') ?? visibleLeaves[0] ?? null,
    [layoutRoot, focusedPaneId, visibleLeaves]
  );

  const activeSession = useMemo(
    () => (focusedLeaf ? (sessionMap.get(focusedLeaf.sessionId) ?? null) : null),
    [focusedLeaf, sessionMap]
  );

  useEffect(() => {
    if (!activeSession) return;
    const el = tabButtonRefs.current.get(activeSession.id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeSession]);

  const focusPane = useCallback((paneId: string) => {
    setFocusedPaneId(paneId);
    window.setTimeout(() => {
      viewportRefs.current.get(paneId)?.focus();
    }, 15);
  }, []);

  const handleSelectTab = useCallback(
    (sessionId: string) => {
      if (!layoutRoot) {
        const leaf = createLeaf(sessionId);
        setLayoutRoot(leaf);
        setFocusedPaneId(leaf.paneId);
        return;
      }
      const existingPane = findPaneBySession(layoutRoot, sessionId);
      if (existingPane) {
        focusPane(existingPane.paneId);
        return;
      }
      const targetPaneId = focusedLeaf?.paneId ?? visibleLeaves[0]?.paneId;
      if (!targetPaneId) return;
      setLayoutRoot((prev) => (prev ? replacePaneSession(prev, targetPaneId, sessionId) : prev));
      focusPane(targetPaneId);
    },
    [layoutRoot, focusedLeaf, visibleLeaves, focusPane]
  );

  const handleSplitWithExistingSession = useCallback(
    (sessionId: string, direction: SplitDirection = 'horizontal', targetPaneId?: string) => {
      if (!layoutRoot) {
        const leaf = createLeaf(sessionId);
        setLayoutRoot(leaf);
        setFocusedPaneId(leaf.paneId);
        return;
      }
      const existing = findPaneBySession(layoutRoot, sessionId);
      if (existing) {
        focusPane(existing.paneId);
        return;
      }
      if (countLeaves(layoutRoot) >= MAX_VISIBLE_PANES) {
        onToast(`Maximum ${MAX_VISIBLE_PANES} volets scindés simultanés.`);
        return;
      }
      const anchor = targetPaneId ?? focusedLeaf?.paneId ?? visibleLeaves[0]?.paneId;
      if (!anchor) return;
      const { root, newPaneId } = splitPane(layoutRoot, anchor, direction, sessionId);
      setLayoutRoot(root);
      if (newPaneId) {
        focusPane(newPaneId);
      }
    },
    [layoutRoot, focusedLeaf, visibleLeaves, focusPane, onToast]
  );

  const handleCreateTab = useCallback(
    async (options?: { shellPath?: string; title?: string }): Promise<TerminalSessionInfo | null> => {
      if (creating) return null;
      setCreating(true);
      try {
        const created = await api.terminalCreateSession({
          spaceId: space.id,
          shell: options?.shellPath ?? null,
          title: options?.title ?? null,
        });
        setSessions((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
        setLayoutRoot((prev) => {
          if (!prev) {
            const leaf = createLeaf(created.id);
            setFocusedPaneId(leaf.paneId);
            return leaf;
          }
          const target = focusedLeaf?.paneId ?? listLeaves(prev)[0]?.paneId;
          if (!target) {
            const leaf = createLeaf(created.id);
            setFocusedPaneId(leaf.paneId);
            return leaf;
          }
          setFocusedPaneId(target);
          return replacePaneSession(prev, target, created.id);
        });
        return created;
      } catch (err) {
        onToast(String(err));
        return null;
      } finally {
        setCreating(false);
      }
    },
    [creating, space.id, focusedLeaf, onToast]
  );

  // Consume external draft (e.g. from Kanban Ticket -> "Lancer dans l'Étage Terminal")
  useEffect(() => {
    if (!externalDraft || loading) return;
    if (consumedDraftIdRef.current === externalDraft.id) return;
    consumedDraftIdRef.current = externalDraft.id;

    const cleanCmd = stripTrailingNewlines(externalDraft.text);
    const deliver = async () => {
      let target =
        activeSession && activeSession.alive && !activeSession.has_running_child
          ? activeSession
          : sessions.find((s) => s.alive && !s.has_running_child) ?? null;

      if (target) {
        handleSelectTab(target.id);
      } else {
        target = await handleCreateTab({ title: externalDraft.title });
      }
      if (!target) return;

      window.setTimeout(() => {
        const payload = externalDraft.execute ? `${cleanCmd}\n` : cleanCmd;
        const pane = listLeaves(layoutRoot).find((l) => l.sessionId === target!.id);
        if (!externalDraft.execute && pane && viewportRefs.current.has(pane.paneId)) {
          viewportRefs.current.get(pane.paneId)?.pasteText(cleanCmd);
        } else {
          void api.terminalWrite(target!.id, payload).catch((e) => onToast(String(e)));
        }
      }, 120);
    };

    void deliver();
    onConsumeExternalDraft?.();
  }, [
    externalDraft,
    loading,
    activeSession,
    sessions,
    layoutRoot,
    handleSelectTab,
    handleCreateTab,
    onConsumeExternalDraft,
    onToast,
  ]);

  const handleSendInterrupt = useCallback(
    (sessionId: string) => {
      void api
        .terminalWrite(sessionId, '\x03')
        .then(() => onToast('Signal Ctrl+C envoyé'))
        .catch((err) => onToast(String(err)));
    },
    [onToast]
  );

  const handleInsertCdRoot = useCallback(
    (paneId: string, sess: TerminalSessionInfo) => {
      if (!sess.alive) return;
      if (sess.has_running_child) {
        onToast('Arrête la commande en cours ou ouvre un nouvel onglet (+)');
        return;
      }
      const cmd = `cd ${escapePosixShellPath(space.path)}`;
      const handle = viewportRefs.current.get(paneId);
      if (handle) {
        handle.pasteText(cmd);
      } else {
        void api.terminalWrite(sess.id, cmd).catch((e) => onToast(String(e)));
      }
    },
    [space.path, onToast]
  );

  const handleCloseHistoryAndFocus = useCallback(() => {
    setHistoryOpen(false);
    if (focusedLeaf) {
      window.setTimeout(() => {
        viewportRefs.current.get(focusedLeaf.paneId)?.focus();
      }, 10);
    }
  }, [focusedLeaf]);

  const handleInsertHistoryCommand = useCallback(
    (command: string) => {
      if (!activeSession || !activeSession.alive || !focusedLeaf) return;
      const clean = stripTrailingNewlines(command);
      setHistoryOpen(false);
      if (terminalCfg.confirm_multiline_paste && isMultilinePaste(clean)) {
        setPendingPaste({ paneId: focusedLeaf.paneId, text: clean });
        return;
      }
      const handle = viewportRefs.current.get(focusedLeaf.paneId);
      if (handle) {
        handle.pasteText(clean);
      } else {
        void api.terminalWrite(activeSession.id, clean).catch((e) => onToast(String(e)));
      }
    },
    [activeSession, focusedLeaf, terminalCfg.confirm_multiline_paste, onToast]
  );

  const handleRunHistoryCommand = useCallback(
    (command: string) => {
      if (!activeSession || !activeSession.alive || !focusedLeaf) return;
      if (activeSession.has_running_child) {
        onToast('Un processus tourne déjà dans cet onglet — ouvre un nouvel onglet (+)');
        return;
      }
      const clean = stripTrailingNewlines(command);
      setHistoryOpen(false);
      if (terminalCfg.confirm_multiline_paste && isMultilinePaste(clean)) {
        setPendingPaste({ paneId: focusedLeaf.paneId, text: `${clean}\r` });
        return;
      }
      void api
        .terminalWrite(activeSession.id, `${clean}\r`)
        .then(() => {
          viewportRefs.current.get(focusedLeaf.paneId)?.focus();
        })
        .catch((e) => onToast(String(e)));
    },
    [activeSession, focusedLeaf, terminalCfg.confirm_multiline_paste, onToast]
  );

  const handleSplitNewSession = useCallback(
    async (direction: SplitDirection, targetPaneId?: string, shellPath?: string) => {
      if (creating) return;
      if (layoutRoot && countLeaves(layoutRoot) >= MAX_VISIBLE_PANES) {
        onToast(`Maximum ${MAX_VISIBLE_PANES} volets scindés simultanés.`);
        return;
      }
      setCreating(true);
      try {
        const created = await api.terminalCreateSession({
          spaceId: space.id,
          shell: shellPath ?? null,
        });
        setSessions((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
        setLayoutRoot((prev) => {
          if (!prev) {
            const leaf = createLeaf(created.id);
            setFocusedPaneId(leaf.paneId);
            return leaf;
          }
          const anchor = targetPaneId ?? focusedLeaf?.paneId ?? listLeaves(prev)[0]?.paneId;
          if (!anchor) {
            const leaf = createLeaf(created.id);
            setFocusedPaneId(leaf.paneId);
            return leaf;
          }
          const { root, newPaneId } = splitPane(prev, anchor, direction, created.id);
          if (newPaneId) {
            setFocusedPaneId(newPaneId);
          }
          return root;
        });
      } catch (err) {
        onToast(String(err));
      } finally {
        setCreating(false);
      }
    },
    [creating, layoutRoot, space.id, focusedLeaf, onToast]
  );

  const handleUnpinPaneFromSplit = useCallback((paneId: string) => {
    setLayoutRoot((prev) => {
      if (!prev || countLeaves(prev) <= 1) return prev;
      const next = removePane(prev, paneId);
      if (next) {
        const nextFocus = listLeaves(next)[0]?.paneId ?? null;
        setFocusedPaneId((curr) => (curr === paneId ? nextFocus : curr));
      }
      return next;
    });
  }, []);

  const handleCollapseToSinglePane = useCallback(
    (paneId?: string) => {
      const target = findPaneById(layoutRoot, paneId ?? focusedLeaf?.paneId ?? '');
      if (!target) return;
      const single = createLeaf(target.sessionId);
      setLayoutRoot(single);
      focusPane(single.paneId);
    },
    [layoutRoot, focusedLeaf, focusPane]
  );

  const handleCyclePane = useCallback(
    (delta: 1 | -1) => {
      const nextId = getAdjacentPaneId(layoutRoot, focusedLeaf?.paneId ?? null, delta);
      if (nextId) focusPane(nextId);
    },
    [layoutRoot, focusedLeaf, focusPane]
  );

  const handleResizeSplit = useCallback((splitId: string, ratio: number) => {
    setLayoutRoot((prev) => (prev ? updateSplitRatio(prev, splitId, ratio) : prev));
  }, []);

  const performCloseSession = useCallback(
    async (sessionId: string) => {
      try {
        await api.terminalCloseSession(sessionId);
        setSessions((prev) => {
          const next = prev.filter((s) => s.id !== sessionId);
          reconcileLayout(next);
          return next;
        });
      } catch (err) {
        onToast(String(err));
      }
    },
    [onToast, reconcileLayout]
  );

  const requestCloseSession = useCallback(
    async (session: TerminalSessionInfo) => {
      let latest = session;
      try {
        const currentList = await api.terminalListSessions(space.id);
        setSessions(currentList);
        latest = currentList.find((s) => s.id === session.id) ?? session;
      } catch {
        // Fallback to cached info
      }
      if (latest.alive && latest.has_running_child) {
        setPendingCloseSession(latest);
        return;
      }
      void performCloseSession(latest.id);
    },
    [space.id, performCloseSession]
  );

  const handleRestartSession = useCallback(
    async (session: TerminalSessionInfo, paneId: string) => {
      try {
        await api.terminalCloseSession(session.id);
        const created = await api.terminalCreateSession({
          spaceId: space.id,
          shell: session.shell || null,
          title: session.title,
        });
        setSessions((prev) => [...prev.filter((s) => s.id !== session.id), created]);
        setLayoutRoot((prev) => {
          if (!prev) {
            const leaf = createLeaf(created.id);
            setFocusedPaneId(leaf.paneId);
            return leaf;
          }
          return replacePaneSession(prev, paneId, created.id);
        });
        focusPane(paneId);
      } catch (err) {
        onToast(String(err));
      }
    },
    [space.id, focusPane, onToast]
  );

  const commitRename = useCallback(
    async (sessionId: string) => {
      const trimmed = renameDraft.trim();
      setRenamingId(null);
      if (!trimmed) return;
      try {
        const updated = await api.terminalRenameSession(sessionId, trimmed);
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      } catch (err) {
        onToast(String(err));
      }
    },
    [renameDraft, onToast]
  );

  const shellLabel = useMemo(() => {
    if (!activeSession?.shell) return 'shell';
    const parts = activeSession.shell.split(/[\\/]/);
    return parts[parts.length - 1] || 'shell';
  }, [activeSession?.shell]);

  const openTerminalTabContextMenu = (
    e: React.MouseEvent,
    sess: TerminalSessionInfo,
    paneIdForSplit?: string
  ) => {
    const canPullIntoSplit =
      !visibleSessionIds.has(sess.id) && visiblePaneCount < MAX_VISIBLE_PANES;
    const canSplitNew = !creating && visiblePaneCount < MAX_VISIBLE_PANES;
    const paneForSession =
      paneIdForSplit ?? (layoutRoot ? findPaneBySession(layoutRoot, sess.id)?.paneId : undefined);
    const otherSessions = sessions.filter((s) => s.id !== sess.id);

    const shellSubItems: ContextMenuItem[] = availableShells.map((sh) => ({
      type: 'item',
      id: `new-shell-${sh.path}`,
      label: sh.name,
      hint: sh.is_default ? 'défaut' : undefined,
      icon: <TerminalIcon className="w-3.5 h-3.5" aria-hidden="true" />,
      onSelect: () => void handleCreateTab({ shellPath: sh.path }),
    }));

    const items: ContextMenuItem[] = [
      {
        type: 'label',
        label: sess.title,
        icon: <TerminalIcon className="w-3 h-3" aria-hidden="true" />,
      },
      {
        type: 'item',
        id: 'rename',
        label: "Renommer l'onglet",
        icon: <Pencil className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => {
          setRenamingId(sess.id);
          setRenameDraft(sess.title);
        },
      },
      {
        type: 'item',
        id: 'new-tab',
        label: 'Nouvel onglet terminal',
        icon: <Plus className="w-3.5 h-3.5" aria-hidden="true" />,
        shortcut: '⌘T',
        disabled: creating,
        onSelect: () => void handleCreateTab({ shellPath: sess.shell || undefined }),
      },
      ...(shellSubItems.length > 0
        ? [
            {
              type: 'submenu' as const,
              id: 'new-tab-shell',
              label: 'Nouvel onglet avec…',
              icon: <TerminalIcon className="w-3.5 h-3.5" aria-hidden="true" />,
              items: shellSubItems,
            },
          ]
        : []),
      { type: 'separator' },
      ...(canPullIntoSplit
        ? [
            {
              type: 'item' as const,
              id: 'pull-split-h',
              label: 'Ouvrir côte à côte (droite)',
              icon: <Columns2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => handleSplitWithExistingSession(sess.id, 'horizontal'),
            },
            {
              type: 'item' as const,
              id: 'pull-split-v',
              label: 'Ouvrir en dessous (empilé)',
              icon: <Rows2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => handleSplitWithExistingSession(sess.id, 'vertical'),
            },
          ]
        : canSplitNew
          ? [
              {
                type: 'item' as const,
                id: 'split-new-h',
                label: 'Scinder à droite (nouveau)',
                icon: <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />,
                shortcut: '⌘D',
                onSelect: () => void handleSplitNewSession('horizontal', paneForSession),
              },
              {
                type: 'item' as const,
                id: 'split-new-v',
                label: 'Scinder en bas (nouveau)',
                icon: <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />,
                shortcut: '⌘⇧D',
                onSelect: () => void handleSplitNewSession('vertical', paneForSession),
              },
            ]
          : []),
      ...(visiblePaneCount > 1 && paneForSession
        ? [
            {
              type: 'item' as const,
              id: 'maximize-pane',
              label: 'Afficher ce volet en plein écran',
              icon: <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => handleCollapseToSinglePane(paneForSession),
            },
            {
              type: 'item' as const,
              id: 'unpin-pane',
              label: 'Retirer de la vue scindée',
              icon: <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => handleUnpinPaneFromSplit(paneForSession),
            },
          ]
        : []),
      { type: 'separator' },
      ...(sess.alive && sess.has_running_child
        ? [
            {
              type: 'item' as const,
              id: 'stop-cmd',
              label: 'Arrêter la commande en cours',
              icon: <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />,
              shortcut: 'Ctrl+C',
              tone: 'warning' as const,
              onSelect: () => handleSendInterrupt(sess.id),
            },
          ]
        : !sess.alive && paneForSession
          ? [
              {
                type: 'item' as const,
                id: 'restart',
                label: 'Relancer la session',
                icon: <RotateCw className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                onSelect: () => void handleRestartSession(sess, paneForSession),
              },
            ]
          : []),
      ...(sess.alive
        ? [
            {
              type: 'item' as const,
              id: 'return-root',
              label: 'Revenir à la racine du projet',
              icon: <FolderRoot className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                void api
                  .terminalReturnToRoot(sess.id)
                  .then(() => onToast('Retour à la racine du projet'))
                  .catch((err) => onToast(String(err)));
              },
            },
          ]
        : []),
      ...(paneForSession
        ? [
            {
              type: 'item' as const,
              id: 'clear',
              label: "Effacer l'affichage",
              icon: <Eraser className="w-3.5 h-3.5" aria-hidden="true" />,
              shortcut: '⌘K',
              onSelect: () => viewportRefs.current.get(paneForSession)?.clear(),
            },
          ]
        : []),
      { type: 'separator' },
      {
        type: 'item',
        id: 'close-tab',
        label: "Fermer l'onglet",
        icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
        shortcut: '⌘W',
        tone: 'danger',
        onSelect: () => void requestCloseSession(sess),
      },
      ...(otherSessions.length > 0
        ? [
            {
              type: 'item' as const,
              id: 'close-others',
              label: `Fermer les ${otherSessions.length} autre(s) onglet(s)`,
              icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
              tone: 'danger' as const,
              onSelect: () => {
                for (const other of otherSessions) {
                  void performCloseSession(other.id);
                }
              },
            },
          ]
        : []),
    ];

    openContextMenu(e, items, { ariaLabel: `Actions pour l'onglet ${sess.title}` });
  };

  const renderLeafPane = (leaf: SplitLeaf) => {
    const sess = sessionMap.get(leaf.sessionId);
    if (!sess) return null;
    const isFocused = focusedLeaf?.paneId === leaf.paneId;
    const isSplit = visiblePaneCount > 1;

    return (
      <div
        key={leaf.paneId}
        className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative"
        style={{
          boxShadow: isSplit && isFocused ? 'inset 0 2px 0 0 var(--accent)' : undefined,
        }}
      >
        {isSplit && (
          <div
            onMouseDown={() => focusPane(leaf.paneId)}
            onContextMenu={(e) => openTerminalTabContextMenu(e, sess, leaf.paneId)}
            className={`h-7 px-2 border-b flex items-center justify-between gap-1.5 shrink-0 select-none text-[11px] transition-colors ${
              isFocused ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-muted)]'
            }`}
            style={{
              backgroundColor: isFocused ? 'var(--bg-elevated)' : 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  !sess.alive
                    ? 'bg-[var(--text-muted)]/50'
                    : sess.has_running_child
                      ? 'bg-[var(--status-success)] animate-pulse'
                      : isFocused
                        ? 'bg-[var(--accent)]'
                        : 'bg-[var(--accent)]/50'
                }`}
              />
              <span className="truncate">{sess.title}</span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                disabled={creating || visiblePaneCount >= MAX_VISIBLE_PANES}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleSplitNewSession('horizontal', leaf.paneId);
                }}
                title="Scinder ce volet à droite (⌘D)"
                aria-label={`Scinder ${sess.title} à droite`}
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
              >
                <Columns2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={creating || visiblePaneCount >= MAX_VISIBLE_PANES}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleSplitNewSession('vertical', leaf.paneId);
                }}
                title="Scinder ce volet en bas (⌘⇧D)"
                aria-label={`Scinder ${sess.title} en bas`}
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
              >
                <Rows2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCollapseToSinglePane(leaf.paneId);
                }}
                title="Afficher ce volet en plein écran (conserve les autres onglets)"
                aria-label={`Maximiser ${sess.title}`}
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleUnpinPaneFromSplit(leaf.paneId);
                }}
                title="Retirer ce volet de la vue scindée (l'onglet reste ouvert)"
                aria-label={`Retirer ${sess.title} de la vue scindée`}
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Minimize2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void requestCloseSession(sess);
                }}
                title="Fermer cette session terminal (⌘W)"
                aria-label={`Fermer ${sess.title}`}
                className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <TerminalViewport
          key={`${leaf.paneId}:${sess.id}`}
          ref={(handle) => {
            if (handle) viewportRefs.current.set(leaf.paneId, handle);
            else viewportRefs.current.delete(leaf.paneId);
          }}
          sessionId={sess.id}
          isDark={isDark}
          themePreset={effectivePreset}
          fontSize={terminalCfg.font_size}
          confirmMultilinePaste={terminalCfg.confirm_multiline_paste}
          bridgeMode={bridgeMode}
          autoFocus={isFocused && !isBottomDock}
          onFocus={() => setFocusedPaneId(leaf.paneId)}
          onRequestNewTab={() => void handleCreateTab()}
          onRequestCloseTab={() => void requestCloseSession(sess)}
          onRequestToggleHistory={() => setHistoryOpen((v) => !v)}
          onRequestSplit={(dir) => void handleSplitNewSession(dir, leaf.paneId)}
          onRequestCyclePane={handleCyclePane}
          onRequestMultilinePaste={(text) => setPendingPaste({ paneId: leaf.paneId, text })}
          onToast={onToast}
        />

        {!sess.alive && (
          <div
            className="px-3 py-1.5 border-t flex items-center justify-between gap-2 text-xs shrink-0"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="text-[var(--text-secondary)] truncate">
              Session terminée
              {sess.exit_code !== null ? ` (code ${sess.exit_code})` : ''}.
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleRestartSession(sess, leaf.paneId)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                <RotateCw className="w-3 h-3" aria-hidden="true" />
                Relancer
              </button>
              <button
                type="button"
                onClick={() => void performCloseSession(sess.id)}
                className="px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Fermer
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderSplitNode = (node: SplitNode): React.ReactNode => {
    if (node.type === 'leaf') {
      return renderLeafPane(node);
    }
    return (
      <SplitBranchView
        key={node.id}
        node={node}
        renderNode={renderSplitNode}
        onResizeSplit={handleResizeSplit}
      />
    );
  };

  const pasteLineCount = pendingPaste ? countPasteLines(pendingPaste.text) : 0;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Clean Single-Row Terminal Tab Strip & Shell Picker */}
      <div
        className="h-9 px-2.5 border-b flex items-center justify-between gap-2 shrink-0 select-none"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Left: Optional Étage badge + Tabs + [+ | ▾ bash/zsh picker] */}
        <div className="flex items-center gap-1 min-w-0 flex-1">
          {isBottomDock && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 mr-1 rounded-md text-[10.5px] font-semibold shrink-0"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <TerminalIcon className="w-3 h-3" aria-hidden="true" />
              <span>Étage</span>
            </span>
          )}

          <div
            role="tablist"
            aria-label={`Sessions de terminal pour ${space.name}`}
            className="flex items-center gap-0.5 overflow-x-auto rail-scroll min-w-0"
          >
            {sessions.map((sess) => {
              const selected = activeSession?.id === sess.id;
              const isVisibleInSplit = visiblePaneCount > 1 && visibleSessionIds.has(sess.id);
              const canPullIntoSplit =
                !visibleSessionIds.has(sess.id) && visiblePaneCount < MAX_VISIBLE_PANES;
              const isRenaming = renamingId === sess.id;

              return (
                <div
                  key={sess.id}
                  onContextMenu={(e) => openTerminalTabContextMenu(e, sess)}
                  className={`nooki-tab group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs shrink-0 transition-colors ${
                    selected
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                      : isVisibleInSplit
                        ? 'bg-[var(--accent-soft)]/60 text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/60 hover:text-[var(--text-primary)]'
                  }`}
                  aria-selected={selected}
                >
                  {isRenaming ? (
                    <input
                      type="text"
                      value={renameDraft}
                      autoFocus
                      maxLength={48}
                      aria-label="Renommer l'onglet terminal"
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => void commitRename(sess.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitRename(sess.id);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setRenamingId(null);
                        }
                      }}
                      className="w-28 px-1 py-0.5 rounded bg-[var(--bg-canvas)] border text-xs outline-none"
                      style={{ borderColor: 'var(--accent)' }}
                    />
                  ) : (
                    <button
                      ref={(el) => {
                        if (el) tabButtonRefs.current.set(sess.id, el);
                        else tabButtonRefs.current.delete(sess.id);
                      }}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={(e) => {
                        if (e.altKey && canPullIntoSplit) {
                          handleSplitWithExistingSession(sess.id, 'horizontal');
                        } else {
                          handleSelectTab(sess.id);
                        }
                      }}
                      onDoubleClick={() => {
                        setRenamingId(sess.id);
                        setRenameDraft(sess.title);
                      }}
                      onKeyDown={(e) => {
                        const idx = sessions.findIndex((s) => s.id === sess.id);
                        if (e.key === 'ArrowRight' && sessions.length > 1) {
                          e.preventDefault();
                          const next = sessions[(idx + 1) % sessions.length];
                          handleSelectTab(next.id);
                          tabButtonRefs.current.get(next.id)?.focus();
                        } else if (e.key === 'ArrowLeft' && sessions.length > 1) {
                          e.preventDefault();
                          const prev = sessions[(idx - 1 + sessions.length) % sessions.length];
                          handleSelectTab(prev.id);
                          tabButtonRefs.current.get(prev.id)?.focus();
                        }
                      }}
                      title={
                        canPullIntoSplit
                          ? `${sess.title} — Double-clic : renommer · ⌥+clic : ouvrir en vue scindée`
                          : `${sess.title} — Double-cliquer pour renommer`
                      }
                      className="inline-flex items-center gap-1.5 cursor-pointer max-w-[160px]"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          !sess.alive
                            ? 'bg-[var(--text-muted)]/50'
                            : sess.has_running_child
                              ? 'bg-[var(--status-success)] animate-pulse'
                              : 'bg-[var(--accent)]/75'
                        }`}
                      />
                      <span className="truncate">{sess.title}</span>
                    </button>
                  )}

                  {canPullIntoSplit && !isRenaming && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSplitWithExistingSession(sess.id, 'horizontal');
                      }}
                      title="Ouvrir cet onglet côte à côte en vue scindée"
                      aria-label={`Ouvrir ${sess.title} en vue scindée`}
                      className="w-4 h-4 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Columns2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void requestCloseSession(sess);
                    }}
                    title="Fermer l'onglet (⌘W)"
                    aria-label={`Fermer ${sess.title}`}
                    className="w-4 h-4 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* [+ | ▾] Split Button: + opens default shell, ▾ lets you pick zsh / bash / fish directly */}
          <div ref={shellPickerRef} className="relative inline-flex items-center shrink-0">
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateTab()}
              title="Nouvel onglet terminal (⌘T)"
              aria-label="Nouvel onglet terminal"
              className="h-7 px-1.5 rounded-l-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {availableShells.length > 0 && (
              <button
                type="button"
                disabled={creating}
                aria-expanded={shellMenuOpen}
                aria-haspopup="menu"
                onClick={() => setShellMenuOpen((v) => !v)}
                title="Choisir le shell à ouvrir (zsh, bash, fish…)"
                aria-label="Choisir le shell à ouvrir"
                className="h-7 px-1 rounded-r-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <ChevronDown className="w-3 h-3" aria-hidden="true" />
              </button>
            )}

            {shellMenuOpen && (
              <div
                role="menu"
                aria-label="Ouvrir un terminal avec un shell spécifique"
                className="absolute left-0 top-8 z-40 w-56 rounded-xl border p-1.5 shadow-xl text-xs"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Nouvel onglet avec…
                </div>
                {availableShells.map((sh) => {
                  const isCurrentPref =
                    terminalCfg.shell === sh.path || (!terminalCfg.shell && sh.is_default);
                  return (
                    <button
                      key={sh.path}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShellMenuOpen(false);
                        void handleCreateTab({ shellPath: sh.path });
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="min-w-0">
                        <span className="font-mono font-semibold text-[var(--text-primary)] block">
                          {sh.name}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)] truncate block">
                          {sh.path}
                        </span>
                      </span>
                      {isCurrentPref && (
                        <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Minimal, practical terminal controls */}
        <div className="flex items-center gap-1 shrink-0 text-[11px] text-[var(--text-muted)]">
          {activeSession && (
            <>
              {activeSession.alive && activeSession.has_running_child && (
                <button
                  type="button"
                  onClick={() => handleSendInterrupt(activeSession.id)}
                  title="Arrêter la commande en cours (Ctrl+C)"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-semibold text-[var(--status-warning)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--status-warning) 36%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
                  }}
                >
                  <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              )}

              <button
                type="button"
                disabled={creating || visiblePaneCount >= MAX_VISIBLE_PANES}
                onClick={() => void handleSplitNewSession('horizontal')}
                title="Scinder à droite — nouveau terminal côte à côte (⌘D)"
                aria-label="Scinder à droite"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={creating || visiblePaneCount >= MAX_VISIBLE_PANES}
                onClick={() => void handleSplitNewSession('vertical')}
                title="Scinder en bas — nouveau terminal empilé (⌘⇧D)"
                aria-label="Scinder en bas"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              {visiblePaneCount > 1 && (
                <button
                  type="button"
                  onClick={() => handleCollapseToSinglePane()}
                  title="Revenir en vue simple sur le volet actif (conserve les onglets)"
                  aria-label="Revenir en vue simple"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden md:inline">{visiblePaneCount} volets</span>
                </button>
              )}

              <div
                className="w-px h-4 mx-0.5"
                style={{ backgroundColor: 'var(--border-subtle)' }}
                aria-hidden="true"
              />

              <button
                type="button"
                disabled={!activeSession.alive || activeSession.has_running_child}
                onClick={() => {
                  if (focusedLeaf) {
                    handleInsertCdRoot(focusedLeaf.paneId, activeSession);
                  }
                }}
                title={`Insérer cd vers la racine du projet (${space.path})`}
                aria-label="Insérer cd vers la racine du projet"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-40"
              >
                <FolderRoot className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <div ref={historyPickerRef} className="relative inline-flex items-center">
                <button
                  type="button"
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen((v) => !v)}
                  title={`Historique des commandes de ${space.name} (⌘Y)`}
                  aria-label="Historique des commandes du projet"
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg transition-colors cursor-pointer ${
                    historyOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Historique</span>
                </button>

                {historyOpen && (
                  <TerminalHistoryPopover
                    spaceId={space.id}
                    spaceName={space.name}
                    canInsert={Boolean(activeSession.alive)}
                    canRunDirectly={Boolean(
                      activeSession.alive && !activeSession.has_running_child
                    )}
                    onInsertCommand={handleInsertHistoryCommand}
                    onRunCommand={handleRunHistoryCommand}
                    onClose={handleCloseHistoryAndFocus}
                    onToast={onToast}
                  />
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (focusedLeaf) viewportRefs.current.get(focusedLeaf.paneId)?.openSearch();
                }}
                title="Rechercher dans le volet actif (⌘F)"
                aria-label="Rechercher dans le terminal"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (focusedLeaf) viewportRefs.current.get(focusedLeaf.paneId)?.clear();
                }}
                title="Effacer l'affichage du volet actif (⌘K)"
                aria-label="Effacer le terminal"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              {!isBottomDock && (
                <span
                  title="Terminal isolé : ni l'IA, ni MCP, ni le Markdown ne peuvent piloter ce shell. Aucun secret Nooki n'est injecté dans l'environnement."
                  className="hidden lg:inline-flex items-center gap-1 px-2 py-1 ml-0.5 rounded-md border font-mono text-[10.5px]"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <ShieldCheck
                    className="w-3 h-3 text-[var(--status-success)]"
                    aria-hidden="true"
                  />
                  <span>{shellLabel}</span>
                </span>
              )}
            </>
          )}

          {isBottomDock && onCloseDock && (
            <button
              type="button"
              onClick={onCloseDock}
              title="Masquer l'Étage Terminal (⌃`) — tes processus continuent en arrière-plan"
              aria-label="Masquer l'Étage Terminal"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer ml-0.5"
            >
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Pure Native PTY Canvas */}
      {loading && sessions.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
          Ouverture du terminal dans {space.name}…
        </div>
      ) : layoutRoot && visiblePaneCount > 0 ? (
        <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
          {renderSplitNode(layoutRoot)}
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent)',
            }}
          >
            <TerminalIcon className="w-6 h-6" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">Aucun terminal ouvert pour {space.name}</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm">
              Ouvre un shell natif ({availableShells.map((s) => s.name).slice(0, 3).join(', ') || 'zsh / bash'}) directement dans le dossier du projet.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {availableShells.length > 0 ? (
              availableShells.slice(0, 3).map((sh) => (
                <button
                  key={sh.path}
                  type="button"
                  disabled={creating}
                  onClick={() => void handleCreateTab({ shellPath: sh.path })}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-mono font-semibold cursor-pointer disabled:opacity-50 ${
                    sh.is_default ? 'text-white' : 'border text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                  style={
                    sh.is_default
                      ? { backgroundColor: 'var(--accent-strong)' }
                      : { borderColor: 'var(--border-strong)' }
                  }
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{sh.name}</span>
                </button>
              ))
            ) : (
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateTab()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Ouvrir un terminal
              </button>
            )}
          </div>
        </div>
      )}

      {/* Multi-line paste confirmation */}
      <Modal
        open={pendingPaste !== null}
        onClose={() => {
          const targetPane = pendingPaste?.paneId;
          setPendingPaste(null);
          if (targetPane) viewportRefs.current.get(targetPane)?.focus();
        }}
        title="Confirmer le collage multi-lignes"
        maxWidthClass="w-[560px]"
      >
        <div className="p-5 space-y-4 text-xs">
          <div
            className="flex items-start gap-2.5 p-3 rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <AlertTriangle
              className="w-4 h-4 text-[var(--status-warning)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="text-[var(--text-secondary)] leading-relaxed">
              Le texte copié contient{' '}
              <strong className="text-[var(--text-primary)]">
                {pasteLineCount} ligne{pasteLineCount > 1 ? 's' : ''}
              </strong>{' '}
              avec un ou plusieurs retours à la ligne, ce qui peut exécuter immédiatement des
              commandes dans le shell.
            </div>
          </div>

          <pre
            className="max-h-56 overflow-auto scroller p-3 rounded-xl border font-mono text-[11.5px] whitespace-pre-wrap break-all"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {pendingPaste?.text ?? ''}
          </pre>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                const targetPane = pendingPaste?.paneId;
                setPendingPaste(null);
                if (targetPane) viewportRefs.current.get(targetPane)?.focus();
              }}
              className="px-3.5 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] font-medium cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              Annuler
            </button>
            {pendingPaste && (
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const targetPane = pendingPaste.paneId;
                  const safeText = stripTrailingNewlines(pendingPaste.text);
                  setPendingPaste(null);
                  viewportRefs.current.get(targetPane)?.pasteText(safeText);
                }}
                className="px-3.5 py-2 rounded-xl border font-medium hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{
                  borderColor: 'var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                Coller sans lancer
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const targetPane = pendingPaste?.paneId;
                const raw = pendingPaste?.text ?? '';
                setPendingPaste(null);
                if (targetPane) viewportRefs.current.get(targetPane)?.pasteText(raw);
              }}
              className="px-3.5 py-2 rounded-xl font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              Coller tel quel
            </button>
          </div>
        </div>
      </Modal>

      {/* Confirm closing a tab with a running foreground process */}
      <Modal
        open={pendingCloseSession !== null}
        onClose={() => setPendingCloseSession(null)}
        title="Processus actif dans ce terminal"
        maxWidthClass="w-[460px]"
      >
        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="w-4 h-4 text-[var(--status-warning)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p className="text-[var(--text-secondary)] leading-relaxed">
              Une commande est encore en cours d&apos;exécution dans l&apos;onglet{' '}
              <strong className="text-[var(--text-primary)]">
                « {pendingCloseSession?.title} »
              </strong>
              . Fermer cet onglet enverra un signal d&apos;arrêt propre à son groupe de processus.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              autoFocus
              onClick={() => setPendingCloseSession(null)}
              className="px-3.5 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] font-medium cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => {
                const target = pendingCloseSession;
                setPendingCloseSession(null);
                if (target) {
                  void performCloseSession(target.id);
                }
              }}
              className="px-3.5 py-2 rounded-xl font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--status-danger)' }}
            >
              Arrêter et fermer
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
