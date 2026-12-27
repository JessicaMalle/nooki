import { Download, Loader2, Sparkles, X } from 'lucide-react';
import type { AppUpdaterState } from '@/hooks/useAppUpdater';

interface UpdateBannerProps {
  updater: AppUpdaterState;
}

export function UpdateBanner({ updater }: UpdateBannerProps) {
  const visible =
    !updater.dismissed &&
    (updater.status === 'available' ||
      updater.status === 'downloading' ||
      updater.status === 'installing');

  if (!visible || !updater.availableVersion) return null;

  const isWorking = updater.status === 'downloading' || updater.status === 'installing';

  return (
    <aside
      role="status"
      aria-label="Mise à jour Nooki disponible"
      className="fixed bottom-4 right-4 z-50 w-[340px] rounded-2xl border p-4 shadow-2xl text-xs flex flex-col gap-3"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center text-white shrink-0"
            style={{ background: 'var(--brand-gradient)' }}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <div>
            <div className="font-semibold text-[13px] text-[var(--text-primary)]">
              Nooki v{updater.availableVersion} disponible
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Version actuelle : v{updater.currentVersion}
            </div>
          </div>
        </div>

        {!isWorking && (
          <button
            type="button"
            onClick={updater.dismissBanner}
            aria-label="Fermer la notification de mise à jour"
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {updater.releaseNotes && (
        <p className="text-[11px] text-[var(--text-secondary)] line-clamp-3 leading-relaxed">
          {updater.releaseNotes}
        </p>
      )}

      {isWorking ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
              {updater.status === 'installing'
                ? 'Installation et redémarrage…'
                : 'Téléchargement sécurisé…'}
            </span>
            {updater.progressPct !== null && (
              <span className="font-mono font-semibold">{updater.progressPct}%</span>
            )}
          </div>
          <div
            className="w-full h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${updater.progressPct ?? 15}%`,
                background: 'var(--brand-gradient)',
              }}
            />
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={updater.dismissBanner}
            className="px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            Plus tard
          </button>
          <button
            type="button"
            onClick={() => void updater.installUpdate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Mettre à jour
          </button>
        </div>
      )}
    </aside>
  );
}
