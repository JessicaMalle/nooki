import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@/lib/windowEvents';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus,
  Folder,
  FolderPlus,
  GitBranch,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  PanelLeft,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Shield,
  Star,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  SshAdminPanel,
  type AdminSubTab,
  type LogStreamTarget,
} from '@/components/ssh/SshAdminPanel';
import { SshChmodModal } from '@/components/ssh/SshChmodModal';
import { SshGridView } from '@/components/ssh/SshGridView';
import { SshHostKeyModal } from '@/components/ssh/SshHostKeyModal';
import { SshHostModal } from '@/components/ssh/SshHostModal';
import { SshListView } from '@/components/ssh/SshListView';
import { SshLocalPane } from '@/components/ssh/SshLocalPane';
import {
  SshMillerColumns,
  type MillerColumnData,
} from '@/components/ssh/SshMillerColumns';
import { SshQuickLook } from '@/components/ssh/SshQuickLook';
import { SshSearchModal } from '@/components/ssh/SshSearchModal';
import { SshTerminalDrawer } from '@/components/ssh/SshTerminalDrawer';
import { SshTransferDrawer } from '@/components/ssh/SshTransferDrawer';
import {
  basenamePosix,
  buildBreadcrumbs,
  dirnamePosix,
  isDirLike,
  joinPosix,
  normalizePosixPath,
  sortEntries,
  type SortColumn,
  type SortDirection,
} from '@/components/ssh/sshFormat';
import { Modal } from '@/components/ui/Modal';
import { ContextMenu, type ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { writeClipboardText } from '@/lib/clipboard';
import { api, pickDirectory, pickFiles } from '@/lib/tauri';
import type {
  NookiConfig,
  RemoteDirEntry,
  RemoteFilePreview,
  SshAuthPrompt,
  SshConnectionInfo,
  SshHostKeyChallenge,
  SshHostProfile,
  SshViewMode,
  TransferItem,
} from '@/types';

interface ExplorerTab {
  id: string;
  path: string;
  history: string[];
  historyIdx: number;
}

interface SshWorkspaceProps {
  config: NookiConfig;
  initialHostId?: string | null;
  initialRemotePath?: string | null;
  onConsumeInitialJump?: () => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

interface ContextMenuState {
  entry: RemoteDirEntry;
  x: number;
  y: number;
}

type NamePromptState =
  | { kind: 'mkdir'; parentPath: string }
  | { kind: 'touch'; parentPath: string }
  | { kind: 'rename'; entry: RemoteDirEntry };

// Keep file selections, tabs, dialogs, pending requests and PTY refs per connection.
export function SshWorkspace(props: SshWorkspaceProps) {
  const [selected, select] = useState<string | null>(null);
  const [generation, reset] = useState(0);
  const hosts = props.config.ssh?.hosts ?? [];
  const active = props.onConsumeInitialJump ? (props.initialHostId ?? selected) : (selected ?? props.initialHostId);
  const host = hosts.find((h) => h.id === active) ?? hosts[0];
  return <ConnectionWorkspace key={JSON.stringify([host?.id, generation])}
    {...props} activeHostId={host?.id ?? null} setActiveHostId={select}
    resetConnection={() => reset((n) => n + 1)} />;
}

function ConnectionWorkspace({
  activeHostId,
  setActiveHostId,
  resetConnection,
  config,
  initialHostId,
  initialRemotePath,
  onConsumeInitialJump,
  onConfigChanged,
  onToast,
}: SshWorkspaceProps & {
  activeHostId: string | null;
  setActiveHostId: (id: string | null) => void;
  resetConnection: () => void;
}) {
  const sshCfg = config.ssh ?? {
    default_view: 'columns' as SshViewMode,
    show_hidden_files: false,
    sync_terminal_cwd: false,
    confirm_delete: true,
    hosts: [],
  };
  const hosts = sshCfg.hosts;

  const [connections, setConnections] = useState<Record<string, SshConnectionInfo>>({});
  const pendingJump = useRef(initialRemotePath);
  const requests = useRef({ directory: 0, preview: 0, disposed: false });
  useEffect(() => {
    const current = requests.current;
    current.disposed = false;
    return () => { current.disposed = true; current.directory++; current.preview++; };
  }, []);
  const [viewMode, setViewMode] = useState<SshViewMode>(sshCfg.default_view);
  const [showHidden, setShowHidden] = useState<boolean>(sshCfg.show_hidden_files);
  const [syncTerminalCwd, setSyncTerminalCwd] = useState<boolean>(sshCfg.sync_terminal_cwd);

  // Explorer navigation state
  const [currentPath, setCurrentPath] = useState<string>('/');
  const [entries, setEntries] = useState<RemoteDirEntry[]>([]);
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [sortColumn, setSortColumn] = useState<SortColumn>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('/');
  const pathInputRef = useRef<HTMLInputElement>(null);

  // Miller columns state
  const [millerColumns, setMillerColumns] = useState<MillerColumnData[]>([]);
  const [inspectedFile, setInspectedFile] = useState<RemoteDirEntry | null>(null);

  // Modals & Drawers
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<SshHostProfile | null>(null);
  const [hostKeyChallenge, setHostKeyChallenge] = useState<SshHostKeyChallenge | null>(null);
  const [authPrompt, setAuthPrompt] = useState<SshAuthPrompt | null>(null);
  const [authSecretInput, setAuthSecretInput] = useState('');
  const [chmodEntry, setChmodEntry] = useState<RemoteDirEntry | null>(null);
  const [namePrompt, setNamePrompt] = useState<NamePromptState | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const { openContextMenu } = useContextMenu();

  // Quick Look
  const [qlOpen, setQlOpen] = useState(false);
  const [qlPreview, setQlPreview] = useState<RemoteFilePreview | null>(null);
  const [qlLoading, setQlLoading] = useState(false);
  const [qlError, setQlError] = useState<string | null>(null);
  const [qlSaving, setQlSaving] = useState(false);

  // Transfers & Terminal
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [transferDrawerOpen, setTransferDrawerOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(260);
  const [resizingTerminal, setResizingTerminal] = useState(false);

  // Phase 3: Admin & Remote Search
  const [workspaceSection, setWorkspaceSection] = useState<'finder' | 'admin'>('finder');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminSubTab>('metrics');
  const [pendingLogTarget, setPendingLogTarget] = useState<LogStreamTarget | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);

  // Phase 4: Dual-Pane Local Browser, Multiple Explorer Tabs & Finder Drag-Drop
  const [dualPaneOpen, setDualPaneOpen] = useState(false);
  const [localPanePath, setLocalPanePath] = useState('');
  const [explorerTabs, setExplorerTabs] = useState<ExplorerTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [isOsDragging, setIsOsDragging] = useState(false);
  const dropContextRef = useRef({ activeHostId: null as string | null, isConnected: false, currentPath: '/' });

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? null,
    [hosts, activeHostId]
  );
  const activeConn = activeHostId ? connections[activeHostId] : undefined;
  const isConnected = activeConn?.state === 'connected';
  dropContextRef.current = { activeHostId, isConnected, currentPath };

  const sortedEntries = useMemo(
    () => sortEntries(entries, sortColumn, sortDirection),
    [entries, sortColumn, sortDirection]
  );

  const activeTransferCount = useMemo(
    () => transfers.filter((t) => t.state === 'running' || t.state === 'queued').length,
    [transfers]
  );

  const breadcrumbs = useMemo(() => buildBreadcrumbs(currentPath), [currentPath]);

  const loadDirectoryRef = useRef<(hostId: string, path: string, pushHistory?: boolean) => Promise<void>>(
    async () => {}
  );
  const uploadRefreshTimerRef = useRef<number | null>(null);

  // Initial sync of connections & transfers + live Tauri event listeners (StrictMode-safe)
  useEffect(() => {
    let cancelled = false;
    const updated = new Set<string>();
    void api
      .sshListConnections()
      .then((list) => {
        if (cancelled) return;
        const map: Record<string, SshConnectionInfo> = {};
        for (const info of list) map[info.host_id] = info;
        setConnections((prev) => {
          for (const id of updated) if (prev[id]) map[id] = prev[id];
          return map;
        });
      })
      .catch(() => {});
    void api
      .sshListTransfers()
      .then((list) => {
        if (!cancelled) setTransfers(list);
      })
      .catch(() => {});

    const unlisteners: Array<() => void> = [];
    const register = (promise: Promise<() => void>) => {
      void promise.then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      });
    };

    register(
      listen<SshConnectionInfo>('nooki:ssh-connection-changed', (ev) => {
        if (cancelled) return;
        updated.add(ev.payload.host_id);
        if (ev.payload.host_id === activeHostId && ev.payload.state === 'disconnected') {
          requests.current.disposed = true;
          resetConnection();
          return;
        }
        setConnections((prev) => ({ ...prev, [ev.payload.host_id]: ev.payload }));
      })
    );

    register(
      listen<SshHostKeyChallenge>('nooki:ssh-host-key-challenge', (ev) => {
        if (cancelled) return;
        if (ev.payload.host_id !== activeHostId) {
          void api.sshResolveHostKeyChallenge(ev.payload.challenge_id, false);
          return;
        }
        setHostKeyChallenge(ev.payload);
      })
    );

    register(
      listen<SshAuthPrompt>('nooki:ssh-auth-prompt', (ev) => {
        if (cancelled) return;
        if (ev.payload.host_id !== activeHostId) {
          void api.sshSubmitAuthPrompt(ev.payload.prompt_id, null);
          return;
        }
        setAuthSecretInput('');
        setAuthPrompt(ev.payload);
      })
    );

    register(
      listen<TransferItem>('nooki:ssh-transfer-update', (ev) => {
        const item = ev.payload;
        setTransfers((prev) => {
          const idx = prev.findIndex((t) => t.id === item.id);
          if (idx === -1) return [item, ...prev];
          const next = [...prev];
          next[idx] = item;
          return next;
        });

        // Auto-refresh active remote folder when an upload completes
        if (item.state === 'completed' && item.direction === 'upload') {
          const { activeHostId: hid, isConnected: online, currentPath: dest } =
            dropContextRef.current;
          const normalizedDest = dest === '/' ? '/' : dest.replace(/\/+$/, '');
          const belongsHere =
            item.host_id === hid &&
            online &&
            (normalizedDest === '/' ||
              item.remote_path.startsWith(`${normalizedDest}/`));
          if (belongsHere) {
            if (uploadRefreshTimerRef.current) {
              window.clearTimeout(uploadRefreshTimerRef.current);
            }
            uploadRefreshTimerRef.current = window.setTimeout(() => {
              uploadRefreshTimerRef.current = null;
              void loadDirectoryRef.current(hid!, dest, false);
            }, 180);
          }
        }
      })
    );

    return () => {
      cancelled = true;
      if (uploadRefreshTimerRef.current) {
        window.clearTimeout(uploadRefreshTimerRef.current);
        uploadRefreshTimerRef.current = null;
      }
      for (const fn of unlisteners) fn();
    };
    // The parent remounts this view for every new connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dismiss context menu on click / escape
  useEffect(() => {
    if (!contextMenu) return;
    const onDown = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const loadDirectory = useCallback(
    async (hostId: string, path: string, pushHistory = true) => {
      if (hostId !== activeHostId || requests.current.disposed) return;
      const request = ++requests.current.directory;
      setEntries([]);
      setSelectedPaths(new Set());
      setDirLoading(true);
      setDirError(null);
      try {
        const res = await api.sshListDir(hostId, path, showHidden);
        if (request !== requests.current.directory) return;
        setCurrentPath(res.path);
        setPathDraft(res.path);
        setEntries(res.entries);
        setSelectedPaths(new Set());
        setInspectedFile(null);

        if (pushHistory) {
          setHistory((prev) => {
            const base = prev.slice(0, historyIdx + 1);
            if (base[base.length - 1] === res.path) return base;
            const next = [...base, res.path];
            setHistoryIdx(next.length - 1);
            return next;
          });
        }

        // Seed Miller columns with current root if empty or outside current chain
        setMillerColumns((prev) => {
          const existingIdx = prev.findIndex((c) => c.path === res.path);
          if (existingIdx >= 0) {
            const next = prev.slice(0, existingIdx + 1);
            next[existingIdx] = {
              path: res.path,
              entries: res.entries,
              loading: false,
              error: null,
              selectedPath: null,
            };
            return next;
          }
          return [
            {
              path: res.path,
              entries: res.entries,
              loading: false,
              error: null,
              selectedPath: null,
            },
          ];
        });
      } catch (e) {
        if (request === requests.current.directory) setDirError(String(e));
      } finally {
        if (request === requests.current.directory) setDirLoading(false);
      }
    },
    [showHidden, historyIdx, activeHostId]
  );

  loadDirectoryRef.current = loadDirectory;

  // Reload active directory when switching to a connected host or toggling hidden files
  useEffect(() => {
    if (!activeHost || !isConnected) {
      setEntries([]);
      setMillerColumns([]);
      setInspectedFile(null);
      setDirError(null);
      return;
    }
    const startPath = pendingJump.current || activeHost.default_path || activeConn?.remote_home || '.';
    pendingJump.current = null;
    void loadDirectory(activeHost.id, startPath, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHost?.id, isConnected, showHidden]);

  const handleConnect = async (host: SshHostProfile) => {
    setActiveHostId(host.id);
    try {
      const info = await api.sshConnect(host.id);
      setConnections((prev) => ({ ...prev, [host.id]: info }));
      const target = host.default_path || info.remote_home || '.';
      setHistory([]);
      setHistoryIdx(-1);
      await loadDirectory(host.id, target, true);
      onConfigChanged();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleDisconnect = async (hostId: string) => {
    try {
      await api.sshDisconnect(hostId);
      if (hostId === activeHostId) {
        setEntries([]);
        setMillerColumns([]);
        setInspectedFile(null);
      }
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleDeleteHost = async (host: SshHostProfile) => {
    const ok = await confirmDialog(`Supprimer le serveur « ${host.name} » ?`, {
      title: 'Serveurs & SSH',
      kind: 'warning',
    });
    if (!ok || requests.current.disposed) return;
    try {
      await api.sshDeleteHost(host.id);
      onConfigChanged();
      onToast(`Serveur « ${host.name} » supprimé.`);
    } catch (e) {
      onToast(String(e));
    }
  };

  const openQuickLook = useCallback(
    async (entry: RemoteDirEntry) => {
      if (!activeHostId || isDirLike(entry)) return;
      const request = ++requests.current.preview;
      setQlOpen(true);
      setQlLoading(true);
      setQlError(null);
      setQlPreview(null);
      try {
        const preview = await api.sshReadPreview(activeHostId, entry.path);
        if (request === requests.current.preview) setQlPreview(preview);
      } catch (e) {
        if (request === requests.current.preview) setQlError(String(e));
      } finally {
        if (request === requests.current.preview) setQlLoading(false);
      }
    },
    [activeHostId]
  );

  const handleSaveQuickLook = async (path: string, content: string) => {
    if (!activeHostId || !isConnected || requests.current.disposed || qlPreview?.path !== path) return;
    const request = requests.current.preview;
    setQlSaving(true);
    try {
      const newModifiedAt = await api.sshWriteFile(
        activeHostId, path, content, qlPreview.modified_at, qlPreview.content
      );
      if (request !== requests.current.preview) return;
      setQlPreview((prev) =>
        prev ? { ...prev, content, modified_at: newModifiedAt ?? prev.modified_at } : prev
      );
      onToast('Fichier enregistré sur le serveur ✨');
      await loadDirectory(activeHostId, currentPath, false);
    } catch (e) {
      onToast(String(e));
    } finally {
      setQlSaving(false);
    }
  };

  const handleSelectMiller = async (colIdx: number, entry: RemoteDirEntry) => {
    if (!activeHostId) return;
    setSelectedPaths(new Set([entry.path]));

    if (isDirLike(entry)) {
      setInspectedFile(null);
      setCurrentPath(entry.path);
      setPathDraft(entry.path);
      setMillerColumns((prev) => {
        const next = prev.slice(0, colIdx + 1);
        next[colIdx] = { ...next[colIdx], selectedPath: entry.path };
        next.push({
          path: entry.path,
          entries: [],
          loading: true,
          error: null,
          selectedPath: null,
        });
        return next;
      });
      const request = ++requests.current.directory;
      try {
        const res = await api.sshListDir(activeHostId, entry.path, showHidden);
        if (request !== requests.current.directory) return;
        setEntries(res.entries);
        setMillerColumns((prev) => {
          const next = [...prev];
          if (next[colIdx + 1] && next[colIdx + 1].path === entry.path) {
            next[colIdx + 1] = {
              path: res.path,
              entries: res.entries,
              loading: false,
              error: null,
              selectedPath: null,
            };
          }
          return next;
        });
      } catch (e) {
        if (request !== requests.current.directory) return;
        setMillerColumns((prev) => {
          const next = [...prev];
          if (next[colIdx + 1]) {
            next[colIdx + 1] = { ...next[colIdx + 1], loading: false, error: String(e) };
          }
          return next;
        });
      }
    } else {
      setInspectedFile(entry);
      setMillerColumns((prev) => {
        const next = prev.slice(0, colIdx + 1);
        next[colIdx] = { ...next[colIdx], selectedPath: entry.path };
        return next;
      });
    }
  };

  const handleOpenEntry = (entry: RemoteDirEntry) => {
    if (!activeHostId) return;
    if (isDirLike(entry)) {
      void loadDirectory(activeHostId, entry.path, true);
    } else {
      void openQuickLook(entry);
    }
  };

  const handleUploadPaths = useCallback(
    async (localPaths: string[]) => {
      if (requests.current.disposed || !activeHostId || !isConnected || localPaths.length === 0) return;
      try {
        const queued = await api.sshUploadFiles(activeHostId, localPaths, currentPath);
        setTransferDrawerOpen(true);
        onToast(`${queued.length} fichier(s) ajouté(s) à la file d'upload.`);
      } catch (e) {
        onToast(String(e));
      }
    },
    [activeHostId, isConnected, currentPath, onToast]
  );

  const handleUpload = async () => {
    if (!activeHostId || !isConnected) return;
    const files = await pickFiles('Sélectionner des fichiers à envoyer');
    if (files.length === 0) return;
    await handleUploadPaths(files);
  };

  const handleDownload = async (paths: string[]) => {
    if (!activeHostId || !isConnected || paths.length === 0) return;
    const localDir =
      dualPaneOpen && localPanePath
        ? localPanePath
        : await pickDirectory('Choisir le dossier de destination');
    if (!localDir || requests.current.disposed) return;
    try {
      const queued = await api.sshDownloadFiles(activeHostId, paths, localDir);
      setTransferDrawerOpen(true);
      onToast(`${queued.length} fichier(s) ajouté(s) à la file de téléchargement.`);
    } catch (e) {
      onToast(String(e));
    }
  };

  // Native macOS Finder drag-and-drop upload straight into the active remote directory (StrictMode-safe)
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    try {
      const webview = getCurrentWebviewWindow();
      void webview
        .onDragDropEvent((event) => {
          const { activeHostId: hid, isConnected: online, currentPath: dest } =
            dropContextRef.current;
          if (cancelled || !hid || !online) {
            setIsOsDragging(false);
            return;
          }
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            setIsOsDragging(true);
          } else if (event.payload.type === 'leave') {
            setIsOsDragging(false);
          } else if (event.payload.type === 'drop') {
            setIsOsDragging(false);
            const dropped = event.payload.paths;
            if (dropped && dropped.length > 0) {
              void api
                .sshUploadFiles(hid, dropped, dest)
                .then((queued) => {
                  setTransferDrawerOpen(true);
                  onToast(`${queued.length} fichier(s) déposé(s) → ${dest}`);
                })
                .catch((e) => onToast(String(e)));
            }
          }
        })
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // ignore outside Tauri webview (e.g. Vitest)
    }
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onToast]);

  // Keep explorer tabs synced with currentPath & active host
  useEffect(() => {
    if (!isConnected || !activeHostId) {
      setExplorerTabs([]);
      setActiveTabId(null);
      return;
    }
    setExplorerTabs((prev) => {
      if (prev.length === 0) {
        const id = `${activeHostId}-${Date.now()}`;
        setActiveTabId(id);
        return [{ id, path: currentPath, history: [currentPath], historyIdx: 0 }];
      }
      if (!activeTabId) return prev;
      return prev.map((t) =>
        t.id === activeTabId ? { ...t, path: currentPath, history, historyIdx } : t
      );
    });
  }, [isConnected, activeHostId, currentPath, history, historyIdx, activeTabId]);

  // Handle jump from a linked Project space
  useEffect(() => {
    if (!initialHostId) return;
    const host = hosts.find((h) => h.id === initialHostId);
    if (!host) {
      onConsumeInitialJump?.();
      return;
    }
    setActiveHostId(host.id);
    setWorkspaceSection('finder');
    const targetPath = initialRemotePath || host.default_path || '.';
    pendingJump.current = initialRemotePath;
    if (connections[host.id]?.state === 'connected') {
      pendingJump.current = null;
      void loadDirectory(host.id, targetPath, true);
    } else {
      void api
        .sshConnect(host.id)
        .then((info) => {
          setConnections((prev) => ({ ...prev, [host.id]: info }));
          return loadDirectory(host.id, initialRemotePath || host.default_path || info.remote_home || '.', true);
        })
        .catch((e) => onToast(String(e)));
    }
    onConsumeInitialJump?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialHostId, initialRemotePath]);

  const handleDeleteEntry = async (entry: RemoteDirEntry) => {
    if (!activeHostId) return;
    if (sshCfg.confirm_delete || isDirLike(entry)) {
      const ok = await confirmDialog(
        `Supprimer définitivement « ${entry.path} »${isDirLike(entry) ? ' et tout son contenu' : ''} sur ${activeHost?.user || 'utilisateur local'}@${activeHost?.host}:${activeHost?.port} ?`,
        { title: 'Suppression SFTP', kind: 'warning' }
      );
      if (!ok || requests.current.disposed) return;
    }
    try {
      await api.sshDelete(activeHostId, entry.path, isDirLike(entry));
      onToast(`« ${entry.name} » supprimé.`);
      await loadDirectory(activeHostId, currentPath, false);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleNamePromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeHostId || !namePrompt || !nameInput.trim()) return;
    const cleanName = nameInput.trim();
    try {
      if (namePrompt.kind === 'mkdir') {
        await api.sshMkdir(activeHostId, joinPosix(namePrompt.parentPath, cleanName));
        onToast(`Dossier « ${cleanName} » créé.`);
      } else if (namePrompt.kind === 'touch') {
        await api.sshCreateFile(activeHostId, joinPosix(namePrompt.parentPath, cleanName));
        onToast(`Fichier « ${cleanName} » créé.`);
      } else {
        const target = joinPosix(dirnamePosix(namePrompt.entry.path), cleanName);
        await api.sshRename(activeHostId, namePrompt.entry.path, target);
        onToast(`Renommé en « ${cleanName} ».`);
      }
      setNamePrompt(null);
      setNameInput('');
      await loadDirectory(activeHostId, currentPath, false);
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleTogglePinPath = async (remotePath: string) => {
    if (!activeHostId) return;
    try {
      await api.sshTogglePinnedPath(activeHostId, remotePath);
      onConfigChanged();
    } catch (e) {
      onToast(String(e));
    }
  };

  const isCurrentPinned = Boolean(activeHost?.pinned_paths.includes(currentPath));

  // Global keyboard shortcuts inside SSH workspace (Space = Quick Look, ⌘L = Path bar)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('.cm-editor')) ||
          Boolean(target.closest('.xterm')));
      if (inInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l' && isConnected) {
        e.preventDefault();
        setPathDraft(currentPath);
        setEditingPath(true);
        window.setTimeout(() => {
          pathInputRef.current?.focus();
          pathInputRef.current?.select();
        }, 15);
      } else if (e.code === 'Space' && !qlOpen && inspectedFile) {
        e.preventDefault();
        void openQuickLook(inspectedFile);
      } else if (e.code === 'Space' && !qlOpen && selectedPaths.size === 1) {
        const onlyPath = Array.from(selectedPaths)[0];
        const found = entries.find((item) => item.path === onlyPath);
        if (found && !isDirLike(found)) {
          e.preventDefault();
          void openQuickLook(found);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPath, entries, inspectedFile, isConnected, openQuickLook, qlOpen, selectedPaths]);

  const handleTerminalResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizingTerminal) return;
    const next = Math.max(150, Math.min(520, window.innerHeight - e.clientY));
    setTerminalHeight(next);
  };

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx >= 0 && historyIdx < history.length - 1;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Uniform h-[52px] collision-proof Header */}
      <header
        className="nooki-workspace-header h-[52px] px-3.5 border-b shrink-0 select-none"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          <Server className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[13.5px] tracking-tight truncate">
            {activeHost ? activeHost.name : 'Serveurs & SSH'}
          </span>
          {activeHost && (
            <span
              className="nooki-header-kbd inline-flex items-center gap-1.5 text-[10.5px] px-2 py-0.5 rounded-full font-medium shrink-0"
              style={{
                backgroundColor: isConnected
                  ? 'rgba(16, 185, 129, 0.14)'
                  : activeConn?.state === 'connecting'
                    ? 'var(--accent-soft)'
                    : 'var(--bg-elevated)',
                color: isConnected
                  ? 'var(--status-success)'
                  : activeConn?.state === 'error'
                    ? 'var(--status-danger)'
                    : 'var(--text-muted)',
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: isConnected
                    ? 'var(--status-success)'
                    : activeConn?.state === 'error'
                      ? 'var(--status-danger)'
                      : 'var(--text-muted)',
                }}
              />
              {isConnected
                ? 'Connecté'
                : activeConn?.state === 'connecting'
                  ? 'Connexion…'
                  : activeConn?.state === 'error'
                    ? 'Erreur'
                    : 'Déconnecté'}
            </span>
          )}
        </div>

        {/* Center Finder View Switcher */}
        <nav
          aria-label="Mode d’affichage Finder SSH"
          className="nooki-header-nav inline-flex p-1 rounded-xl border text-xs justify-self-center gap-0.5"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              ['list', 'Liste', List],
              ['columns', 'Colonnes', Columns3],
              ['grid', 'Grille', LayoutGrid],
            ] as const
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              data-active={workspaceSection === 'finder' && viewMode === mode ? 'true' : undefined}
              aria-pressed={workspaceSection === 'finder' && viewMode === mode}
              aria-label={label}
              title={label}
              onClick={() => {
                setWorkspaceSection('finder');
                setViewMode(mode);
              }}
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${
                workspaceSection === 'finder' && viewMode === mode
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">{label}</span>
            </button>
          ))}
        </nav>

        <div className="flex items-center justify-end gap-1 shrink-0 justify-self-end">
          {isConnected && (
            <>
              <button
                type="button"
                onClick={() => setDualPaneOpen((o) => !o)}
                title="Double panneau Local (Mac) ↔ Distant"
                aria-label="Double panneau Local et Distant"
                className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                  dualPaneOpen
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSearchModalOpen(true)}
                title="Recherche distante (rg / find)"
                aria-label="Recherche distante"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors"
              >
                <Search className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminInitialTab('git');
                  setWorkspaceSection('admin');
                }}
                title="Gestion Git distante du dossier courant"
                aria-label="Git distant"
                className={`min-w-8 h-8 px-2 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  workspaceSection === 'admin' && adminInitialTab === 'git'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5 shrink-0" />
                <span className="nooki-header-label-lg">Git</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminInitialTab('metrics');
                  setWorkspaceSection((s) => (s === 'admin' ? 'finder' : 'admin'));
                }}
                title="Administration serveur (Monitoring, systemd, Docker, Logs, Tunnels, Snippets, Disque, Audit)"
                aria-label="Administration serveur"
                className={`min-w-8 h-8 px-2 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  workspaceSection === 'admin'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <Activity className="w-3.5 h-3.5 shrink-0" />
                <span className="nooki-header-label-lg">Admin</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowHidden((h) => !h)}
            title={showHidden ? 'Masquer les fichiers cachés' : 'Afficher les fichiers cachés'}
            aria-label={showHidden ? 'Masquer les fichiers cachés' : 'Afficher les fichiers cachés'}
            className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
              showHidden
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {showHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setTransferDrawerOpen((o) => !o)}
            title="File de transferts SFTP"
            aria-label="File de transferts SFTP"
            className={`relative w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
              transferDrawerOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <ArrowUpDown className="w-4 h-4" />
            {activeTransferCount > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {activeTransferCount}
              </span>
            )}
          </button>

          {isConnected && (
            <button
              type="button"
              onClick={() => setTerminalOpen((o) => !o)}
              title="Terminal SSH synchronisé"
              aria-label="Terminal SSH synchronisé"
              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                terminalOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <TerminalIcon className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setEditingHost(null);
              setHostModalOpen(true);
            }}
            title="Ajouter un serveur SSH"
            aria-label="Ajouter un serveur SSH"
            className="min-w-8 h-8 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="nooki-header-label-md">Serveur</span>
          </button>
        </div>
      </header>

      {/* Main Split: Sidebar + Explorer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Hosts & Bookmarks Sidebar */}
        <aside
          className="w-[244px] shrink-0 border-r flex flex-col overflow-y-auto scroller p-3 gap-4 select-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-col gap-1">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Serveurs ({hosts.length})
            </div>
            {hosts.length === 0 ? (
              <div className="px-2 py-3 text-[11px] text-[var(--text-muted)] leading-relaxed">
                Ajoute un serveur SSH ou importe ton fichier <code>~/.ssh/config</code>.
              </div>
            ) : (
              hosts.map((h) => {
                const conn = connections[h.id];
                const online = conn?.state === 'connected';
                const selected = h.id === activeHostId;
                return (
                  <div
                    key={h.id}
                    className={`group rounded-xl border px-2.5 py-2 flex flex-col gap-1 transition-colors cursor-pointer ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-transparent hover:bg-[var(--bg-elevated)]'
                    }`}
                    onClick={() => setActiveHostId(h.id)}
                    onContextMenu={(e) => {
                      const items: ContextMenuItem[] = [
                        { type: 'label', label: h.name },
                        online
                          ? {
                              type: 'item',
                              id: 'disconnect',
                              label: 'Déconnecter',
                              icon: <PlugZap className="w-3.5 h-3.5" aria-hidden="true" />,
                              tone: 'warning',
                              onSelect: () => void handleDisconnect(h.id),
                            }
                          : {
                              type: 'item',
                              id: 'connect',
                              label: 'Connecter',
                              icon: <PlugZap className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                              onSelect: () => void handleConnect(h),
                            },
                        ...(online
                          ? [
                              {
                                type: 'item' as const,
                                id: 'open-term',
                                label: 'Ouvrir le terminal SSH',
                                icon: <TerminalIcon className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                                onSelect: () => {
                                  setActiveHostId(h.id);
                                  setTerminalOpen(true);
                                },
                              },
                            ]
                          : []),
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: 'copy-host',
                          label: `Copier ${h.user}@${h.host}`,
                          icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () => {
                            void writeClipboardText(`${h.user}@${h.host}`)
                              .then(() => onToast('Adresse SSH copiée'))
                              .catch(() => {});
                          },
                        },
                        {
                          type: 'item',
                          id: 'edit-host',
                          label: 'Modifier le serveur…',
                          icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () => {
                            setEditingHost(h);
                            setHostModalOpen(true);
                          },
                        },
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: 'delete-host',
                          label: 'Supprimer le serveur',
                          icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                          tone: 'danger',
                          onSelect: () => void handleDeleteHost(h),
                        },
                      ];
                      openContextMenu(e, items, { ariaLabel: `Actions pour ${h.name}` });
                    }}
                    onDoubleClick={() => {
                      if (!online) void handleConnect(h);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0 text-xs font-semibold">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: online
                              ? 'var(--status-success)'
                              : conn?.state === 'connecting'
                                ? 'var(--accent)'
                                : conn?.state === 'error'
                                  ? 'var(--status-danger)'
                                  : 'var(--text-muted)',
                          }}
                        />
                        <span className="truncate">{h.name}</span>
                      </span>
                      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingHost(h);
                            setHostModalOpen(true);
                          }}
                          title="Modifier"
                          className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteHost(h);
                          }}
                          title="Supprimer"
                          className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--status-danger)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate pl-4">
                      {h.user ? `${h.user}@` : ''}
                      {h.host}
                      {h.port !== 22 ? `:${h.port}` : ''}
                    </div>
                  </div>
                );
              })
            )}

            {config.gitnook.ssh_host.trim() &&
              !hosts.some((h) => h.host === config.gitnook.ssh_host.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingHost(null);
                    setHostModalOpen(true);
                  }}
                  title="GitNook SSH (port 2222/2223) sert uniquement à Git. Utilise le port SSH système (22) de ton serveur pour parcourir les fichiers SFTP."
                  className="mt-1 px-2.5 py-2 rounded-xl border border-dashed text-[10.5px] text-left hover:border-[var(--accent)] text-[var(--text-muted)] cursor-pointer leading-snug"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Astuce : <code>{config.gitnook.ssh_host}:{config.gitnook.ssh_port}</code> est un port Git. Pour SFTP, ajoute l’hôte système (port 22).
                </button>
              )}
          </div>

          {activeHost && activeHost.pinned_paths.length > 0 && isConnected && (
            <div className="flex flex-col gap-1 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Favoris
              </div>
              {activeHost.pinned_paths.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void loadDirectory(activeHost.id, p, true)}
                  className={`px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-xs text-left truncate cursor-pointer ${
                    currentPath === p
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Folder className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span className="truncate font-mono text-[11px]">{p}</span>
                </button>
              ))}
            </div>
          )}
        </aside>

        {/* Right Finder Pane */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {!activeHost ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
              <div
                className="w-16 h-16 rounded-3xl flex items-center justify-center border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <Server className="w-8 h-8 text-[var(--accent)]" />
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight">Explorateur SSH & SFTP</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-md">
                  Connecte-toi à un serveur distant avec une interface façon Finder (liste,
                  colonnes de Miller, grille), Quick Look, éditeur CodeMirror et terminal intégré.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingHost(null);
                  setHostModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                <Plus className="w-4 h-4" />
                Ajouter ou importer un serveur
              </button>
            </div>
          ) : !isConnected ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <PlugZap className="w-7 h-7 text-[var(--accent)]" />
              </div>
              <div>
                <h2 className="text-base font-bold">{activeHost.name}</h2>
                <p className="text-xs font-mono text-[var(--text-muted)] mt-0.5">
                  {activeHost.user ? `${activeHost.user}@` : ''}
                  {activeHost.host}:{activeHost.port}
                  {activeHost.proxy_jump ? ` · via ${activeHost.proxy_jump}` : ''}
                </p>
                {activeConn?.last_error && (
                  <div
                    className="mt-3 max-w-lg px-3.5 py-2.5 rounded-xl border text-xs text-left leading-relaxed"
                    style={{
                      backgroundColor: 'rgba(239, 68, 68, 0.08)',
                      borderColor: 'var(--status-danger)',
                      color: 'var(--status-danger)',
                    }}
                  >
                    {activeConn.last_error}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeConn?.state === 'connecting'}
                  onClick={() => void handleConnect(activeHost)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  {activeConn?.state === 'connecting' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <PlugZap className="w-4 h-4" />
                  )}
                  {activeConn?.state === 'connecting' ? 'Connexion en cours…' : 'Se connecter'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingHost(activeHost);
                    setHostModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Modifier la config
                </button>
              </div>
            </div>
          ) : (
            <>
              {workspaceSection === 'admin' ? (
                <SshAdminPanel
                  hostId={activeHost.id}
                  config={config}
                  currentPath={currentPath}
                  initialSubTab={adminInitialTab}
                  initialLogTarget={pendingLogTarget}
                  onConsumeInitialLogTarget={() => setPendingLogTarget(null)}
                  onNavigateFinder={(dirPath) => {
                    setWorkspaceSection('finder');
                    void loadDirectory(activeHost.id, dirPath, true);
                  }}
                  onConfigChanged={onConfigChanged}
                  onToast={onToast}
                />
              ) : (
                <>
              {/* Explorer Multi-Tab Strip */}
              {explorerTabs.length > 0 && (
                <div
                  className="h-8 px-2 border-b flex items-center gap-1 overflow-x-auto shrink-0 select-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {explorerTabs.map((tab) => {
                    const active = tab.id === activeTabId;
                    return (
                      <div
                        key={tab.id}
                        onClick={() => {
                          setActiveTabId(tab.id);
                          setHistory(tab.history);
                          setHistoryIdx(tab.historyIdx);
                          void loadDirectory(activeHost.id, tab.path, false);
                        }}
                        className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md text-[11px] font-mono shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <Folder className="w-3 h-3 shrink-0" />
                        <span className="max-w-[140px] truncate">
                          {basenamePosix(tab.path)}
                        </span>
                        {explorerTabs.length > 1 && (
                          <button
                            type="button"
                            aria-label="Fermer cet onglet"
                            onClick={(e) => {
                              e.stopPropagation();
                              const remaining = explorerTabs.filter((t) => t.id !== tab.id);
                              setExplorerTabs(remaining);
                              if (active && remaining.length > 0) {
                                const next = remaining[remaining.length - 1];
                                setActiveTabId(next.id);
                                setHistory(next.history);
                                setHistoryIdx(next.historyIdx);
                                void loadDirectory(activeHost.id, next.path, false);
                              }
                            }}
                            className="hover:text-[var(--status-danger)] cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      const id = `${activeHost.id}-${Date.now()}`;
                      setExplorerTabs((prev) => [
                        ...prev,
                        { id, path: currentPath, history: [currentPath], historyIdx: 0 },
                      ]);
                      setActiveTabId(id);
                    }}
                    title="Nouvel onglet d'exploration"
                    className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Finder Path / Action Toolbar */}
              <div
                className="h-11 px-3 border-b flex items-center gap-2 shrink-0 text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={!canGoBack}
                    onClick={() => {
                      const nextIdx = historyIdx - 1;
                      setHistoryIdx(nextIdx);
                      void loadDirectory(activeHost.id, history[nextIdx], false);
                    }}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
                    title="Précédent"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canGoForward}
                    onClick={() => {
                      const nextIdx = historyIdx + 1;
                      setHistoryIdx(nextIdx);
                      void loadDirectory(activeHost.id, history[nextIdx], false);
                    }}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
                    title="Suivant"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={currentPath === '/'}
                    onClick={() =>
                      void loadDirectory(activeHost.id, dirnamePosix(currentPath), true)
                    }
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
                    title="Dossier parent"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Clickable Breadcrumb / Editable Path (⌘L) */}
                {editingPath ? (
                  <form
                    className="flex-1 min-w-0"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setEditingPath(false);
                      void loadDirectory(activeHost.id, normalizePosixPath(pathDraft), true);
                    }}
                  >
                    <input
                      ref={pathInputRef}
                      type="text"
                      value={pathDraft}
                      onChange={(e) => setPathDraft(e.target.value)}
                      onBlur={() => setEditingPath(false)}
                      className="w-full px-2.5 py-1 rounded-lg border font-mono text-[11.5px] bg-[var(--bg-surface)] outline-none"
                      style={{ borderColor: 'var(--accent)' }}
                    />
                  </form>
                ) : (
                  <div
                    className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto px-2 py-1 rounded-lg border bg-[var(--bg-surface)] cursor-text"
                    style={{ borderColor: 'var(--border-subtle)' }}
                    onDoubleClick={() => {
                      setPathDraft(currentPath);
                      setEditingPath(true);
                      window.setTimeout(() => {
                        pathInputRef.current?.focus();
                        pathInputRef.current?.select();
                      }, 15);
                    }}
                  >
                    {breadcrumbs.map((crumb, idx) => (
                      <span key={crumb.path} className="inline-flex items-center shrink-0">
                        {idx > 0 && (
                          <ChevronRight className="w-3 h-3 text-[var(--text-muted)] mx-0.5" />
                        )}
                        <button
                          type="button"
                          onClick={() => void loadDirectory(activeHost.id, crumb.path, true)}
                          className={`px-1.5 py-0.5 rounded font-mono text-[11px] hover:bg-[var(--bg-elevated)] cursor-pointer ${
                            idx === breadcrumbs.length - 1
                              ? 'font-semibold text-[var(--accent)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {crumb.label}
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleTogglePinPath(currentPath)}
                    title={isCurrentPinned ? 'Retirer des favoris' : 'Épingler ce dossier'}
                    className={`p-1.5 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer ${
                      isCurrentPinned ? 'text-[#f59e0b]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${isCurrentPinned ? 'fill-current' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNameInput('');
                      setNamePrompt({ kind: 'mkdir', parentPath: currentPath });
                    }}
                    title="Nouveau dossier"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNameInput('');
                      setNamePrompt({ kind: 'touch', parentPath: currentPath });
                    }}
                    title="Nouveau fichier"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpload()}
                    title="Envoyer des fichiers (Upload)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[11px] font-medium cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Upload className="w-3 h-3" />
                    <span className="hidden md:inline">Upload</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadDirectory(activeHost.id, currentPath, false)}
                    title="Actualiser"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${dirLoading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnect(activeHost.id)}
                    title="Déconnecter"
                    className="px-2 py-1 rounded-lg hover:bg-[var(--bg-surface)] text-[11px] text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                  >
                    Quitter
                  </button>
                </div>
              </div>

              {/* Directory Error */}
              {dirError && (
                <div
                  className="px-4 py-2 text-xs border-b text-[var(--status-danger)]"
                  style={{ backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'var(--border-subtle)' }}
                >
                  {dirError}
                </div>
              )}

              {/* Active Finder View (optional Local ↔ Remote Dual Pane) */}
              <div className="flex-1 flex min-h-0 overflow-hidden relative">
                {dualPaneOpen && (
                  <SshLocalPane
                    showHidden={showHidden}
                    onPathChange={setLocalPanePath}
                    onUploadLocalPath={(lp) => void handleUploadPaths([lp])}
                    onToast={onToast}
                  />
                )}
                <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
                {isOsDragging && (
                  <div
                    className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 text-sm font-semibold pointer-events-none"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    <Upload className="w-8 h-8" />
                    <span>Dépose ici pour envoyer vers {currentPath}</span>
                  </div>
                )}
                {viewMode === 'columns' ? (
                  <SshMillerColumns
                    columns={millerColumns}
                    inspectedFile={inspectedFile}
                    onSelectInColumn={(colIdx, entry) => void handleSelectMiller(colIdx, entry)}
                    onOpenEntry={handleOpenEntry}
                    onQuickLook={(entry) => void openQuickLook(entry)}
                    onDownload={(entry) => void handleDownload([entry.path])}
                    onRename={(entry) => {
                      setNameInput(entry.name);
                      setNamePrompt({ kind: 'rename', entry });
                    }}
                    onChmod={(entry) => setChmodEntry(entry)}
                    onDelete={(entry) => void handleDeleteEntry(entry)}
                    onContextMenu={(entry, x, y) => setContextMenu({ entry, x, y })}
                  />
                ) : viewMode === 'grid' ? (
                  <SshGridView
                    entries={sortedEntries}
                    selectedPaths={selectedPaths}
                    onSelect={(entry, multi) => {
                      setSelectedPaths((prev) => {
                        const next = multi ? new Set(prev) : new Set<string>();
                        if (next.has(entry.path) && multi) next.delete(entry.path);
                        else next.add(entry.path);
                        return next;
                      });
                    }}
                    onOpen={handleOpenEntry}
                    onContextMenu={(entry, x, y) => setContextMenu({ entry, x, y })}
                  />
                ) : (
                  <SshListView
                    entries={sortedEntries}
                    selectedPaths={selectedPaths}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onToggleSort={(col) => {
                      if (sortColumn === col) {
                        setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                      } else {
                        setSortColumn(col);
                        setSortDirection('asc');
                      }
                    }}
                    onSelect={(entry, multi) => {
                      setSelectedPaths((prev) => {
                        const next = multi ? new Set(prev) : new Set<string>();
                        if (next.has(entry.path) && multi) next.delete(entry.path);
                        else next.add(entry.path);
                        return next;
                      });
                    }}
                    onOpen={handleOpenEntry}
                    onContextMenu={(entry, x, y) => setContextMenu({ entry, x, y })}
                  />
                )}
                </div>
              </div>
                </>
              )}

              {/* Resizable SSH Terminal Drawer */}
              {terminalOpen && (
                <>
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setResizingTerminal(true);
                    }}
                    onPointerMove={handleTerminalResizeMove}
                    onPointerUp={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                      setResizingTerminal(false);
                    }}
                    className="h-1 cursor-row-resize hover:bg-[var(--accent)] transition-colors shrink-0"
                  />
                  <SshTerminalDrawer
                    hostId={activeHost.id}
                    hostName={activeHost.name}
                    currentPath={currentPath}
                    syncCwd={syncTerminalCwd}
                    config={config}
                    height={terminalHeight}
                    onToggleSyncCwd={() => setSyncTerminalCwd((s) => !s)}
                    onClose={() => setTerminalOpen(false)}
                    onToast={onToast}
                  />
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Entry Context Menu (unified ContextMenu portal) */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          ariaLabel={`Actions pour ${contextMenu.entry.name}`}
          onClose={() => setContextMenu(null)}
          items={[
            { type: 'label', label: contextMenu.entry.name },
            ...(!isDirLike(contextMenu.entry)
              ? [
                  {
                    type: 'item' as const,
                    id: 'quicklook',
                    label: 'Aperçu / Éditer',
                    icon: <Eye className="w-3.5 h-3.5 text-[var(--accent)]" />,
                    onSelect: () => void openQuickLook(contextMenu.entry),
                  },
                  {
                    type: 'item' as const,
                    id: 'tail-logs',
                    label: 'Suivre les logs (tail -f)',
                    icon: <ScrollText className="w-3.5 h-3.5 text-[var(--status-info)]" />,
                    onSelect: () => {
                      setPendingLogTarget({ sourceKind: 'file', target: contextMenu.entry.path });
                      setAdminInitialTab('logs');
                      setWorkspaceSection('admin');
                    },
                  },
                ]
              : []),
            {
              type: 'item',
              id: 'download',
              label: isDirLike(contextMenu.entry) ? 'Télécharger le dossier' : 'Télécharger',
              icon: <Download className="w-3.5 h-3.5" />,
              onSelect: () => void handleDownload([contextMenu.entry.path]),
            },
            ...(isDirLike(contextMenu.entry)
              ? [
                  {
                    type: 'item' as const,
                    id: 'pin',
                    label: 'Épingler en favori',
                    icon: <Star className="w-3.5 h-3.5" />,
                    onSelect: () => void handleTogglePinPath(contextMenu.entry.path),
                  },
                ]
              : []),
            {
              type: 'item',
              id: 'copy-remote-path',
              label: 'Copier le chemin distant',
              icon: <Copy className="w-3.5 h-3.5" />,
              onSelect: () => {
                void writeClipboardText(contextMenu.entry.path)
                  .then(() => onToast('Chemin distant copié'))
                  .catch(() => {});
              },
            },
            {
              type: 'item',
              id: 'rename',
              label: 'Renommer',
              icon: <Pencil className="w-3.5 h-3.5" />,
              onSelect: () => {
                setNameInput(contextMenu.entry.name);
                setNamePrompt({ kind: 'rename', entry: contextMenu.entry });
              },
            },
            {
              type: 'item',
              id: 'chmod',
              label: 'Permissions (chmod)',
              icon: <Shield className="w-3.5 h-3.5" />,
              onSelect: () => setChmodEntry(contextMenu.entry),
            },
            { type: 'separator' },
            {
              type: 'item',
              id: 'delete',
              label: 'Supprimer',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              tone: 'danger',
              onSelect: () => void handleDeleteEntry(contextMenu.entry),
            },
          ]}
        />
      )}

      {/* Modals & Drawers */}
      <SshHostModal
        open={hostModalOpen}
        editing={editingHost}
        onClose={() => setHostModalOpen(false)}
        onSaved={(profile) => {
          onConfigChanged();
          setActiveHostId(profile.id);
          onToast(`Serveur « ${profile.name} » enregistré ✨`);
        }}
        onToast={onToast}
      />

      <SshHostKeyModal
        challenge={hostKeyChallenge}
        onResolve={(challengeId, approved) => {
          setHostKeyChallenge(null);
          void api.sshResolveHostKeyChallenge(challengeId, approved);
        }}
      />

      {/* Interactive Password / Passphrase Prompt */}
      <Modal
        open={Boolean(authPrompt)}
        onClose={() => {
          if (authPrompt) void api.sshSubmitAuthPrompt(authPrompt.prompt_id, null);
          setAuthPrompt(null);
        }}
        title={
          authPrompt?.kind === 'key_passphrase'
            ? 'Passphrase de clé SSH'
            : 'Authentification SSH'
        }
        maxWidth="max-w-sm"
      >
        <form
          className="p-5 flex flex-col gap-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            if (!authPrompt) return;
            const id = authPrompt.prompt_id;
            const val = authSecretInput;
            setAuthPrompt(null);
            setAuthSecretInput('');
            void api.sshSubmitAuthPrompt(id, val);
          }}
        >
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <KeyRound className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span className="truncate font-mono">{authPrompt?.target_label}</span>
          </div>
          {authPrompt?.message && (
            <p className="text-[11px] text-[var(--text-muted)]">{authPrompt.message}</p>
          )}
          <input
            type="password"
            autoFocus
            value={authSecretInput}
            onChange={(e) => setAuthSecretInput(e.target.value)}
            placeholder="Saisir le secret (en mémoire uniquement)"
            className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (authPrompt) void api.sshSubmitAuthPrompt(authPrompt.prompt_id, null);
                setAuthPrompt(null);
              }}
              className="px-3 py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Annuler
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              Valider
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(namePrompt)}
        onClose={() => setNamePrompt(null)}
        title={
          namePrompt?.kind === 'mkdir'
            ? 'Nouveau dossier'
            : namePrompt?.kind === 'touch'
              ? 'Nouveau fichier'
              : 'Renommer'
        }
        maxWidth="max-w-sm"
      >
        <form className="p-5 flex flex-col gap-3 text-xs" onSubmit={handleNamePromptSubmit}>
          <input
            type="text"
            autoFocus
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Nom…"
            className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNamePrompt(null)}
              className="px-3 py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={!nameInput.trim()}
              className="px-4 py-1.5 rounded-lg font-semibold text-white disabled:opacity-40 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              Confirmer
            </button>
          </div>
        </form>
      </Modal>

      <SshChmodModal
        open={Boolean(chmodEntry)}
        entry={chmodEntry}
        onClose={() => setChmodEntry(null)}
        onApply={async (path, mode) => {
          if (!activeHostId) return;
          try {
            await api.sshChmod(activeHostId, path, mode);
            onToast('Permissions mises à jour.');
            await loadDirectory(activeHostId, currentPath, false);
          } catch (e) {
            onToast(String(e));
          }
        }}
      />

      <SshQuickLook
        open={qlOpen}
        hostId={activeHostId ?? ''}
        preview={qlPreview}
        loading={qlLoading}
        error={qlError}
        saving={qlSaving}
        onClose={() => { requests.current.preview++; setQlOpen(false); }}
        onSave={handleSaveQuickLook}
        onDownload={(path) => void handleDownload([path])}
      />

      <SshSearchModal
        open={searchModalOpen}
        hostId={activeHostId ?? ''}
        defaultBasePath={currentPath}
        onClose={() => setSearchModalOpen(false)}
        onOpenFile={(path) => {
          void openQuickLook({
            name: path.split('/').pop() ?? path,
            path,
            kind: 'file',
            symlink_is_dir: false,
            symlink_target: null,
            size: 0,
            modified_at: null,
            permissions_octal: null,
            permissions_display: '----------',
            uid: null,
            gid: null,
            is_hidden: false,
          });
        }}
        onNavigateDir={(dirPath) => {
          if (activeHostId) {
            setWorkspaceSection('finder');
            void loadDirectory(activeHostId, dirPath, true);
          }
        }}
      />

      <SshTransferDrawer
        open={transferDrawerOpen}
        items={transfers}
        onClose={() => setTransferDrawerOpen(false)}
        onCancel={(id) => void api.sshCancelTransfer(id)}
        onResume={(id) => {
          void api
            .sshResumeTransfer(id)
            .then(() => onToast('Reprise du transfert lancée.'))
            .catch((e) => onToast(String(e)));
        }}
        onClearFinished={() => {
          void api
            .sshClearFinishedTransfers()
            .then(() => api.sshListTransfers().then(setTransfers))
            .catch(() => {});
        }}
      />
    </div>
  );
}
