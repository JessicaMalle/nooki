import { useEffect, useMemo, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { computeLineDiff } from '@/lib/diff';
import { api } from '@/lib/tauri';
import type { GitCommitItem } from '@/types';

interface FileHistoryPanelProps {
  repoId: string;
  relPath: string;
  currentRaw: string;
  onClose: () => void;
  onRestored: () => void;
}

export function FileHistoryPanel({
  repoId,
  relPath,
  currentRaw,
  onClose,
  onRestored,
}: FileHistoryPanelProps) {
  const { t } = useI18n();
  const [commits, setCommits] = useState<GitCommitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<GitCommitItem | null>(null);
  const [oldContent, setOldContent] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    setLoading(true);
    setSelected(null);
    setOldContent(null);
    api
      .gitFileHistory(repoId, relPath, 30)
      .then((list) => {
        setCommits(list);
        if (list.length > 0) {
          setSelected(list[0]);
        }
      })
      .catch(() => setCommits([]))
      .finally(() => setLoading(false));
  }, [repoId, relPath]);

  useEffect(() => {
    if (!selected) {
      setOldContent(null);
      return;
    }
    api
      .gitFileAtCommit(repoId, selected.hash, relPath)
      .then(setOldContent)
      .catch(() => setOldContent(null));
  }, [repoId, relPath, selected]);

  const diffLines = useMemo(() => {
    if (oldContent === null) return [];
    return computeLineDiff(oldContent, currentRaw);
  }, [oldContent, currentRaw]);

  const handleRestore = async () => {
    if (!selected) return;
    setRestoring(true);
    try {
      await api.gitRestoreFile(repoId, selected.hash, relPath);
      onRestored();
    } finally {
      setRestoring(false);
    }
  };

  return (
    <aside
      className="w-96 shrink-0 border-l flex flex-col bg-[var(--bg-surface)]"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <History className="w-4 h-4 text-[var(--accent)]" />
          {t.history.title}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {loading ? (
        <div className="p-6 text-center text-xs text-[var(--text-muted)]">{t.common.loading}</div>
      ) : commits.length === 0 ? (
        <div className="p-6 text-center text-xs text-[var(--text-muted)]">{t.history.empty}</div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Commit list */}
          <div
            className="max-h-56 overflow-y-auto scroller p-2 space-y-1 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {commits.map((c) => {
              const active = selected?.hash === c.hash;
              const date = new Date(c.timestamp * 1000).toLocaleDateString();
              return (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => setSelected(c)}
                  className={`w-full text-left px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <div className="text-xs font-medium truncate">{c.message}</div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-0.5">
                    <span className="font-mono text-[var(--accent)]">{c.short_hash}</span>
                    <span>
                      {c.author} · {date}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Diff preview */}
          <div className="flex-1 flex flex-col min-h-0 p-3 gap-2">
            {selected && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-[var(--text-muted)]">
                  {selected.short_hash} → {t.history.currentVersion}
                </span>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleRestore()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <RotateCcw className="w-3 h-3" />
                  {t.history.restore}
                </button>
              </div>
            )}

            <div
              className="flex-1 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-2 font-mono text-[11px] leading-relaxed"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {diffLines.map((line, idx) => (
                <div
                  key={idx}
                  className="px-1.5 whitespace-pre-wrap break-words"
                  style={{
                    backgroundColor:
                      line.type === 'add'
                        ? 'rgba(21, 128, 61, 0.14)'
                        : line.type === 'del'
                          ? 'rgba(185, 28, 28, 0.14)'
                          : 'transparent',
                    color:
                      line.type === 'add'
                        ? 'var(--status-success)'
                        : line.type === 'del'
                          ? 'var(--status-danger)'
                          : 'var(--text-secondary)',
                  }}
                >
                  {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                  {line.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
