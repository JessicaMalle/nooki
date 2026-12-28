import { useCallback, useEffect, useState } from 'react';
import { SanctuaryView } from '@/components/sanctuary/SanctuaryView';
import { AppearanceProvider } from '@/context/AppearanceContext';
import { DragDropProvider } from '@/context/DragDropContext';
import { useNookiSync } from '@/hooks/useNookiSync';
import { I18nProvider } from '@/i18n';
import { api } from '@/lib/tauri';
import type { NookiConfig } from '@/types';

export function SanctuaryWindow() {
  const [config, setConfig] = useState<NookiConfig | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? null : c)), 3200);
  }, []);

  useEffect(() => {
    api
      .getNookiConfig()
      .then((cfg) => {
        setConfig(cfg);
        if (cfg.sanctuary_space_id) {
          void api.watchSpace(cfg.sanctuary_space_id).catch(() => {});
        }
      })
      .catch((e) => showToast(String(e)));
  }, [showToast]);

  useNookiSync({
    onConfigUpdated: (cfg) => setConfig(cfg),
    onDumpUpdated: () => setRefreshSignal((n) => n + 1),
    onSpaceFsChanged: (ev) => {
      if (ev.kind === 'dump') setRefreshSignal((n) => n + 1);
    },
  });

  return (
    <I18nProvider locale={config?.locale ?? 'fr'}>
      <AppearanceProvider
        theme={config?.theme ?? 'system'}
        preset={config?.theme_preset}
        readingFont={config?.reading_font}
        readingFontSize={config?.reading_font_size}
      >
        <DragDropProvider>
        <div className="h-screen w-screen flex flex-col overflow-hidden">
          <SanctuaryView
            allSpaces={config?.spaces ?? []}
            refreshSignal={refreshSignal}
            isStandaloneWindow
            onToast={showToast}
          />
          {toast && (
            <div
              className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl border text-xs shadow-lg"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {toast}
            </div>
          )}
        </div>
      </DragDropProvider>
      </AppearanceProvider>
    </I18nProvider>
  );
}
