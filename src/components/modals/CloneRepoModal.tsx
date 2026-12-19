import { useEffect, useRef, useState } from 'react';
import { Download, Folder, Globe, Lock, Server } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api, pickDirectory } from '@/lib/tauri';
import type { AppConfig, RemoteRepoItem } from '@/types';

interface CloneRepoModalProps {
  open: boolean;
  config: AppConfig;
  onClose: () => void;
  onCloned: (repoId: string) => void;
  onOpenSettings: () => void;
}

export function CloneRepoModal({
  open,
  config,
  onClose,
  onCloned,
  onOpenSettings,
}: CloneRepoModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'url' | 'gitnook'>('url');
  const [url, setUrl] = useState('');
  const [targetDir, setTargetDir] = useState(config.default_clone_dir || '');
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [gnRepos, setGnRepos] = useState<RemoteRepoItem[]>([]);
  const [gnLoading, setGnLoading] = useState(false);
  const [gnFilter, setGnFilter] = useState('');
  const gnRequestRef = useRef(0);
  const cloneRequestRef = useRef(0);
  const cloningRef = useRef(false);

  useEffect(
    () => () => {
      cloneRequestRef.current += 1;
      gnRequestRef.current += 1;
    },
    []
  );

  const hasGitNook = Boolean(config.gitnook.url.trim() && config.gitnook.token.trim());

  useEffect(() => {
    if (open) {
      setTargetDir(config.default_clone_dir || '');
      setError(null);
    } else {
      cloneRequestRef.current += 1;
      cloningRef.current = false;
      setCloning(false);
    }
  }, [open, config.default_clone_dir]);

  useEffect(() => {
    if (!open || tab !== 'gitnook' || !hasGitNook) {
      gnRequestRef.current += 1;
      setGnLoading(false);
      return;
    }
    const requestId = ++gnRequestRef.current;
    setGnLoading(true);
    setError(null);
    api
      .listGitNookRepos()
      .then((repos) => {
        if (requestId === gnRequestRef.current) setGnRepos(repos);
      })
      .catch((e) => {
        if (requestId === gnRequestRef.current) setError(String(e));
      })
      .finally(() => {
        if (requestId === gnRequestRef.current) setGnLoading(false);
      });
    return () => {
      if (requestId === gnRequestRef.current) gnRequestRef.current += 1;
    };
  }, [open, tab, hasGitNook]);

  const handleBrowse = async () => {
    try {
      const dir = await pickDirectory(t.cloneModal.targetDir);
      if (dir) setTargetDir(dir);
    } catch (e) {
      setError(String(e));
    }
  };

  const doClone = async (repoUrl: string) => {
    if (!repoUrl.trim() || !targetDir.trim() || cloningRef.current) return;
    const requestId = ++cloneRequestRef.current;
    cloningRef.current = true;
    setCloning(true);
    setError(null);
    try {
      const summary = await api.gitCloneAndAdd(repoUrl.trim(), targetDir.trim());
      if (requestId !== cloneRequestRef.current) return;
      onCloned(summary.id);
      onClose();
    } catch (e) {
      if (requestId === cloneRequestRef.current) setError(String(e));
    } finally {
      if (requestId === cloneRequestRef.current) {
        cloningRef.current = false;
        setCloning(false);
      }
    }
  };

  const filteredGn = gnRepos.filter((r) =>
    `${r.full_name} ${r.description}`.toLowerCase().includes(gnFilter.trim().toLowerCase())
  );

  return (
    <Modal open={open} onClose={onClose} title={t.cloneModal.title} maxWidthClass="w-[620px]">
      <div className="p-6 flex flex-col gap-4">
        {/* Tabs */}
        <div className="flex gap-1 p-1 rounded-xl bg-[var(--bg-elevated)]">
          <button
            type="button"
            onClick={() => setTab('url')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
              tab === 'url'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Globe className="w-4 h-4" />
            {t.cloneModal.tabUrl}
          </button>
          <button
            type="button"
            onClick={() => setTab('gitnook')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
              tab === 'gitnook'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Server className="w-4 h-4" />
            {t.cloneModal.tabGitNook}
          </button>
        </div>

        {/* Target folder */}
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
            {t.cloneModal.targetDir}
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={targetDir}
              onChange={(e) => setTargetDir(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="button"
              onClick={handleBrowse}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Folder className="w-4 h-4" />
              {t.cloneModal.pickDir}
            </button>
          </div>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
            {error}
          </div>
        )}

        {tab === 'url' ? (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                {t.cloneModal.repoUrl}
              </label>
              <input
                type="text"
                autoFocus
                placeholder={t.cloneModal.repoUrlPlaceholder}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') doClone(url);
                }}
                className="w-full px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={!url.trim() || !targetDir.trim() || cloning}
                onClick={() => doClone(url)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Download className="w-4 h-4" />
                {cloning ? t.cloneModal.cloning : t.cloneModal.cloneButton}
              </button>
            </div>
          </div>
        ) : !hasGitNook ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
              {t.cloneModal.gitnookNotConfigured}
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {t.cloneModal.openSettings}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              type="search"
              placeholder={t.cloneModal.filterRepos}
              value={gnFilter}
              onChange={(e) => setGnFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />

            {gnLoading ? (
              <div className="py-8 text-center text-sm text-[var(--text-muted)]">
                {t.common.loading}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto scroller space-y-1.5 pr-1">
                {filteredGn.map((r) => (
                  <div
                    key={r.full_name}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium truncate">
                        {r.is_private && <Lock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />}
                        <span className="truncate">{r.full_name}</span>
                      </div>
                      {r.description && (
                        <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                          {r.description}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={cloning || !targetDir.trim()}
                      onClick={() => doClone(r.http_url)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t.cloneModal.cloneThis}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
