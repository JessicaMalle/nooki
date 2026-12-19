import { useState } from 'react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  BookOpen,
  Download,
  FolderPlus,
  FolderSearch,
  GitBranch,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useI18n } from '@/i18n';
import type { RepoSummary } from '@/types';

interface HomeScreenProps {
  repos: RepoSummary[];
  loading: boolean;
  onOpenRepo: (repoId: string) => void;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onOpenCloneModal: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onRemoveRepo: (repoId: string) => void;
}

export function HomeScreen({
  repos,
  loading,
  onOpenRepo,
  onAddLocalRepo,
  onOpenScanModal,
  onOpenCloneModal,
  onOpenSearch,
  onOpenSettings,
  onRemoveRepo,
}: HomeScreenProps) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  const handleRemoveRepo = async (repo: RepoSummary) => {
    try {
      if (await confirmDialog(t.home.removeRepoConfirm(repo.name))) {
        onRemoveRepo(repo.id);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top macOS Overlay Titlebar */}
      <header
        className="titlebar-drag h-12 shrink-0 flex items-center justify-between px-4 pl-20 border-b"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-rail)' }}
      >
        <div className="flex items-center gap-2.5">
          <img src="/nooki.png" alt="Nooki" className="w-6 h-6 rounded-md object-contain" />
          <span className="font-semibold text-sm tracking-tight">{t.appName}</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-pill)] text-[var(--accent)] font-medium">
            Nook Suite
          </span>
        </div>

        <div className="titlebar-no-drag flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs border transition-colors bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Search className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{t.home.globalSearch}</span>
            <kbd className="ml-2 px-1.5 py-0.5 text-[10px] rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] font-mono">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t.home.settings}
            className="p-2 rounded-lg transition-colors hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto scroller px-8 py-8">
        <div className="max-w-6xl mx-auto">
          {/* Hero Header */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
            <div className="flex items-center gap-4">
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center border shadow-sm bg-[var(--bg-surface)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <img src="/nooki.png" alt="DocNook" className="w-11 h-11 object-contain" />
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight">{t.home.title}</h1>
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">{t.home.subtitle}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onAddLocalRepo}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium text-white transition-all shadow-sm cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <FolderPlus className="w-4 h-4" />
                {t.home.addRepo}
              </button>

              <button
                type="button"
                onClick={onOpenScanModal}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium border transition-colors bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <FolderSearch className="w-4 h-4 text-[var(--accent)]" />
                {t.home.scanFolder}
              </button>

              <button
                type="button"
                onClick={onOpenCloneModal}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium border transition-colors bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Download className="w-4 h-4 text-[var(--accent)]" />
                {t.home.cloneRepo}
              </button>
            </div>
          </div>

          {/* Repo Grid */}
          {loading ? (
            <div className="py-20 text-center text-sm text-[var(--text-muted)]">
              {t.common.loading}
            </div>
          ) : repos.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed p-12 text-center bg-[var(--bg-surface)]"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <img
                src="/nooki.png"
                alt="Nooki"
                className="w-20 h-20 mx-auto mb-4 opacity-90 object-contain"
              />
              <h2 className="text-lg font-semibold">{t.home.emptyTitle}</h2>
              <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto mt-2">
                {t.home.emptyDesc}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenScanModal}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <FolderSearch className="w-4 h-4" />
                  {t.home.scanFolder}
                </button>
                <button
                  type="button"
                  onClick={onAddLocalRepo}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <FolderPlus className="w-4 h-4" />
                  {t.home.addRepo}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {repos.map((repo) => (
                <div
                  key={repo.id}
                  className="group relative rounded-2xl border p-5 bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] transition-all flex flex-col justify-between shadow-xs hover:shadow-md cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenRepo(repo.id)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpenRepo(repo.id);
                    }
                  }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-2xl shrink-0">{repo.icon || '📚'}</span>
                        <div className="min-w-0">
                          <h3 className="font-semibold text-base truncate">{repo.name}</h3>
                          <p className="text-xs text-[var(--text-muted)] truncate font-mono">
                            {repo.path.replace(/^\/Users\/[^/]+/, '~')}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        title={t.home.removeFromLibrary}
                        aria-label={t.home.removeFromLibrary}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveRepo(repo);
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {repo.description && (
                      <p className="text-xs text-[var(--text-secondary)] mt-3 line-clamp-2">
                        {repo.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-5 pt-3 border-t flex flex-wrap items-center gap-2 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                    {repo.initialized ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                        <Sparkles className="w-3 h-3" />
                        {t.home.initialized}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] text-[var(--text-muted)] border" style={{ borderColor: 'var(--border-subtle)' }}>
                        {t.home.uninitialized}
                      </span>
                    )}

                    <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                      <BookOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      {t.home.pagesCount(repo.doc_count)}
                    </span>

                    {repo.is_git_repo ? (
                      <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] font-mono ml-auto">
                        <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
                        {repo.branch ?? 'HEAD'}
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)] ml-auto">{t.home.noGit}</span>
                    )}

                    {repo.doc_dirty_count > 0 && (
                      <span
                        className="w-full text-[11px] font-medium mt-1"
                        style={{ color: 'var(--status-warning)' }}
                      >
                        ● {t.home.docChanges(repo.doc_dirty_count)}
                        {repo.code_dirty_count > 0 && (
                          <span className="text-[var(--text-muted)] font-normal ml-2">
                            ({t.home.codeDirtyHint(repo.code_dirty_count)})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {error && (
        <div
          role="alert"
          className="mx-8 mb-4 px-4 py-2 rounded-xl border text-xs text-[var(--status-danger)]"
          style={{ borderColor: 'var(--status-danger)' }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
