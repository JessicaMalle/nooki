import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { RunHistoryItem, RunKind } from '@/types';

interface RunHistoryTabProps {
  repoId: string;
  refreshTrigger: number;
}

function formatDuration(ms: number): string {
  const secs = ms / 1000;
  return secs < 10 ? `${secs.toFixed(1)}s` : `${Math.round(secs)}s`;
}

function formatTimestamp(unixSecs: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(unixSecs * 1000));
  } catch {
    return '';
  }
}

export function RunHistoryTab({ repoId, refreshTrigger }: RunHistoryTabProps) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<RunHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!api.listHarnessRunHistory) return;
    setLoading(true);
    try {
      const list = await api.listHarnessRunHistory(repoId, 25);
      setItems(list);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [repoId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshTrigger]);

  const kindLabel = (kind: RunKind): string => {
    switch (kind) {
      case 'edit_page':
        return t.aiModal.historyKindEdit;
      case 'generate_page':
        return t.aiModal.historyKindGenerate;
      case 'bootstrap':
        return t.aiModal.historyKindBootstrap;
      case 'drift_sync':
        return t.aiModal.historyKindDrift;
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
          {t.aiModal.tabHistory} ({items.length})
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadHistory()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          {t.aiModal.historyRefresh}
        </button>
      </div>

      {items.length === 0 ? (
        <div
          className="py-8 px-4 text-center text-xs text-[var(--text-muted)] rounded-xl border border-dashed"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {t.aiModal.historyEmpty}
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.run_id}
              className="rounded-xl border p-2.5 bg-[var(--bg-canvas)] space-y-1.5 text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {item.status === 'completed' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success)] shrink-0" />
                  ) : item.status === 'partial_failure' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning)] shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-[var(--status-danger)] shrink-0" />
                  )}
                  <span className="px-1.5 py-0.2 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium shrink-0">
                    {kindLabel(item.kind)}
                  </span>
                  <span className="font-medium truncate text-[var(--text-primary)]">
                    {item.summary}
                  </span>
                </div>
                <span className="font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                  {formatDuration(item.elapsed_ms)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                <span>{formatTimestamp(item.created_at, locale)}</span>
                {item.provider_used && (
                  <span className="font-mono truncate">
                    · {item.provider_used}
                    {item.model_used ? ` (${item.model_used})` : ''}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                {item.avg_grounding_score !== null && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-[var(--bg-elevated)] font-mono text-[var(--text-secondary)]">
                    <Sparkles className="w-2.5 h-2.5 text-[var(--accent)]" />
                    {t.aiModal.sensorGrounding(item.avg_grounding_score)}
                  </span>
                )}
                {item.total_tasks > 1 && (
                  <span className="px-1.5 py-0.2 rounded bg-[var(--bg-elevated)] font-mono text-[var(--text-secondary)]">
                    {item.succeeded_tasks}/{item.total_tasks}
                  </span>
                )}
                {item.input_tokens !== null && item.output_tokens !== null && (
                  <span className="px-1.5 py-0.2 rounded bg-[var(--bg-elevated)] font-mono text-[var(--text-secondary)]">
                    {t.aiModal.historyTokens(item.input_tokens, item.output_tokens)}
                  </span>
                )}
                {item.used_fallback && (
                  <span
                    className="px-1.5 py-0.2 rounded font-medium"
                    style={{
                      backgroundColor: 'rgba(217, 119, 6, 0.14)',
                      color: 'var(--status-warning)',
                    }}
                  >
                    fallback
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
