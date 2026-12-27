import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  ExternalLink,
  GitBranch,
  Link2,
  NotebookPen,
  Palette,
  Pencil,
  Search,
} from 'lucide-react';
import { useModules } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import { api } from '@/lib/tauri';
import type {
  NookiConfig,
  ProjectOpState,
  ProjectTabMode,
  RepoSummary,
  SpaceEntry,
} from '@/types';

const GitWorkspace = lazy(() =>
  import('@/components/git/GitWorkspace').then((m) => ({ default: m.GitWorkspace }))
);
const WorkspaceLayout = lazy(() =>
  import('@/components/workspace/WorkspaceLayout').then((m) => ({ default: m.WorkspaceLayout }))
);
const TasksWorkspace = lazy(() =>
  import('@/components/tasks/TasksWorkspace').then((m) => ({ default: m.TasksWorkspace }))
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
  onRenameSpace,
  onCustomizeSpace,
  onReposChanged,
  onActiveRepoSummaryUpdated,
  onConfigChanged,
  onToast,
}: ProjectWorkspaceProps) {
  const modules = useModules();
  const defaultTab: ProjectTabMode = initialMode ?? (modules.git ? 'git' : modules.docs ? 'docs' : 'tasks');
  const [mode, setMode] = useState<ProjectTabMode>(defaultTab);
  const [jumpRelPath, setJumpRelPath] = useState<string | null>(initialDocRelPath ?? null);
  const [linkMenuOpen, setLinkMenuOpen] = useState(false);
  const linkMenuRef = useRef<HTMLDivElement>(null);

  const grimoires = useMemo(
    () => config.spaces.filter((s) => s.kind === 'grimoire'),
    [config.spaces]
  );
  const linkedGrimoire = useMemo(
    () => grimoires.find((g) => g.id === space.linked_grimoire_id) ?? null,
    [grimoires, space.linked_grimoire_id]
  );

  useEffect(() => {
    if (!linkMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!linkMenuRef.current?.contains(e.target as Node)) setLinkMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLinkMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [linkMenuOpen]);

  useEffect(() => {
    if (initialDocRelPath) {
      setJumpRelPath(initialDocRelPath);
      if (modules.docs) setMode('docs');
    }
  }, [initialDocRelPath, modules.docs]);

  useEffect(() => {
    if (mode === 'git' && !modules.git) setMode(modules.docs ? 'docs' : 'tasks');
    else if (mode === 'docs' && !modules.docs) setMode(modules.git ? 'git' : 'tasks');
    else if (mode === 'tasks' && !modules.tasks) setMode(modules.git ? 'git' : 'docs');
    else if (mode === 'linked_notes' && (!modules.grimoires || !linkedGrimoire)) {
      setMode(modules.git ? 'git' : 'docs');
    }
  }, [mode, modules, linkedGrimoire]);

  // Cmd+1 / Cmd+2 / Cmd+3 / Cmd+4 contextual project mode switching
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '1' && modules.git) {
        e.preventDefault();
        setMode('git');
      } else if (e.key === '2' && modules.docs) {
        e.preventDefault();
        setMode('docs');
      } else if (e.key === '3' && modules.tasks) {
        e.preventDefault();
        setMode('tasks');
      } else if (e.key === '4' && modules.grimoires && linkedGrimoire) {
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
  const shortPath = formatShortPath(space.path);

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
              title={space.path}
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
          {modules.tasks && (
            <button
              type="button"
              aria-pressed={mode === 'tasks'}
              onClick={() => setMode('tasks')}
              title="Tâches projet (⌘3)"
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
          {modules.grimoires && linkedGrimoire && (
            <button
              type="button"
              aria-pressed={mode === 'linked_notes'}
              onClick={() => setMode('linked_notes')}
              title={`Grimoire privé lié : ${linkedGrimoire.name} (⌘4)`}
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

      {/* Active Mode Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Chargement du module…
            </div>
          }
        >
          {mode === 'git' && modules.git && (
            <GitWorkspace
              space={space}
              config={config}
              opState={opState}
              refreshSignal={refreshSignal}
              onPatchOp={onPatchOp}
              onOpenDocsDriftSync={(relPaths) => {
                setJumpRelPath(relPaths[0] ?? null);
                setMode('docs');
                onToast(`${relPaths.length} page(s) en drift — ouvre l'onglet Nooki IA pour synchroniser`);
              }}
              onConfigChanged={onConfigChanged}
              onToast={onToast}
            />
          )}

          {mode === 'docs' && modules.docs && (
            <WorkspaceLayout
              repos={repos}
              activeRepoId={space.id}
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

          {mode === 'tasks' && modules.tasks && (
            <TasksWorkspace
              space={space}
              allSpaces={config.spaces}
              refreshSignal={refreshSignal}
              onJumpToFile={(_sid, rel) => {
                setJumpRelPath(rel);
                if (modules.docs) setMode('docs');
              }}
              onToast={onToast}
            />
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
