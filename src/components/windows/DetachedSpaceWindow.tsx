import { useCallback, useEffect, useState } from 'react';
import { GrimoireWorkspace } from '@/components/notes/GrimoireWorkspace';
import { ProjectWorkspace } from '@/components/project/ProjectWorkspace';
import { AppearanceProvider } from '@/context/AppearanceContext';
import { DragDropProvider } from '@/context/DragDropContext';
import { ModulesProvider } from '@/context/ModulesContext';
import { useNookiSync } from '@/hooks/useNookiSync';
import { I18nProvider } from '@/i18n';
import { api } from '@/lib/tauri';
import type { NookiConfig, ProjectOpState, ProjectTabMode, RepoSummary } from '@/types';

const DEFAULT_OP: ProjectOpState = {
  committing: false,
  pushing: false,
  pulling: false,
  fetching: false,
};

export function DetachedSpaceWindow({
  spaceId,
  initialMode,
}: {
  spaceId: string;
  initialMode: string;
}) {
  const [config, setConfig] = useState<NookiConfig | null>(null);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [opState, setOpState] = useState<ProjectOpState>(DEFAULT_OP);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? null : c)), 3200);
  }, []);

  const load = useCallback(async () => {
    try {
      const [cfg, list] = await Promise.all([api.getNookiConfig(), api.listRepos()]);
      setConfig(cfg);
      setRepos(list);
    } catch (e) {
      showToast(String(e));
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useNookiSync({
    onConfigUpdated: (cfg) => setConfig(cfg),
    onGitStatusChanged: (sid) => {
      if (sid === spaceId || sid?.startsWith(spaceId + '::root:')) setRefreshSignal((n) => n + 1);
    },
    onSpaceFsChanged: (ev) => {
      if (ev.space_id === spaceId || ev.space_id?.startsWith(spaceId + '::root:')) setRefreshSignal((n) => n + 1);
    },
    onTasksUpdated: (sid) => {
      if (sid === spaceId) setRefreshSignal((n) => n + 1);
    },
  });

  if (!config) {
    return (
      <div className="h-screen w-screen flex items-center justify-center text-xs text-[var(--text-muted)]">
        Chargement de la fenêtre…
      </div>
    );
  }

  const space = config.spaces.find((s) => s.id === spaceId);
  if (!space) {
    return (
      <div className="h-screen w-screen flex items-center justify-center text-sm text-[var(--text-muted)]">
        Espace introuvable.
      </div>
    );
  }

  return (
    <I18nProvider locale={config.locale}>
      <AppearanceProvider
        theme={config.theme}
        preset={config.theme_preset}
        readingFont={config.reading_font}
        readingFontSize={config.reading_font_size}
      >
        <ModulesProvider modules={config.modules}>
        <DragDropProvider>
          <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {space.kind === 'grimoire' ? (
            <GrimoireWorkspace
              space={space}
              allSpaces={config.spaces}
              refreshSignal={refreshSignal}
              isDetached
              onConfigChanged={() => void load()}
              onToast={showToast}
            />
          ) : (
            <ProjectWorkspace
              space={space}
              config={config}
              repos={repos}
              initialMode={(initialMode as ProjectTabMode) || 'docs'}
              opState={opState}
              refreshSignal={refreshSignal}
              isDetached
              onPatchOp={(_id, patch) => setOpState((prev) => ({ ...prev, ...patch }))}
              onSwitchRepo={() => {}}
              onAddLocalRepo={() => {}}
              onOpenScanModal={() => {}}
              onRemoveRepo={() => {}}
              onOpenSearch={() => {}}
              onOpenSettings={() => {}}
              onCustomizeSpace={() => {}}
              onReposChanged={() => void load()}
              onActiveRepoSummaryUpdated={(s) =>
                setRepos((prev) => prev.map((r) => (r.id === s.id ? s : r)))
              }
              onConfigChanged={() => void load()}
              onToast={showToast}
            />
          )}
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
      </ModulesProvider>
      </AppearanceProvider>
    </I18nProvider>
  );
}
