import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@/lib/windowEvents';
import {
  BookOpen,
  CheckSquare,
  ExternalLink,
  GitBranch,
  Kanban,
  Link2,
  NotebookPen,
  Palette,
  Pencil,
  Search,
  Server,
  Terminal as TerminalIcon,
} from 'lucide-react';
import { useModules } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import { api } from '@/lib/tauri';
import { ProjectRoots } from './ProjectRoots';
import type {
  NookiConfig,
  ProjectOpState,
  ProjectTabMode,
  RepoSummary,
  SpaceEntry,
  TerminalSessionsChangedEvent,
} from '@/types';

const GitWorkspace = lazy(() =>
  import('@/components/git/GitWorkspace').then((m) => ({ default: m.GitWorkspace }))
);
const WorkspaceLayout = lazy(() =>
  import('@/components/workspace/WorkspaceLayout').then((m) => ({ default: m.WorkspaceLayout }))
);
const TicketsWorkspace = lazy(() =>
  import('@/components/tickets/TicketsWorkspace').then((m) => ({ default: m.TicketsWorkspace }))
);
const TasksWorkspace = lazy(() =>
  import('@/components/tasks/TasksWorkspace').then((m) => ({ default: m.TasksWorkspace }))
);
const TerminalWorkspace = lazy(() =>
  import('@/components/terminal/TerminalWorkspace').then((m) => ({ default: m.TerminalWorkspace }))
);
const GrimoireWorkspace = lazy(() =>
  import('@/components/notes/GrimoireWorkspace').then((m) => ({ default: m.GrimoireWorkspace }))
);

interface ProjectWorkspaceProps {
  space: SpaceEntry;
  config: NookiConfig;
  repos: RepoSummary[];
  initialMode?: ProjectTabMode;
  initialDocRelPath?: string | null;
  initialTicketId?: string | null;
  onConsumeInitialTicket?: () => void;
  opState: ProjectOpState;
  refreshSignal: number;
  isDetached?: boolean;
  onPatchOp: (spaceId: string, patch: Partial<ProjectOpState>) => void;
  onSwitchRepo: (repoId: string) => void;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onRemoveRepo: (repoId: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenLinkedSsh?: (hostId: string, remotePath?: string | null) => void;
  onRenameSpace?: () => void;
  onCustomizeSpace: () => void;
  onReposChanged: () => void;
  onActiveRepoSummaryUpdated: (summary: RepoSummary) => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

function formatShortPath(fullPath: string): string {
  const homeNormalized = fullPath.replace(/^\/Users\/[^/]+/, '~');
  const parts = homeNormalized.split('/').filter(Boolean);
  if (parts.length <= 3) return homeNormalized;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

export function ProjectWorkspace({
  space,
  config,
  repos,
  initialMode,
  initialDocRelPath,
  initialTicketId,
  onConsumeInitialTicket,
  opState,
  refreshSignal,
  isDetached,
  onPatchOp,
  onSwitchRepo,
  onAddLocalRepo,
  onOpenScanModal,
  onRemoveRepo,
  onOpenSearch,
  onOpenSettings,
  onOpenLinkedSsh,
  onRenameSpace,
  onCustomizeSpace,
  onReposChanged,
  onActiveRepoSummaryUpdated,
  onConfigChanged,
  onToast,
}: ProjectWorkspaceProps) {
  const modules = useModules();
  const layout = config.project_layouts?.[space.id];
  const [selected, setSelected] = useState(space.id);
  const target = selected === space.id ? space : layout?.roots.find(root => root.id === selected);
  const managed = selected === space.id && !!layout?.managed;
  const [inspection, setInspection] = useState<{id: string; git: boolean; exists: boolean} | null>(null);
  useEffect(() => {
    if (!target || managed) return;
    let active = true;
    api.inspectDirectory(target.path).then(result => {
      if (active) setInspection({id: target.id, git: result.is_git_repo, exists: result.is_dir});
    }).catch(() => {
      if (active) setInspection({id: target.id, git: false, exists: false});
    });
    return () => { active = false; };
  }, [target, managed, refreshSignal]);
  const available = !!target && (managed || (inspection?.id === selected && inspection.exists));
  const gitAvailable = available && !managed && inspection?.git;
  const fallbackTab: ProjectTabMode = modules.git && !managed
    ? 'git'
    : modules.docs
      ? 'docs'
      : modules.tickets
        ? 'tickets'
        : modules.tasks
          ? 'tasks'
          : modules.terminal
            ? 'terminal'
            : 'git';
  const [mode, setMode] = useState<ProjectTabMode>(initialMode ?? fallbackTab);
  const [jumpRelPath, setJumpRelPath] = useState<string | null>(initialDocRelPath ?? null);
  const [activeTicketsCount, setActiveTicketsCount] = useState(0);
  const [lockedTicketsCount, setLockedTicketsCount] = useState(0);
  const [linkMenuOpen, setLinkMenuOpen] = useState(false);
  const [sshMenuOpen, setSshMenuOpen] = useState(false);
  const [sshPathDraft, setSshPathDraft] = useState('');
  const [activeTerminalCount, setActiveTerminalCount] = useState(0);
  const linkMenuRef = useRef<HTMLDivElement>(null);

  const grimoires = useMemo(
    () => config.spaces.filter((s) => s.kind === 'grimoire'),
    [config.spaces]
  );
  const linkedGrimoire = useMemo(
    () => grimoires.find((g) => g.id === space.linked_grimoire_id) ?? null,
    [grimoires, space.linked_grimoire_id]
  );
  const sshHosts = useMemo(() => config.ssh?.hosts ?? [], [config.ssh?.hosts]);
  const linkedSsh = config.ssh?.project_links?.[space.id] ?? null;
  const linkedSshHost = useMemo(
    () => (linkedSsh ? sshHosts.find((h) => h.id === linkedSsh.host_id) ?? null : null),
    [linkedSsh, sshHosts]
  );

  useEffect(() => {
    setSshPathDraft(linkedSsh?.remote_path ?? '');
  }, [linkedSsh?.remote_path, space.id]);

  useEffect(() => {
    if (!linkMenuOpen && !sshMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!linkMenuRef.current?.contains(e.target as Node)) {
        setLinkMenuOpen(false);
        setSshMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLinkMenuOpen(false);
        setSshMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [linkMenuOpen, sshMenuOpen]);

  useEffect(() => {
    if (initialDocRelPath) {
      setJumpRelPath(initialDocRelPath);
      if (modules.docs) setMode('docs');
    }
  }, [initialDocRelPath, modules.docs]);

  useEffect(() => {
    if (initialTicketId && modules.tickets) {
      setMode('tickets');
    }
  }, [initialTicketId, modules.tickets]);

  useEffect(() => {
    if (!modules.tickets) {
      setActiveTicketsCount(0);
      setLockedTicketsCount(0);
      return;
    }
    let active = true;
    void api
      .ticketsGetBoard(space.id)
      .then((snap) => {
        if (!active) return;
        const inProgCols = new Set(
          snap.config.columns.filter((c) => c.category === 'in_progress').map((c) => c.id)
        );
        const inProg = snap.tickets.filter((t) => inProgCols.has(t.status)).length;
        setActiveTicketsCount(inProg);
        setLockedTicketsCount(snap.stats.lockedCount);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [space.id, modules.tickets, refreshSignal]);

  // Track active background terminal sessions for this project (badge on Terminal tab)
  useEffect(() => {
    if (!modules.terminal) {
      setActiveTerminalCount(0);
      return;
    }
    let active = true;
    const refreshCount = () => {
      void api
        .terminalListSessions(selected)
        .then((list) => {
          if (active) {
            setActiveTerminalCount(list.filter((s) => s.alive).length);
          }
        })
        .catch(() => {});
    };
    refreshCount();

    let unlisten: (() => void) | null = null;
    void listen<TerminalSessionsChangedEvent>('nooki:terminal-sessions-changed', (ev) => {
      if (active && ev.payload.space_id === selected) {
        refreshCount();
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [selected, modules.terminal]);

  useEffect(() => {
    if (mode === 'git' && !modules.git) setMode(fallbackTab);
    else if (mode === 'docs' && !modules.docs) setMode(fallbackTab);
    else if (mode === 'tickets' && !modules.tickets) setMode(fallbackTab);
    else if (mode === 'tasks' && !modules.tasks) setMode(fallbackTab);
    else if (mode === 'terminal' && !modules.terminal) setMode(fallbackTab);
    else if (mode === 'linked_notes' && (!modules.grimoires || !linkedGrimoire)) {
      setMode(fallbackTab);
    }
  }, [mode, modules, linkedGrimoire, fallbackTab]);

  // Cmd+1..6 contextual project mode switching
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '1' && modules.git) {
        e.preventDefault();
        setMode('git');
      } else if (e.key === '2' && modules.docs) {
        e.preventDefault();
        setMode('docs');
      } else if (e.key === '3' && modules.tickets) {
        e.preventDefault();
        setMode('tickets');
      } else if (e.key === '4' && modules.tasks) {
        e.preventDefault();
        setMode('tasks');
      } else if (e.key === '5' && modules.terminal) {
        e.preventDefault();
        setMode('terminal');
      } else if (e.key === '6' && modules.grimoires && linkedGrimoire) {
        e.preventDefault();
        setMode('linked_notes');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modules, linkedGrimoire]);

  const handleDetach = async () => {
    try {
      await api.openDetachedSpaceWindow(space.id, mode);
    } catch (e) {
      onToast(String(e));
    }
  };

  const LucideIcon = getLucideIconById(space.lucide_icon);
  const bg = space.color || '#7c3aed';
  const fg = getContrastForeground(bg);
  const shortPath = managed ? 'Local' : formatShortPath(target?.path ?? '');

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
      {/* Unified 3-column CSS Grid Header: center segmented switcher is mathematically centered */}
      <header
        className="h-[52px] px-4 border-b grid items-center gap-3 shrink-0 select-none"
        style={{
          gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Left: Project identity badge + name + short path */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0"
            style={{ backgroundColor: bg, color: fg }}
          >
            {LucideIcon ? (
              <LucideIcon className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              computeProjectInitials(space.name, config.initials_mode)
            )}
          </div>
          <div className="min-w-0 flex items-center gap-1.5">
            <span
              onDoubleClick={() => onRenameSpace?.()}
              title={onRenameSpace ? 'Double-cliquer pour renommer projet / dossier' : undefined}
              className={`font-semibold text-[13.5px] tracking-tight truncate ${
                onRenameSpace ? 'cursor-pointer hover:text-[var(--accent)] transition-colors' : ''
              }`}
            >
              {space.name}
            </span>
            {onRenameSpace && (
              <button
                type="button"
                onClick={onRenameSpace}
                title="Renommer le projet ou son dossier sur le Mac"
                aria-label="Renommer le projet ou son dossier"
                className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
              >
                <Pencil className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
            <span
              title={managed ? 'Stockage privé Nooki' : target?.path}
              className="text-[11px] font-mono text-[var(--text-muted)] truncate hidden xl:inline"
            >
              {shortPath}
            </span>
          </div>
        </div>

        {/* Center: True centered segmented mode switcher */}
        <nav
          aria-label="Vues du projet"
          className="inline-flex items-center p-1 rounded-xl border text-xs justify-self-center"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {modules.git && (
            <button
              type="button"
              aria-pressed={mode === 'git'}
              onClick={() => setMode('git')}
              title="Git (⌘1)"
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'git'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Git</span>
            </button>
          )}
          {modules.docs && (
            <button
              type="button"
              aria-pressed={mode === 'docs'}
              onClick={() => setMode('docs')}
              title="Documentation (⌘2)"
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'docs'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Docs</span>
            </button>
          )}
          {modules.tickets && (
            <button
              type="button"
              aria-pressed={mode === 'tickets'}
              onClick={() => setMode('tickets')}
              title={
                lockedTicketsCount > 0
                  ? `Tickets Kanban (⌘3) — ${lockedTicketsCount} ticket(s) pris en charge par un agent`
                  : 'Tickets Kanban (⌘3)'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'tickets'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tickets</span>
              {lockedTicketsCount > 0 ? (
                <span
                  aria-label={`${lockedTicketsCount} ticket(s) verrouillé(s) par un agent`}
                  className="w-1.5 h-1.5 rounded-full bg-[var(--status-warning)] animate-pulse shrink-0"
                />
              ) : activeTicketsCount > 0 ? (
                <span className="px-1.5 py-0 rounded-full text-[10px] font-mono bg-[var(--accent-soft)] text-[var(--accent)]">
                  {activeTicketsCount}
                </span>
              ) : null}
            </button>
          )}
          {modules.tasks && (
            <button
              type="button"
              aria-pressed={mode === 'tasks'}
              onClick={() => setMode('tasks')}
              title="Tâches projet (⌘4)"
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'tasks'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tâches</span>
            </button>
          )}
          {modules.terminal && (
            <button
              type="button"
              aria-pressed={mode === 'terminal'}
              onClick={() => setMode('terminal')}
              title={
                activeTerminalCount > 0
                  ? `Terminal (⌘5) — ${activeTerminalCount} session(s) active(s)`
                  : 'Terminal (⌘5)'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'terminal'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <TerminalIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Terminal</span>
              {activeTerminalCount > 0 && (
                <span
                  aria-label={`${activeTerminalCount} session(s) active(s)`}
                  className="w-1.5 h-1.5 rounded-full bg-[var(--status-success)] shrink-0"
                />
              )}
            </button>
          )}
          {modules.grimoires && linkedGrimoire && (
            <button
              type="button"
              aria-pressed={mode === 'linked_notes'}
              onClick={() => setMode('linked_notes')}
              title={`Grimoire privé lié : ${linkedGrimoire.name} (${modules.terminal ? '⌘5' : '⌘4'})`}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                mode === 'linked_notes'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="max-w-[110px] truncate">{linkedGrimoire.name}</span>
            </button>
          )}
        </nav>

        {/* Right: Clean ghost utility toolbar */}
        <div
          ref={linkMenuRef}
          className="flex items-center justify-end gap-1 shrink-0 relative justify-self-end"
        >
          {!isDetached && (
            <button
              type="button"
              onClick={onOpenSearch}
              title="Recherche universelle (⌘K)"
              className="hidden md:inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer mr-1"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <Search className="w-3 h-3" aria-hidden="true" />
              <span>Rechercher…</span>
              <kbd className="font-mono text-[10px] opacity-75">⌘K</kbd>
            </button>
          )}

          {modules.ssh && sshHosts.length > 0 && !isDetached && (
            <button
              type="button"
              onClick={() => {
                if (linkedSshHost && onOpenLinkedSsh) {
                  onOpenLinkedSsh(linkedSshHost.id, linkedSsh?.remote_path ?? null);
                } else {
                  setLinkMenuOpen(false);
                  setSshMenuOpen((v) => !v);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setLinkMenuOpen(false);
                setSshMenuOpen((v) => !v);
              }}
              title={
                linkedSshHost
                  ? `Ouvrir ${linkedSshHost.name}${linkedSsh?.remote_path ? ` (${linkedSsh.remote_path})` : ''} — clic droit pour modifier`
                  : 'Lier un serveur SSH à ce projet'
              }
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                linkedSshHost
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Server className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline max-w-[100px] truncate">
                {linkedSshHost ? linkedSshHost.name : 'SSH'}
              </span>
            </button>
          )}

          {sshMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-10 z-40 w-64 rounded-xl border p-2 shadow-xl text-xs flex flex-col gap-1.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Serveur SSH lié
              </div>
              <input
                type="text"
                value={sshPathDraft}
                onChange={(e) => setSshPathDraft(e.target.value)}
                placeholder="Dossier distant (ex: /var/www/app)"
                className="px-2.5 py-1.5 rounded-lg border font-mono text-[11px] bg-[var(--bg-elevated)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await api.sshSetProjectLink(space.id, null, null);
                  setSshMenuOpen(false);
                  onConfigChanged();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                Aucun
              </button>
              {sshHosts.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    await api.sshSetProjectLink(space.id, h.id, sshPathDraft.trim() || null);
                    setSshMenuOpen(false);
                    onConfigChanged();
                    onToast(`Serveur « ${h.name} » lié à ${space.name}`);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer truncate"
                >
                  {h.name}
                </button>
              ))}
            </div>
          )}

          {modules.grimoires && grimoires.length > 0 && (
            <button
              type="button"
              onClick={() => setLinkMenuOpen((v) => !v)}
              title="Associer un Grimoire privé à ce projet"
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                linkedGrimoire
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">{linkedGrimoire ? 'Lié' : 'Lier'}</span>
            </button>
          )}

          {linkMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-10 z-40 w-56 rounded-xl border p-1.5 shadow-xl text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Grimoire privé associé
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await api.setProjectLinkedGrimoire(space.id, null);
                  setLinkMenuOpen(false);
                  onConfigChanged();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                Aucun
              </button>
              {grimoires.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    await api.setProjectLinkedGrimoire(space.id, g.id);
                    setLinkMenuOpen(false);
                    onConfigChanged();
                    onToast(`Grimoire « ${g.name} » associé à ${space.name}`);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  {g.emoji || '📓'} {g.name}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={onCustomizeSpace}
            title="Personnaliser la couleur & l'icône"
            aria-label="Personnaliser l'apparence du projet"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Palette className="w-4 h-4" aria-hidden="true" />
          </button>

          {!isDetached && (
            <button
              type="button"
              onClick={() => void handleDetach()}
              title="Détacher cette vue dans une fenêtre séparée"
              aria-label="Détacher dans une fenêtre séparée"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <ProjectRoots project={space} roots={layout?.roots ?? []} managed={!!layout?.managed}
        selected={selected} readOnly={!!isDetached} onSelect={(id) => {
          setJumpRelPath(null);
          setSelected(id);
        }} onChanged={onConfigChanged} onToast={onToast} />
      {/* Active Mode Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Chargement du module…
            </div>
          }
        >
          {['git', 'docs', 'terminal'].includes(mode) && (
            !available || (mode === 'git' && !gitAvailable) || (mode === 'terminal' && managed)
          ) && (
            <div className="m-auto text-center text-sm text-[var(--text-secondary)] p-6">
              {!managed && target && inspection?.id !== selected ? 'Vérification du dossier…'
                : !available ? 'Dossier indisponible. Choisis une autre cible ou rattache le dossier déplacé.'
                : mode === 'terminal' ? 'Associe un dossier de travail pour ouvrir le terminal.'
                : 'Ce projet peut fonctionner sans Git. Sélectionne un dépôt pour accéder à cette vue.'}
            </div>
          )}
          {mode === 'git' && modules.git && target && gitAvailable && (
            <GitWorkspace
              key={selected}
              space={target}
              config={config}
              opState={opState}
              refreshSignal={refreshSignal}
              onPatchOp={(_, patch) => onPatchOp(space.id, patch)}
              onOpenDocsDriftSync={(relPaths) => {
                setJumpRelPath(relPaths[0] ?? null);
                setMode('docs');
                onToast(`${relPaths.length} page(s) en drift — ouvre l'onglet Nooki IA pour synchroniser`);
              }}
              onConfigChanged={onConfigChanged}
              onToast={onToast}
            />
          )}

          {mode === 'docs' && modules.docs && available && (
            <WorkspaceLayout
              key={selected}
              repos={repos}
              activeRepoId={selected}
              initialRelPath={jumpRelPath}
              embeddedInNooki
              onSwitchRepo={onSwitchRepo}
              onAddLocalRepo={onAddLocalRepo}
              onOpenScanModal={onOpenScanModal}
              onRemoveRepo={onRemoveRepo}
              onOpenSearch={onOpenSearch}
              onOpenSettings={onOpenSettings}
              onReposChanged={onReposChanged}
              onActiveRepoSummaryUpdated={onActiveRepoSummaryUpdated}
            />
          )}

          {mode === 'tickets' && modules.tickets && (
            <TicketsWorkspace
              space={space}
              locale={config.locale}
              refreshSignal={refreshSignal}
              initialTicketId={initialTicketId}
              onConsumeInitialTicket={onConsumeInitialTicket}
              onOpenTerminal={modules.terminal ? () => setMode('terminal') : undefined}
              onOpenGit={modules.git ? () => setMode('git') : undefined}
              onConfigChanged={onConfigChanged}
              onToast={onToast}
            />
          )}

          {mode === 'tasks' && modules.tasks && (
            <TasksWorkspace
              space={space}
              allSpaces={config.spaces}
              refreshSignal={refreshSignal}
              onJumpToFile={(_sid, rel) => {
                setSelected(space.id);
                setJumpRelPath(rel);
                if (modules.docs) setMode('docs');
              }}
              onToast={onToast}
            />
          )}

          {mode === 'terminal' && modules.terminal && available && target && !managed && (
            <TerminalWorkspace key={selected} space={target} config={config} onToast={onToast} />
          )}

          {mode === 'linked_notes' && modules.grimoires && linkedGrimoire && (
            <GrimoireWorkspace
              space={linkedGrimoire}
              allSpaces={config.spaces}
              refreshSignal={refreshSignal}
              onConfigChanged={onConfigChanged}
              onToast={onToast}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
