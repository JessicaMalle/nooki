import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GripVertical,
  History,
  Link2,
  Pencil,
  Pin,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react';
import { NookiEditor } from '@/components/editor/NookiEditor';
import { TasksWorkspace } from '@/components/tasks/TasksWorkspace';
import { Modal } from '@/components/ui/Modal';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useActiveDrag, useDraggable, useDropTarget } from '@/context/DragDropContext';
import { writeClipboardText } from '@/lib/clipboard';
import { buildMovedNoteRelPath, canDropGrimoireNode, type DragPayload } from '@/lib/dragDrop';
import { api } from '@/lib/tauri';
import type {
  BacklinkItem,
  EditorViewMode,
  FileTreeNode,
  GitCommitItem,
  GrimoireCard,
  NoteIndexItem,
  SpaceEntry,
  VaultConflictChoice,
  VaultConflictFile,
} from '@/types';

interface GrimoireWorkspaceProps {
  space: SpaceEntry;
  allSpaces: SpaceEntry[];
  initialRelPath?: string | null;
  refreshSignal: number;
  isDetached?: boolean;
  onDetach?: () => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

function firstFile(nodes: FileTreeNode[]): string | null {
  for (const n of nodes) {
    if (!n.isDir) return n.path;
    const sub = firstFile(n.children);
    if (sub) return sub;
  }
  return null;
}

// ── Grimoire Draggable/Droppable Tree Subcomponents ───────────────────────────

function GrimoireFolderRow({
  grimoireId,
  node,
  depth,
  isClosed,
  onToggleCollapse,
  onExpandFolder,
  onRename,
  onContextMenu,
  onMoveNodeIntoFolder,
  children,
}: {
  grimoireId: string;
  node: FileTreeNode;
  depth: number;
  isClosed: boolean;
  onToggleCollapse: () => void;
  onExpandFolder: () => void;
  onRename: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onMoveNodeIntoFolder: (srcPath: string, isDir: boolean, targetDir: string) => void;
  children?: React.ReactNode;
}) {
  const payload = useMemo<DragPayload>(
    () => ({
      kind: 'grimoire_node',
      grimoireId,
      path: node.path,
      name: node.name,
      isDir: true,
    }),
    [grimoireId, node.path, node.name]
  );

  const { isDragging, dragHandlers } = useDraggable(payload, { allowFromInteractive: true });

  const { ref: dropRef, isOver, isValidTarget } = useDropTarget({
    id: `grim:${grimoireId}:dir:${node.path}`,
    mode: 'container',
    priority: 6,
    accepts: (p) =>
      p.kind === 'grimoire_node' &&
      p.grimoireId === grimoireId &&
      canDropGrimoireNode(p.path, p.isDir, node.path),
    getLabel: () => `📂 Déplacer dans « ${node.name} »`,
    onHoverExpand: isClosed ? onExpandFolder : undefined,
    onDrop: (p) => {
      if (p.kind === 'grimoire_node') {
        onMoveNodeIntoFolder(p.path, p.isDir, node.path);
      }
    },
  });

  return (
    <div>
      <div
        ref={dropRef}
        {...dragHandlers}
        onContextMenu={onContextMenu}
        data-testid={`grim-folder-${node.path}`}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={`group flex items-center gap-1 py-1 pr-1.5 rounded-lg text-xs transition-colors select-none ${
          isDragging ? 'dnd-source-active' : ''
        } ${
          isOver
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)] font-medium'
            : isValidTarget
              ? 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
        }`}
      >
        <GripVertical
          className="w-3 h-3 shrink-0 text-[var(--text-muted)] opacity-0 group-hover:opacity-65 transition-opacity pointer-events-none"
          aria-hidden="true"
        />
        <button
          type="button"
          data-drag-allow
          onClick={onToggleCollapse}
          className="flex-1 flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
        >
          {isClosed ? (
            <ChevronRight className="w-3 h-3 shrink-0" />
          ) : (
            <ChevronDown className="w-3 h-3 shrink-0" />
          )}
          <Folder className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="truncate">{node.name}</span>
        </button>
        <button
          type="button"
          onClick={onRename}
          title="Renommer ou déplacer ce dossier"
          aria-label={`Renommer le dossier ${node.name}`}
          className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>
      {!isClosed && children}
    </div>
  );
}

function GrimoireNoteRow({
  grimoireId,
  node,
  depth,
  active,
  pinned,
  onOpen,
  onTogglePin,
  onRename,
  onDelete,
  onContextMenu,
}: {
  grimoireId: string;
  node: FileTreeNode;
  depth: number;
  active: boolean;
  pinned: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
  onRename: () => void;
  onDelete: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const payload = useMemo<DragPayload>(
    () => ({
      kind: 'grimoire_node',
      grimoireId,
      path: node.path,
      name: node.name,
      isDir: false,
    }),
    [grimoireId, node.path, node.name]
  );

  const { isDragging, dragHandlers } = useDraggable(payload, { allowFromInteractive: true });

  return (
    <div
      {...dragHandlers}
      onContextMenu={onContextMenu}
      data-testid={`grim-note-${node.path}`}
      style={{ paddingLeft: `${10 + depth * 12}px` }}
      className={`group flex items-center gap-1 py-1.5 pr-1.5 rounded-lg text-xs transition-colors select-none ${
        isDragging ? 'dnd-source-active' : ''
      } ${
        active
          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
      }`}
    >
      <GripVertical
        className="w-3 h-3 shrink-0 text-[var(--text-muted)] opacity-0 group-hover:opacity-65 transition-opacity pointer-events-none"
        aria-hidden="true"
      />
      <button
        type="button"
        data-drag-allow
        onClick={onOpen}
        className="flex-1 flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
      >
        <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
        <span className="truncate">{node.name.replace(/\.md$/i, '')}</span>
      </button>
      <button
        type="button"
        onClick={onTogglePin}
        title={pinned ? 'Désépingler' : 'Épingler'}
        className={`p-0.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
          pinned
            ? 'text-[var(--accent)]'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 text-[var(--text-muted)]'
        }`}
      >
        <Pin className="w-3 h-3" />
      </button>
      <button
        type="button"
        onClick={onRename}
        title="Renommer ou déplacer"
        aria-label={`Renommer ${node.name}`}
        className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
      >
        <Pencil className="w-3 h-3" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Supprimer"
        className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--status-danger)] cursor-pointer"
      >
        <Trash2 className="w-3 h-3" />
      </button>
    </div>
  );
}

function GrimoireDropBanner({
  id,
  testId,
  grimoireId,
  label,
  dropLabel,
  accepts,
  onDropNode,
}: {
  id: string;
  testId: string;
  grimoireId: string;
  label: string;
  dropLabel: string;
  accepts: (p: Extract<DragPayload, { kind: 'grimoire_node' }>) => boolean;
  onDropNode: (p: Extract<DragPayload, { kind: 'grimoire_node' }>) => void;
}) {
  const { ref, isOver } = useDropTarget({
    id,
    mode: 'container',
    priority: 8,
    accepts: (p) => p.kind === 'grimoire_node' && p.grimoireId === grimoireId && accepts(p),
    getLabel: () => dropLabel,
    onDrop: (p) => {
      if (p.kind === 'grimoire_node') onDropNode(p);
    },
  });

  return (
    <div
      ref={ref}
      data-testid={testId}
      className={`mb-1.5 px-2.5 py-2 rounded-xl border border-dashed text-[11px] font-medium text-center transition-all ${
        isOver
          ? 'dnd-drop-zone-active text-[var(--accent)]'
          : 'dnd-drop-zone-ready text-[var(--text-muted)]'
      }`}
    >
      {isOver ? dropLabel : label}
    </div>
  );
}

export function GrimoireWorkspace({
  space,
  allSpaces,
  initialRelPath,
  refreshSignal,
  isDetached,
  onDetach,
  onConfigChanged,
  onToast,
}: GrimoireWorkspaceProps) {
  const [card, setCard] = useState<GrimoireCard | null>(null);
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [notesIndex, setNotesIndex] = useState<NoteIndexItem[]>([]);
  const [centerTab, setCenterTab] = useState<'editor' | 'tasks'>('editor');
  const [activePath, setActivePath] = useState<string | null>(initialRelPath ?? null);
  const [content, setContent] = useState('');
  const [docVersion, setDocVersion] = useState(0);
  const [editorMode, setEditorMode] = useState<EditorViewMode>('wysiwyg');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [rightPanel, setRightPanel] = useState<'none' | 'backlinks' | 'history'>('none');
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);
  const [historyItems, setHistoryItems] = useState<GitCommitItem[]>([]);

  const [syncing, setSyncing] = useState(false);
  const [conflicts, setConflicts] = useState<VaultConflictFile[]>([]);
  const [conflictChoices, setConflictChoices] = useState<Record<string, VaultConflictChoice>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newItemModal, setNewItemModal] = useState<'note' | 'folder' | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [renameNode, setRenameNode] = useState<{ path: string; isDir: boolean } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  const saveTimerRef = useRef<number | null>(null);

  const loadGrimoire = useCallback(async () => {
    try {
      const [cards, fileTree, index] = await Promise.all([
        api.listGrimoireCards(),
        api.listNoteTree(space.id),
        api.indexGrimoireNotes(space.id),
      ]);
      const found = cards.find((c) => c.id === space.id) ?? null;
      setCard(found);
      setTree(fileTree);
      setNotesIndex(index);
      setActivePath((prev) => {
        if (prev) return prev;
        return initialRelPath ?? firstFile(fileTree);
      });
    } catch (e) {
      onToast(String(e));
    }
  }, [space.id, initialRelPath, onToast]);

  useEffect(() => {
    void api.watchSpace(space.id).catch(() => {});
    void loadGrimoire();
  }, [space.id, refreshSignal, loadGrimoire]);

  useEffect(() => {
    if (initialRelPath) {
      setActivePath(initialRelPath);
      setCenterTab('editor');
    }
  }, [initialRelPath]);

  useEffect(() => {
    if (!activePath) {
      setContent('');
      return;
    }
    let cancelled = false;
    api
      .readNoteFile(space.id, activePath)
      .then((raw) => {
        if (!cancelled) {
          setContent(raw);
          setDocVersion((v) => v + 1);
          setSaveState('saved');
        }
      })
      .catch((e) => {
        if (!cancelled) onToast(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [space.id, activePath, onToast]);

  useEffect(() => {
    if (!activePath || rightPanel === 'none') return;
    if (rightPanel === 'backlinks') {
      api
        .getNoteBacklinks(space.id, activePath)
        .then(setBacklinks)
        .catch(() => setBacklinks([]));
    } else if (rightPanel === 'history') {
      api
        .gitFileHistory(space.id, activePath, 25)
        .then(setHistoryItems)
        .catch(() => setHistoryItems([]));
    }
  }, [space.id, activePath, rightPanel, docVersion]);

  const handleNoteChange = (next: string) => {
    setContent(next);
    setSaveState('dirty');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const targetPath = activePath;
    if (!targetPath) return;
    saveTimerRef.current = window.setTimeout(async () => {
      setSaveState('saving');
      try {
        await api.writeNoteFile(space.id, targetPath, next);
        setSaveState('saved');
      } catch (e) {
        onToast(String(e));
      }
    }, 550);
  };

  const handleOpenWikilink = async (target: string) => {
    const clean = target.trim().replace(/\.md$/i, '');
    const match = notesIndex.find(
      (n) =>
        n.path.replace(/\.md$/i, '').toLowerCase() === clean.toLowerCase() ||
        n.title.toLowerCase() === clean.toLowerCase()
    );
    if (match) {
      setActivePath(match.path);
      setCenterTab('editor');
    } else {
      try {
        const created = await api.createNoteFile(space.id, `${clean}.md`);
        await loadGrimoire();
        setActivePath(created);
        setCenterTab('editor');
      } catch (e) {
        onToast(String(e));
      }
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.commitAndSyncVault(space.id, null, Boolean(card?.hasRemote));
      if (res.status === 'conflicts' && res.conflicts.length > 0) {
        setConflicts(res.conflicts);
        const initChoices: Record<string, VaultConflictChoice> = {};
        for (const c of res.conflicts) initChoices[c.path] = 'keep_both';
        setConflictChoices(initChoices);
      } else {
        onToast(res.message);
        await loadGrimoire();
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setSyncing(false);
    }
  };

  const handleResolveConflicts = async () => {
    setSyncing(true);
    try {
      const payload = conflicts.map((c) => ({
        path: c.path,
        choice: conflictChoices[c.path] ?? 'keep_both',
        localContent: c.localContent,
        remoteContent: c.remoteContent,
      }));
      const res = await api.resolveVaultGitConflicts(space.id, payload);
      setConflicts([]);
      onToast(res.message);
      await loadGrimoire();
    } catch (e) {
      onToast(String(e));
    } finally {
      setSyncing(false);
    }
  };

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of notesIndex) for (const t of n.tags) set.add(t);
    return Array.from(set).sort();
  }, [notesIndex]);

  const activeDrag = useActiveDrag();
  const { openContextMenu } = useContextMenu();
  const pinnedSet = useMemo(() => new Set(space.pinned_paths ?? []), [space.pinned_paths]);

  const handleMoveNode = useCallback(
    async (srcPath: string, isDir: boolean, targetDir: string) => {
      if (!canDropGrimoireNode(srcPath, isDir, targetDir)) return;
      const nextRel = buildMovedNoteRelPath(srcPath, targetDir);
      try {
        const finalRel = await api.renameNoteFile(space.id, srcPath, nextRel);
        // Keep active editor aligned if the open note (or its parent folder) moved
        setActivePath((prev) => {
          if (!prev) return prev;
          if (prev === srcPath) return finalRel;
          if (isDir && prev.startsWith(`${srcPath}/`)) {
            return `${finalRel}/${prev.slice(srcPath.length + 1)}`;
          }
          return prev;
        });
        if (targetDir) {
          setCollapsed((prev) => {
            if (!prev.has(targetDir)) return prev;
            const next = new Set(prev);
            next.delete(targetDir);
            return next;
          });
        }
        await loadGrimoire();
        onConfigChanged();
        onToast(
          targetDir
            ? `Déplacé dans « ${targetDir}/ » ✨`
            : 'Déplacé à la racine du Grimoire ✨'
        );
      } catch (e) {
        onToast(String(e));
      }
    },
    [space.id, loadGrimoire, onConfigChanged, onToast]
  );

  const renderTree = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((n) => {
      if (n.isDir) {
        const isClosed = collapsed.has(n.path);
        return (
          <GrimoireFolderRow
            key={n.path}
            grimoireId={space.id}
            node={n}
            depth={depth}
            isClosed={isClosed}
            onToggleCollapse={() =>
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(n.path)) next.delete(n.path);
                else next.add(n.path);
                return next;
              })
            }
            onExpandFolder={() =>
              setCollapsed((prev) => {
                if (!prev.has(n.path)) return prev;
                const next = new Set(prev);
                next.delete(n.path);
                return next;
              })
            }
            onRename={() => {
              setRenameNode({ path: n.path, isDir: true });
              setRenameValue(n.path);
              setRenameError(null);
            }}
            onContextMenu={(e) => {
              const absPath = `${space.path.replace(/\/+$/, '')}/${n.path}`;
              const items: ContextMenuItem[] = [
                { type: 'label', label: n.name, icon: <Folder className="w-3 h-3" /> },
                {
                  type: 'item',
                  id: 'toggle-folder',
                  label: isClosed ? 'Déplier le dossier' : 'Replier le dossier',
                  icon: isClosed ? (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ),
                  onSelect: () =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(n.path)) next.delete(n.path);
                      else next.add(n.path);
                      return next;
                    }),
                },
                {
                  type: 'item',
                  id: 'new-note-in-folder',
                  label: 'Nouvelle note ici…',
                  icon: <FilePlus className="w-3.5 h-3.5 text-[var(--accent)]" />,
                  onSelect: () => {
                    setNewItemName(`${n.path}/`);
                    setNewItemModal('note');
                  },
                },
                {
                  type: 'item',
                  id: 'new-subfolder',
                  label: 'Nouveau sous-dossier…',
                  icon: <FolderPlus className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    setNewItemName(`${n.path}/`);
                    setNewItemModal('folder');
                  },
                },
                { type: 'separator' },
                {
                  type: 'item',
                  id: 'rename-folder',
                  label: 'Renommer / déplacer…',
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    setRenameNode({ path: n.path, isDir: true });
                    setRenameValue(n.path);
                    setRenameError(null);
                  },
                },
                {
                  type: 'item',
                  id: 'copy-folder-path',
                  label: 'Copier le chemin relatif',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void writeClipboardText(n.path)
                      .then(() => onToast('Chemin copié'))
                      .catch(() => {});
                  },
                },
                {
                  type: 'item',
                  id: 'reveal-folder',
                  label: 'Ouvrir dans le Finder',
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void api.revealInFileManager(absPath).catch((err) => onToast(String(err)));
                  },
                },
              ];
              openContextMenu(e, items, { ariaLabel: `Actions du dossier ${n.name}` });
            }}
            onMoveNodeIntoFolder={(src, isDir, dir) => void handleMoveNode(src, isDir, dir)}
          >
            {renderTree(n.children, depth + 1)}
          </GrimoireFolderRow>
        );
      }

      if (tagFilter) {
        const idxItem = notesIndex.find((item) => item.path === n.path);
        if (!idxItem?.tags.includes(tagFilter)) return null;
      }

      const active = centerTab === 'editor' && activePath === n.path;
      const pinned = pinnedSet.has(n.path);

      return (
        <GrimoireNoteRow
          key={n.path}
          grimoireId={space.id}
          node={n}
          depth={depth}
          active={active}
          pinned={pinned}
          onOpen={() => {
            setActivePath(n.path);
            setCenterTab('editor');
          }}
          onTogglePin={async () => {
            await api.togglePinnedNote(space.id, n.path);
            onConfigChanged();
          }}
          onRename={() => {
            setRenameNode({ path: n.path, isDir: false });
            setRenameValue(n.path.replace(/\.md$/i, ''));
            setRenameError(null);
          }}
          onDelete={async () => {
            await api.deleteNoteFile(space.id, n.path);
            if (activePath === n.path) setActivePath(null);
            await loadGrimoire();
          }}
          onContextMenu={(e) => {
            const noteTitle = n.name.replace(/\.md$/i, '');
            const wikilink = `[[${n.path.replace(/\.md$/i, '')}]]`;
            const absPath = `${space.path.replace(/\/+$/, '')}/${n.path}`;
            const items: ContextMenuItem[] = [
              { type: 'label', label: noteTitle, icon: <FileText className="w-3 h-3" /> },
              {
                type: 'item',
                id: 'open-note',
                label: 'Ouvrir la note',
                icon: <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />,
                onSelect: () => {
                  setActivePath(n.path);
                  setCenterTab('editor');
                },
              },
              {
                type: 'item',
                id: 'pin-note',
                label: pinned ? 'Désépingler' : 'Épingler en haut',
                icon: <Pin className="w-3.5 h-3.5 text-[var(--accent)]" />,
                onSelect: () => {
                  void api.togglePinnedNote(space.id, n.path).then(() => onConfigChanged());
                },
              },
              {
                type: 'item',
                id: 'rename-note',
                label: 'Renommer / déplacer…',
                icon: <Pencil className="w-3.5 h-3.5" />,
                onSelect: () => {
                  setRenameNode({ path: n.path, isDir: false });
                  setRenameValue(n.path.replace(/\.md$/i, ''));
                  setRenameError(null);
                },
              },
              { type: 'separator' },
              {
                type: 'item',
                id: 'copy-wikilink',
                label: `Copier ${wikilink}`,
                icon: <Link2 className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void writeClipboardText(wikilink)
                    .then(() => onToast('Lien wikilink copié'))
                    .catch(() => {});
                },
              },
              {
                type: 'item',
                id: 'copy-note-path',
                label: 'Copier le chemin relatif',
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void writeClipboardText(n.path)
                    .then(() => onToast('Chemin copié'))
                    .catch(() => {});
                },
              },
              {
                type: 'item',
                id: 'reveal-note',
                label: 'Ouvrir dans le Finder',
                icon: <FolderOpen className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void api.revealInFileManager(absPath).catch((err) => onToast(String(err)));
                },
              },
              { type: 'separator' },
              {
                type: 'item',
                id: 'delete-note',
                label: 'Supprimer la note',
                icon: <Trash2 className="w-3.5 h-3.5" />,
                tone: 'danger',
                onSelect: () => {
                  void api.deleteNoteFile(space.id, n.path).then(() => {
                    if (activePath === n.path) setActivePath(null);
                    return loadGrimoire();
                  });
                },
              },
            ];
            openContextMenu(e, items, { ariaLabel: `Actions pour ${noteTitle}` });
          }}
        />
      );
    });

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
      {/* Grimoire Header — uniform h-[52px] */}
      <header
        className="h-[52px] px-4 border-b flex items-center justify-between gap-3 shrink-0 select-none"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-base">{card?.emoji || space.emoji || '📓'}</span>
          <span className="font-semibold text-[13.5px] tracking-tight truncate">
            {card?.displayName || space.name}
          </span>
          {activePath && centerTab === 'editor' && (
            <span className="text-xs text-[var(--text-muted)] truncate hidden sm:inline">
              / {activePath.replace(/\.md$/i, '')}
            </span>
          )}
          <span className="text-[10px] font-mono text-[var(--text-muted)]">
            {saveState === 'saving' ? 'Enregistrement…' : saveState === 'dirty' ? '●' : '✓'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-pressed={centerTab === 'tasks'}
            onClick={() => setCenterTab((t) => (t === 'tasks' ? 'editor' : 'tasks'))}
            className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              centerTab === 'tasks'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
            Tâches
          </button>

          <button
            type="button"
            aria-pressed={rightPanel === 'backlinks'}
            onClick={() => setRightPanel((p) => (p === 'backlinks' ? 'none' : 'backlinks'))}
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              rightPanel === 'backlinks'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
            title="Backlinks ([[wikilinks]])"
            aria-label="Backlinks"
          >
            <Link2 className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-pressed={rightPanel === 'history'}
            onClick={() => setRightPanel((p) => (p === 'history' ? 'none' : 'history'))}
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              rightPanel === 'history'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
            title="Historique Git de cette note"
            aria-label="Historique Git"
          >
            <History className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold text-white cursor-pointer disabled:opacity-50 mx-1"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {syncing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Sync {card?.dirtyCount ? `(${card.dirtyCount})` : ''}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Réglages du Grimoire (Auto-Sync, remote)"
            aria-label="Réglages du Grimoire"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" />
          </button>

          {!isDetached && onDetach && (
            <button
              type="button"
              onClick={onDetach}
              title="Détacher ce Grimoire dans une fenêtre séparée"
              aria-label="Détacher le Grimoire"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Main Split */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Grimoire Sidebar */}
        <aside
          className="w-64 shrink-0 h-full border-r flex flex-col overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="h-11 px-2.5 border-b flex items-center gap-1.5 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => {
                setNewItemName('');
                setNewItemModal('note');
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <FilePlus className="w-3.5 h-3.5" />
              Note
            </button>
            <button
              type="button"
              onClick={() => {
                setNewItemName('');
                setNewItemModal('folder');
              }}
              className="p-1.5 rounded-lg border text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="Nouveau dossier"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {allTags.length > 0 && (
            <div className="px-2.5 py-2 border-b flex flex-wrap gap-1" style={{ borderColor: 'var(--border-subtle)' }}>
              {allTags.slice(0, 12).map((tg) => (
                <button
                  key={tg}
                  type="button"
                  onClick={() => setTagFilter((prev) => (prev === tg ? null : tg))}
                  className={`px-2 py-0.5 rounded-full text-[10px] cursor-pointer ${
                    tagFilter === tg
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  #{tg}
                </button>
              ))}
            </div>
          )}

          <div data-dnd-scroll="y" className="flex-1 overflow-y-auto scroller p-2 flex flex-col gap-0.5">
            {activeDrag?.payload.kind === 'grimoire_node' &&
              activeDrag.payload.grimoireId === space.id &&
              !activeDrag.payload.isDir &&
              !pinnedSet.has(activeDrag.payload.path) && (
                <GrimoireDropBanner
                  id={`grim:${space.id}:pin-zone`}
                  testId="grim-drop-pin"
                  grimoireId={space.id}
                  label="📌 Déposer pour épingler"
                  dropLabel="📌 Épingler cette note"
                  accepts={(p) => !p.isDir && !pinnedSet.has(p.path)}
                  onDropNode={(p) => {
                    void api.togglePinnedNote(space.id, p.path).then(() => {
                      onConfigChanged();
                      onToast(`Note « ${p.name.replace(/\.md$/i, '')} » épinglée 📌`);
                    });
                  }}
                />
              )}

            {activeDrag?.payload.kind === 'grimoire_node' &&
              activeDrag.payload.grimoireId === space.id &&
              canDropGrimoireNode(activeDrag.payload.path, activeDrag.payload.isDir, '') && (
                <GrimoireDropBanner
                  id={`grim:${space.id}:root-zone`}
                  testId="grim-drop-root"
                  grimoireId={space.id}
                  label="📂 Racine du Grimoire"
                  dropLabel="📂 Déplacer à la racine"
                  accepts={(p) => canDropGrimoireNode(p.path, p.isDir, '')}
                  onDropNode={(p) => void handleMoveNode(p.path, p.isDir, '')}
                />
              )}

            {space.pinned_paths.length > 0 && (
              <div className="mb-2">
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Épinglées
                </div>
                {space.pinned_paths.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setActivePath(p);
                      setCenterTab('editor');
                    }}
                    className="w-full flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                  >
                    <Pin className="w-3 h-3 text-[var(--accent)] shrink-0" />
                    <span className="truncate">{p.replace(/\.md$/i, '')}</span>
                  </button>
                ))}
              </div>
            )}
            {renderTree(tree)}
          </div>
        </aside>

        {/* Center Canvas */}
        <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
          {centerTab === 'tasks' ? (
            <TasksWorkspace
              space={space}
              allSpaces={allSpaces}
              refreshSignal={refreshSignal}
              onJumpToFile={(_sid, rel) => {
                setActivePath(rel);
                setCenterTab('editor');
              }}
              onToast={onToast}
            />
          ) : activePath ? (
            <div className="flex-1 overflow-y-auto scroller px-8 py-5">
              <div className="max-w-3xl mx-auto h-full">
                <NookiEditor
                  spaceId={space.id}
                  spacePath={space.path}
                  relPath={activePath}
                  docKey={`${space.id}:${activePath}:${docVersion}`}
                  value={content}
                  mode={editorMode}
                  notesIndex={notesIndex}
                  allTags={allTags}
                  onChangeMode={setEditorMode}
                  onChange={handleNoteChange}
                  onOpenWikilink={(t) => void handleOpenWikilink(t)}
                  onUploadImage={async (file) => {
                    const dataUrl = await new Promise<string>((resolve) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(String(reader.result || ''));
                      reader.readAsDataURL(file);
                    });
                    return api.saveNotePastedImage(space.id, file.name || 'image.png', dataUrl);
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-[var(--text-muted)]">
              <span>Sélectionne ou crée une note dans ce Grimoire ✨</span>
              <button
                type="button"
                onClick={() => {
                  setNewItemName('');
                  setNewItemModal('note');
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Créer ma première note
              </button>
            </div>
          )}
        </main>

        {/* Right Context Panel: Backlinks or File History */}
        {rightPanel !== 'none' && (
          <aside
            className="w-64 shrink-0 h-full border-l p-3 overflow-y-auto scroller"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {rightPanel === 'backlinks' ? (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold">Backlinks ({backlinks.length})</div>
                {backlinks.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">Aucune note ne pointe vers cette page.</p>
                ) : (
                  backlinks.map((b, i) => (
                    <button
                      key={`${b.sourcePath}:${i}`}
                      type="button"
                      onClick={() => setActivePath(b.sourcePath)}
                      className="text-left p-2 rounded-xl border hover:border-[var(--border-strong)] cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="text-xs font-semibold text-[var(--accent)] truncate">
                        {b.sourceTitle}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] line-clamp-2 mt-0.5">
                        {b.snippet}
                      </div>
                    </button>
                  ))
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold">Historique Git ({historyItems.length})</div>
                {historyItems.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">Aucun commit sur cette note.</p>
                ) : (
                  historyItems.map((h) => (
                    <div
                      key={h.hash}
                      className="p-2 rounded-xl border flex flex-col gap-1"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="text-xs font-medium truncate">{h.message}</div>
                      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono">
                        <span>{h.short_hash}</span>
                        {activePath && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.gitRestoreFile(space.id, h.hash, activePath);
                              const restored = await api.readNoteFile(space.id, activePath);
                              setContent(restored);
                              setDocVersion((v) => v + 1);
                              onToast(`Version ${h.short_hash} restaurée`);
                            }}
                            className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restaurer
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Rename Note / Folder Modal */}
      <Modal
        open={renameNode !== null}
        onClose={() => setRenameNode(null)}
        title={renameNode?.isDir ? 'Renommer le dossier' : 'Renommer la note'}
        maxWidth="max-w-sm"
      >
        <form
          className="p-5 flex flex-col gap-3 text-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renameNode || !renameValue.trim() || renaming) return;
            setRenaming(true);
            setRenameError(null);
            try {
              const updatedRel = await api.renameNoteFile(
                space.id,
                renameNode.path,
                renameValue.trim()
              );
              if (activePath === renameNode.path) {
                setActivePath(updatedRel);
              } else if (
                renameNode.isDir &&
                activePath?.startsWith(`${renameNode.path}/`)
              ) {
                setActivePath(`${updatedRel}${activePath.slice(renameNode.path.length)}`);
              }
              setRenameNode(null);
              await loadGrimoire();
              onToast('Renommé avec succès ✨');
            } catch (err) {
              setRenameError(String(err));
            } finally {
              setRenaming(false);
            }
          }}
        >
          <input
            type="text"
            autoFocus
            value={renameValue}
            onChange={(e) => {
              setRenameValue(e.target.value);
              setRenameError(null);
            }}
            className="px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-elevated)] outline-none"
            style={{
              borderColor: renameError ? 'var(--status-danger)' : 'var(--border-subtle)',
            }}
          />
          {renameError && (
            <div role="alert" className="text-xs" style={{ color: 'var(--status-danger)' }}>
              {renameError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameNode(null)}
              className="px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={!renameValue.trim() || renaming}
              className="px-4 py-2 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {renaming ? 'Renommage…' : 'Renommer'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Note / Folder Modal */}
      <Modal
        open={newItemModal !== null}
        onClose={() => setNewItemModal(null)}
        title={newItemModal === 'folder' ? 'Nouveau dossier' : 'Nouvelle note'}
        maxWidth="max-w-sm"
      >
        <form
          className="p-5 flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newItemName.trim()) return;
            try {
              if (newItemModal === 'folder') {
                await api.createNoteFolder(space.id, newItemName.trim());
              } else {
                const created = await api.createNoteFile(space.id, newItemName.trim());
                setActivePath(created);
                setCenterTab('editor');
              }
              setNewItemModal(null);
              await loadGrimoire();
            } catch (err) {
              onToast(String(err));
            }
          }}
        >
          <input
            type="text"
            autoFocus
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            placeholder={newItemModal === 'folder' ? 'ex: idees' : 'ex: Architecture'}
            className="px-3 py-2 rounded-xl border text-sm bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="submit"
            className="self-end px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            Créer
          </button>
        </form>
      </Modal>

      {/* Grimoire Settings Modal (Auto-Sync & Remote) */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={`Réglages — ${card?.displayName || space.name}`}
        maxWidth="max-w-md"
      >
        {card && (
          <GrimoireSettingsForm
            card={card}
            onSaved={async () => {
              setSettingsOpen(false);
              onConfigChanged();
              await loadGrimoire();
              onToast('Réglages du Grimoire sauvegardés');
            }}
          />
        )}
      </Modal>

      {/* Vault Conflict Resolution Modal */}
      <Modal
        open={conflicts.length > 0}
        onClose={() => setConflicts([])}
        title="Conflits de synchronisation"
        maxWidth="max-w-xl"
      >
        <div className="p-5 flex flex-col gap-3 text-xs">
          {conflicts.map((c) => (
            <div
              key={c.path}
              className="rounded-xl border p-3 flex flex-col gap-2"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-mono font-semibold">{c.path}</div>
              <div className="flex gap-2">
                {(['keep_local', 'keep_remote', 'keep_both'] as const).map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => setConflictChoices((prev) => ({ ...prev, [c.path]: choice }))}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      conflictChoices[c.path] === choice
                        ? 'bg-[var(--accent)] text-white border-transparent'
                        : 'bg-[var(--bg-surface)]'
                    }`}
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {choice === 'keep_local'
                      ? 'Garder local'
                      : choice === 'keep_remote'
                        ? 'Garder distant'
                        : 'Garder les 2'}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleResolveConflicts()}
            className="self-end px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            Appliquer et pousser
          </button>
        </div>
      </Modal>
    </div>
  );
}

function GrimoireSettingsForm({
  card,
  onSaved,
}: {
  card: GrimoireCard;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(card.displayName);
  const [emoji, setEmoji] = useState(card.emoji);
  const [remoteUrl, setRemoteUrl] = useState(card.remoteUrl ?? '');
  const [autoSync, setAutoSync] = useState(card.autoSyncEnabled);
  const [intervalSecs, setIntervalSecs] = useState(card.autoSyncIntervalSecs);
  const [saving, setSaving] = useState(false);

  return (
    <form
      className="p-5 flex flex-col gap-3 text-xs"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await api.updateGrimoireSettings({
            id: card.id,
            name,
            emoji,
            remoteUrl: remoteUrl.trim() || undefined,
            autoSyncEnabled: autoSync,
            autoSyncIntervalSecs: Math.max(30, intervalSecs),
          });
          await onSaved();
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid grid-cols-[1fr_80px] gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[var(--text-muted)]">Nom</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="px-3 py-1.5 rounded-lg border bg-[var(--bg-elevated)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[var(--text-muted)]">Emoji</span>
          <input
            type="text"
            value={emoji}
            onChange={(e) => setEmoji(e.target.value)}
            className="px-3 py-1.5 rounded-lg border bg-[var(--bg-elevated)] text-center"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[var(--text-muted)]">Remote Git (GitNook / GitHub)</span>
        <input
          type="text"
          value={remoteUrl}
          onChange={(e) => setRemoteUrl(e.target.value)}
          placeholder="https://git.example.org/..."
          className="px-3 py-1.5 rounded-lg border bg-[var(--bg-elevated)] font-mono"
          style={{ borderColor: 'var(--border-subtle)' }}
        />
      </label>

      <label className="flex items-center gap-2 pt-1 cursor-pointer">
        <input
          type="checkbox"
          checked={autoSync}
          onChange={(e) => setAutoSync(e.target.checked)}
        />
        <span>Activer l'Auto-Sync silencieux en arrière-plan</span>
      </label>

      {autoSync && (
        <label className="flex items-center gap-2">
          <span className="text-[var(--text-muted)]">Intervalle (secondes) :</span>
          <input
            type="number"
            min={30}
            value={intervalSecs}
            onChange={(e) => setIntervalSecs(Number(e.target.value) || 300)}
            className="w-24 px-2 py-1 rounded-lg border bg-[var(--bg-elevated)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        </label>
      )}

      <button
        type="submit"
        disabled={saving}
        className="self-end mt-2 px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
        style={{ backgroundColor: 'var(--accent-strong)' }}
      >
        Enregistrer
      </button>
    </form>
  );
}
