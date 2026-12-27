import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookPlus,
  Check,
  CheckSquare,
  ExternalLink,
  FolderPlus,
  Globe,
  Loader2,
  Monitor,
  Moon,
  Palette,
  Settings,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import { useModules } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import type {
  InitialsMode,
  ProjectOpState,
  RepoSummary,
  SpaceEntry,
  ThemeMode,
} from '@/types';

export type ActiveNavTarget =
  | { kind: 'sanctuary' }
  | { kind: 'tasks' }
  | { kind: 'forge' }
  | { kind: 'space'; spaceId: string };

interface NookiRailProps {
  spaces: SpaceEntry[];
  repoSummaries: Map<string, RepoSummary>;
  activeTarget: ActiveNavTarget;
  opsBySpace: Record<string, ProjectOpState>;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  theme: ThemeMode;
  openDumpCount: number;
  openTasksCount: number;
  onSelectTarget: (target: ActiveNavTarget) => void;
  onOpenPalette: () => void;
  onAddProject: () => void;
  onAddGrimoire: () => void;
  onCustomizeSpace: (spaceId: string) => void;
  onDetachSpace: (spaceId: string) => void;
  onOpenSanctuaryWindow: () => void;
  onRemoveSpace: (spaceId: string) => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
}

interface ContextMenuState {
  space: SpaceEntry;
  x: number;
  y: number;
}

/**
 * Centered rail slot with an edge active indicator pill that never shifts tile alignment.
 */
function RailSlot({
  active,
  children,
}: {
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="relative w-full flex items-center justify-center shrink-0">
      <span
        aria-hidden="true"
        className={`absolute left-0 w-[3px] rounded-r-full transition-all duration-150 ${
          active ? 'h-5 opacity-100' : 'h-0 opacity-0'
        }`}
        style={{ backgroundColor: 'var(--accent)' }}
      />
      {children}
    </div>
  );
}

export function NookiRail({
  spaces,
  repoSummaries,
  activeTarget,
  opsBySpace,
  spaceIcons,
  initialsMode,
  theme,
  openDumpCount,
  openTasksCount,
  onSelectTarget,
  onOpenPalette,
  onAddProject,
  onAddGrimoire,
  onCustomizeSpace,
  onDetachSpace,
  onOpenSanctuaryWindow,
  onRemoveSpace,
  onCycleTheme,
  onOpenSettings,
}: NookiRailProps) {
  const modules = useModules();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const grimoires = spaces.filter((s) => s.kind === 'grimoire');
  const projects = spaces.filter((s) => s.kind === 'project');
  const showProjectsZone = modules.git || modules.docs;
  const showMindZone = modules.sanctuary || modules.tasks || modules.grimoires;

  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const isSpaceActive = (id: string) =>
    activeTarget.kind === 'space' && activeTarget.spaceId === id;

  return (
    <aside
      aria-label="Nooki Navigation Rail"
      className="w-[72px] shrink-0 h-full flex flex-col items-center py-3 border-r select-none overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-rail)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Top Nooki Brand — clean emblem triggering Universal Palette (⌘K) */}
      <div className="w-full flex flex-col items-center pb-3 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Nooki — Recherche & Commandes (⌘K)"
          aria-label="Recherche universelle (⌘K)"
          className="w-10 h-10 rounded-xl overflow-hidden shadow-sm ring-1 ring-black/10 dark:ring-white/15 transition-opacity hover:opacity-90 cursor-pointer"
        >
          <img src="/nooki.png" alt="Nooki" className="w-full h-full block object-cover" />
        </button>
      </div>

      {/* Scrollable Zones 1 & 2 (scrollbar hidden so icons stay mathematically centered) */}
      <div className="flex-1 w-full overflow-y-auto rail-scroll flex flex-col items-center gap-3 pb-3">
        {/* ZONE 1: Mind & Sanctuary */}
        {showMindZone && (
          <div className="w-full flex flex-col items-center gap-2">
            <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {modules.sanctuary && (
              <RailSlot active={activeTarget.kind === 'sanctuary'}>
                <button
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'sanctuary' })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onOpenSanctuaryWindow();
                  }}
                  title={
                    openDumpCount > 0
                      ? `Sas de décharge mentale (${openDumpCount} à trier · clic droit : fenêtre Zen)`
                      : 'Sas de décharge mentale (clic droit : fenêtre Zen)'
                  }
                  aria-label="Sas de décharge mentale"
                  className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    activeTarget.kind === 'sanctuary'
                      ? 'shadow-sm text-white'
                      : 'text-[var(--accent)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border'
                  }`}
                  style={{
                    background:
                      activeTarget.kind === 'sanctuary' ? 'var(--brand-gradient)' : undefined,
                    borderColor:
                      activeTarget.kind === 'sanctuary' ? 'transparent' : 'var(--border-subtle)',
                  }}
                >
                  <Sparkles className="w-[18px] h-[18px]" aria-hidden="true" />
                  {openDumpCount > 0 && (
                    <span
                      className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white ring-2"
                      style={{
                        backgroundColor: 'var(--accent-rose)',
                        ['--tw-ring-color' as string]: 'var(--bg-rail)',
                      }}
                    >
                      {openDumpCount > 9 ? '9+' : openDumpCount}
                    </span>
                  )}
                </button>
              </RailSlot>
            )}

            {modules.tasks && (
              <RailSlot active={activeTarget.kind === 'tasks'}>
                <button
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'tasks' })}
                  title={
                    openTasksCount > 0
                      ? `Toutes mes tâches (${openTasksCount} ouvertes)`
                      : 'Toutes mes tâches'
                  }
                  aria-label="Toutes mes tâches"
                  className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    activeTarget.kind === 'tasks'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <CheckSquare className="w-[18px] h-[18px]" aria-hidden="true" />
                  {openTasksCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2"
                      style={{
                        backgroundColor: 'var(--accent)',
                        ['--tw-ring-color' as string]: 'var(--bg-rail)',
                      }}
                    />
                  )}
                </button>
              </RailSlot>
            )}

            {modules.grimoires && (
              <>
                {grimoires.map((g) => {
                  const active = isSpaceActive(g.id);
                  return (
                    <RailSlot key={g.id} active={active}>
                      <button
                        type="button"
                        onClick={() => onSelectTarget({ kind: 'space', spaceId: g.id })}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ space: g, x: e.clientX, y: e.clientY });
                        }}
                        title={`${g.name} (Grimoire)`}
                        aria-label={g.name}
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-base transition-colors cursor-pointer border ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                            : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                        }`}
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        }}
                      >
                        <span>{g.emoji || '📓'}</span>
                      </button>
                    </RailSlot>
                  );
                })}
                <RailSlot>
                  <button
                    type="button"
                    onClick={onAddGrimoire}
                    title="Nouveau / Ouvrir un Grimoire"
                    aria-label="Ajouter un Grimoire"
                    className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <BookPlus className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>
                </RailSlot>
              </>
            )}
          </div>
        )}

        {/* ZONE 2: Code Projects */}
        {showProjectsZone && (
          <div className="w-full flex flex-col items-center gap-2">
            <div className="w-7 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {projects.map((proj) => {
              const active = isSpaceActive(proj.id);
              const op = opsBySpace[proj.id];
              const summary = repoSummaries.get(proj.id);
              const isBusy = Boolean(op && (op.committing || op.pushing || op.pulling || op.fetching));
              const iconUrl = spaceIcons[proj.id];
              const LucideIcon = iconUrl ? null : getLucideIconById(proj.lucide_icon);
              const bg = proj.color || '#7c3aed';
              const fg = getContrastForeground(bg);
              const initials = computeProjectInitials(proj.name, initialsMode);
              const hasDrift = (summary?.code_commits_since_doc ?? 0) > 0;
              const dirty = (summary?.code_dirty_count ?? 0) + (summary?.doc_dirty_count ?? 0);

              return (
                <RailSlot key={proj.id} active={active}>
                  <button
                    type="button"
                    onClick={() => onSelectTarget({ kind: 'space', spaceId: proj.id })}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ space: proj, x: e.clientX, y: e.clientY });
                    }}
                    title={`${proj.name}${summary?.branch ? ` (${summary.branch})` : ''}${dirty > 0 ? ` · ${dirty} modif(s)` : ''}${hasDrift ? ' · doc en drift' : ''}`}
                    aria-label={proj.name}
                    className={`relative w-10 h-10 rounded-xl flex items-center justify-center font-semibold text-xs transition-all cursor-pointer ${
                      active
                        ? 'shadow-md opacity-100'
                        : 'opacity-85 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor: iconUrl ? 'var(--bg-surface)' : bg,
                      color: fg,
                    }}
                  >
                    {iconUrl ? (
                      <img
                        src={iconUrl}
                        alt={proj.name}
                        className="w-full h-full block object-cover rounded-xl"
                      />
                    ) : LucideIcon ? (
                      <LucideIcon className="w-[18px] h-[18px]" aria-hidden="true" />
                    ) : (
                      <span>{initials}</span>
                    )}

                    {/* Status indicator: top-right for dirty count, bottom-right for op/drift */}
                    {dirty > 0 && !isBusy && (
                      <span
                        className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white ring-2"
                        style={{
                          backgroundColor: 'var(--accent-strong)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      >
                        {dirty > 99 ? '99+' : dirty}
                      </span>
                    )}

                    {isBusy ? (
                      <span
                        className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[var(--bg-surface)] flex items-center justify-center shadow ring-2"
                        style={{ ['--tw-ring-color' as string]: 'var(--bg-rail)' }}
                      >
                        <Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--accent)]" />
                      </span>
                    ) : op?.badge === 'done' ? (
                      <span
                        className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-white ring-2"
                        style={{
                          backgroundColor: 'var(--status-success)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      >
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    ) : op?.badge === 'error' ? (
                      <span
                        className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-white ring-2"
                        style={{
                          backgroundColor: 'var(--status-danger)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      >
                        <AlertCircle className="w-2.5 h-2.5" />
                      </span>
                    ) : hasDrift ? (
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2"
                        style={{
                          backgroundColor: 'var(--status-warning)',
                          ['--tw-ring-color' as string]: 'var(--bg-rail)',
                        }}
                      />
                    ) : null}
                  </button>
                </RailSlot>
              );
            })}

            <RailSlot>
              <button
                type="button"
                onClick={onAddProject}
                title="Ajouter, scanner, initialiser ou cloner un projet Git"
                aria-label="Ajouter un projet"
                className="w-10 h-10 rounded-xl flex items-center justify-center border border-dashed text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <FolderPlus className="w-[17px] h-[17px]" aria-hidden="true" />
              </button>
            </RailSlot>
          </div>
        )}
      </div>

      {/* ZONE 3: Forge & System — uniform 40x40 icons, zero redundant search icon */}
      <div
        className="w-full flex flex-col items-center gap-1.5 pt-2.5 border-t shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {modules.forge && (
          <RailSlot active={activeTarget.kind === 'forge'}>
            <button
              type="button"
              onClick={() => onSelectTarget({ kind: 'forge' })}
              title="Forge (GitNook & GitHub)"
              aria-label="Forge GitNook et GitHub"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                activeTarget.kind === 'forge'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Globe className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          </RailSlot>
        )}

        <RailSlot>
          <button
            type="button"
            onClick={onCycleTheme}
            title={`Thème : ${theme}`}
            aria-label="Changer de thème"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <ThemeIcon className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </RailSlot>

        <RailSlot>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Paramètres & Modules"
            aria-label="Paramètres"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </RailSlot>
      </div>

      {/* Right-click context menu on space tiles */}
      {menu && (
        <div
          role="menu"
          className="fixed z-50 min-w-[196px] rounded-xl border p-1.5 shadow-xl text-xs"
          style={{
            top: Math.min(menu.y, window.innerHeight - 160),
            left: Math.min(menu.x + 8, window.innerWidth - 216),
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] truncate">
            {menu.space.name}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDetachSpace(menu.space.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)]" />
            Détacher dans une fenêtre
          </button>
          {menu.space.kind === 'project' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCustomizeSpace(menu.space.id);
                setMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
              Apparence & icône
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRemoveSpace(menu.space.id);
              setMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
            style={{ color: 'var(--status-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Retirer de Nooki
          </button>
        </div>
      )}
    </aside>
  );
}
