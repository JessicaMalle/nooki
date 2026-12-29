import { ArrowDown, ArrowUp, CheckCircle2, RotateCw, Trash2, X, XCircle } from 'lucide-react';
import { formatBytes, formatSpeed } from '@/components/ssh/sshFormat';
import type { TransferItem } from '@/types';

interface SshTransferDrawerProps {
  open: boolean;
  items: TransferItem[];
  onClose: () => void;
  onCancel: (id: string) => void;
  onResume: (id: string) => void;
  onClearFinished: () => void;
}

export function SshTransferDrawer({
  open,
  items,
  onClose,
  onCancel,
  onResume,
  onClearFinished,
}: SshTransferDrawerProps) {
  if (!open) return null;

  const hasFinished = items.some(
    (it) => it.state === 'completed' || it.state === 'failed' || it.state === 'cancelled'
  );

  return (
    <aside
      aria-label="File de transferts SFTP"
      className="fixed bottom-4 right-4 z-40 w-[380px] max-w-[92vw] rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[380px]"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
    >
      <div
        className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 text-xs shrink-0"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <span className="font-semibold">Transferts SFTP ({items.length})</span>
        <div className="flex items-center gap-1">
          {hasFinished && (
            <button
              type="button"
              onClick={onClearFinished}
              className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
              title="Effacer les transferts terminés"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les transferts"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="overflow-y-auto scroller p-2.5 flex flex-col gap-2 text-xs">
        {items.length === 0 ? (
          <div className="py-6 text-center text-[var(--text-muted)]">
            Aucun transfert en cours.
          </div>
        ) : (
          items.map((item) => {
            const pct =
              item.bytes_total > 0
                ? Math.min(100, Math.round((item.bytes_done / item.bytes_total) * 100))
                : item.state === 'completed'
                  ? 100
                  : 0;
            const active = item.state === 'running' || item.state === 'queued';

            return (
              <div
                key={item.id}
                className="rounded-xl border p-2.5 flex flex-col gap-1.5"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {item.direction === 'upload' ? (
                      <ArrowUp className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 text-[var(--status-info)] shrink-0" />
                    )}
                    <span className="font-medium truncate">{item.file_name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.state === 'completed' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success)]" />
                    )}
                    {(item.state === 'failed' || item.state === 'cancelled') && (
                      <>
                        <button
                          type="button"
                          onClick={() => onResume(item.id)}
                          title="Réessayer depuis le début avec un fichier temporaire neuf"
                          className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--accent)] cursor-pointer"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <XCircle className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                      </>
                    )}
                    {active && (
                      <button
                        type="button"
                        onClick={() => onCancel(item.id)}
                        title="Annuler le transfert"
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {active && (
                  <div className="h-1.5 rounded-full overflow-hidden bg-[var(--bg-surface)]">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: 'var(--accent-strong)',
                      }}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono">
                  <span>
                    {formatBytes(item.bytes_done)} / {formatBytes(item.bytes_total)}
                    {item.speed_bps > 0 ? ` · ${formatSpeed(item.speed_bps)}` : ''}
                  </span>
                  <span>
                    {item.state === 'completed'
                      ? 'Terminé'
                      : item.state === 'cancelled'
                        ? 'Annulé'
                        : item.state === 'failed'
                          ? 'Échec'
                          : item.state === 'queued'
                            ? 'En file'
                            : `${pct}%`}
                  </span>
                </div>
                {item.error && (
                  <div className="text-[10px] text-[var(--status-danger)] truncate">
                    {item.error}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
