import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  File,
  Folder,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { formatBytes } from '@/components/ssh/sshFormat';
import { api } from '@/lib/tauri';
import type { LocalDirEntry } from '@/types';

interface SshLocalPaneProps {
  showHidden: boolean;
  onPathChange: (localPath: string) => void;
  onUploadLocalPath: (localPath: string) => void;
  onToast: (msg: string) => void;
}

export function SshLocalPane({
  showHidden,
  onPathChange,
  onUploadLocalPath,
  onToast,
}: SshLocalPaneProps) {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<LocalDirEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const loadDir = useCallback(
    async (target?: string, pushHistory = true) => {
      setLoading(true);
      try {
        const res = await api.sshListLocalDir(target, showHidden);
        setCurrentPath(res.path);
        setEntries(res.entries);
        onPathChange(res.path);
        if (pushHistory) {
          setHistory((prev) => {
            const base = prev.slice(0, historyIdx + 1);
            if (base[base.length - 1] === res.path) return base;
            const next = [...base, res.path];
            setHistoryIdx(next.length - 1);
            return next;
          });
        }
      } catch (e) {
        onToast(String(e));
      } finally {
        setLoading(false);
      }
    },
    [showHidden, historyIdx, onPathChange, onToast]
  );

  useEffect(() => {
    void loadDir(currentPath || undefined, history.length === 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHidden]);

  const parentDir = () => {
    const clean = currentPath.replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    if (idx <= 0) return '/';
    return clean.slice(0, idx);
  };

  const canBack = historyIdx > 0;
  const canForward = historyIdx >= 0 && historyIdx < history.length - 1;

  return (
    <aside
      aria-label="Explorateur local (double panneau)"
      className="w-[300px] shrink-0 border-r flex flex-col min-h-0 overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="h-11 px-2.5 border-b flex items-center gap-1.5 shrink-0 text-xs"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <span className="font-semibold text-[11px] text-[var(--accent)] px-1 shrink-0">
          Mac
        </span>
        <button
          type="button"
          disabled={!canBack}
          onClick={() => {
            const next = historyIdx - 1;
            setHistoryIdx(next);
            void loadDir(history[next], false);
          }}
          className="p-1 rounded hover:bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
          title="Précédent"
        >
          <ArrowLeft className="w-3 h-3" />
        </button>
        <button
          type="button"
          disabled={!canForward}
          onClick={() => {
            const next = historyIdx + 1;
            setHistoryIdx(next);
            void loadDir(history[next], false);
          }}
          className="p-1 rounded hover:bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
          title="Suivant"
        >
          <ArrowRight className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => void loadDir(parentDir(), true)}
          className="p-1 rounded hover:bg-[var(--bg-surface)] cursor-pointer"
          title="Dossier parent"
        >
          <ArrowUp className="w-3 h-3" />
        </button>
        <span
          className="flex-1 min-w-0 truncate font-mono text-[10.5px] text-[var(--text-muted)]"
          title={currentPath}
        >
          {currentPath.replace(/^\/Users\/[^/]+/, '~')}
        </span>
        <button
          type="button"
          onClick={() => void loadDir(currentPath || undefined, false)}
          className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
          title="Actualiser"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto scroller p-1.5 flex flex-col gap-0.5 text-xs">
        {loading && entries.length === 0 ? (
          <div className="flex-1 flex items-center justify-center gap-1.5 text-[var(--text-muted)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
            Lecture…
          </div>
        ) : entries.length === 0 ? (
          <div className="p-4 text-[11px] text-[var(--text-muted)] italic">Dossier vide</div>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.path}
              onDoubleClick={() => {
                if (entry.is_dir) void loadDir(entry.path, true);
                else onUploadLocalPath(entry.path);
              }}
              className={`group px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)] cursor-pointer ${
                entry.is_hidden ? 'opacity-65' : ''
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {entry.is_dir ? (
                  <Folder className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                ) : (
                  <File className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="truncate text-[11.5px]">{entry.name}</span>
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {!entry.is_dir && (
                  <span className="text-[10px] font-mono text-[var(--text-muted)] group-hover:hidden">
                    {formatBytes(entry.size)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUploadLocalPath(entry.path);
                  }}
                  title={
                    entry.is_dir
                      ? 'Envoyer ce dossier vers le serveur (récursif)'
                      : 'Envoyer vers le serveur'
                  }
                  className="hidden group-hover:inline-flex p-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-strong)] hover:text-white cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
