import { FolderPlus, FolderSearch, Settings } from 'lucide-react';
import { NookiIcon } from '@/context/AppIconContext';
import { useI18n } from '@/i18n';

interface HomeScreenProps {
  loading: boolean;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onOpenSettings: () => void;
}

export function HomeScreen({
  loading,
  onAddLocalRepo,
  onOpenScanModal,
  onOpenSettings,
}: HomeScreenProps) {
  const { t } = useI18n();

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Minimal macOS drag header */}
      <header className="titlebar-drag h-12 shrink-0 flex items-center justify-end px-4">
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={t.home.settings}
          title={t.home.settings}
          className="titlebar-no-drag p-2 rounded-lg transition-colors hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 pb-12">
        {loading ? (
          <div className="text-sm text-[var(--text-muted)]">{t.common.loading}</div>
        ) : (
          <div className="max-w-md w-full text-center">
            <NookiIcon
              alt="Nooki"
              className="w-20 h-20 mx-auto mb-5 rounded-3xl object-cover shadow-md opacity-95"
            />
            <h1 className="text-2xl font-bold tracking-tight">{t.appName}</h1>
            <p className="text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">
              {t.home.emptyDesc}
            </p>

            <div className="mt-7 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={onAddLocalRepo}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white shadow-xs transition-all cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <FolderPlus className="w-4 h-4" />
                {t.home.addRepo}
              </button>

              <button
                type="button"
                onClick={onOpenScanModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <FolderSearch className="w-4 h-4 text-[var(--accent)]" />
                {t.home.scanFolder}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
