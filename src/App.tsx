import { useCallback, useEffect, useRef, useState } from 'react';
import { HomeScreen } from '@/components/home/HomeScreen';
import { CloneRepoModal } from '@/components/modals/CloneRepoModal';
import { GlobalSearchModal } from '@/components/modals/GlobalSearchModal';
import { ScanFolderModal } from '@/components/modals/ScanFolderModal';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { WorkspaceLayout } from '@/components/workspace/WorkspaceLayout';
import { useTheme } from '@/hooks/useTheme';
import { I18nProvider } from '@/i18n';
import { api, pickDirectory } from '@/lib/tauri';
import type { AppConfig, RepoSummary } from '@/types';

const DEFAULT_CONFIG: AppConfig = {
  repos: [],
  theme: 'system',
  locale: 'fr',
  default_clone_dir: '',
  gitnook: {
    url: '',
    token: '',
    username: '',
    ssh_host: '',
    ssh_port: 2222,
  },
  ai: {
    provider: 'agy',
    model: '',
    api_key: '',
  },
};

export function App() {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [jumpRelPath, setJumpRelPath] = useState<string | null>(null);

  const [scanOpen, setScanOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useTheme(config.theme);

  useEffect(() => {
    document.documentElement.lang = config.locale;
  }, [config.locale]);

  const refreshRequestRef = useRef(0);
  const refreshRepos = useCallback(async () => {
    const requestId = ++refreshRequestRef.current;
    try {
      const [list, nextConfig] = await Promise.all([api.listRepos(), api.getConfig()]);
      if (requestId !== refreshRequestRef.current) return;
      setRepos(list);
      setConfig(nextConfig);
      setError(null);
    } catch (e) {
      if (requestId === refreshRequestRef.current) setError(String(e));
    }
  }, []);

  useEffect(() => {
    Promise.all([api.getConfig(), api.listRepos()])
      .then(([cfg, list]) => {
        setConfig(cfg);
        setRepos(list);
        setError(null);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for cross-repo documentation search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAddLocalRepo = async () => {
    try {
      const dir = await pickDirectory('DocNook — Sélectionner un dépôt');
      if (!dir) return;
      const summary = await api.addLocalRepo(dir);
      setError(null);
      await refreshRepos();
      setJumpRelPath(null);
      setActiveRepoId(summary.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleRemoveRepo = async (repoId: string) => {
    try {
      await api.removeRepo(repoId);
      if (activeRepoId === repoId) {
        setActiveRepoId(null);
      }
      setError(null);
      await refreshRepos();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleSaveConfig = async (next: AppConfig) => {
    try {
      const saved = await api.updateConfig(next);
      setConfig(saved);
      setError(null);
      await refreshRepos();
    } catch (e) {
      setError(String(e));
      throw e;
    }
  };

  const handleReposChanged = useCallback(() => {
    void refreshRepos();
  }, [refreshRepos]);

  return (
    <I18nProvider locale={config.locale}>
      <div className="h-full w-full overflow-hidden">
        {activeRepoId ? (
          <WorkspaceLayout
            repos={repos}
            activeRepoId={activeRepoId}
            initialRelPath={jumpRelPath}
            onBackHome={() => {
              setActiveRepoId(null);
              setJumpRelPath(null);
              void refreshRepos();
            }}
            onSwitchRepo={(id) => {
              setJumpRelPath(null);
              setActiveRepoId(id);
            }}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onReposChanged={handleReposChanged}
          />
        ) : (
          <HomeScreen
            repos={repos}
            loading={loading}
            onOpenRepo={(id) => {
              setJumpRelPath(null);
              setActiveRepoId(id);
            }}
            onAddLocalRepo={() => void handleAddLocalRepo()}
            onOpenScanModal={() => setScanOpen(true)}
            onOpenCloneModal={() => setCloneOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onRemoveRepo={(id) => void handleRemoveRepo(id)}
          />
        )}

        <ScanFolderModal
          open={scanOpen}
          onClose={() => setScanOpen(false)}
          onImported={() => void refreshRepos()}
        />

        <CloneRepoModal
          open={cloneOpen}
          config={config}
          onClose={() => setCloneOpen(false)}
          onCloned={(repoId) => {
            void refreshRepos();
            setJumpRelPath(null);
            setActiveRepoId(repoId);
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <GlobalSearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectHit={(repoId, relPath) => {
            setJumpRelPath(relPath);
            setActiveRepoId(repoId);
          }}
        />

        <SettingsModal
          open={settingsOpen}
          config={config}
          onClose={() => setSettingsOpen(false)}
          onSaveConfig={handleSaveConfig}
        />

        {error && (
          <div
            role="alert"
            className="fixed bottom-4 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 px-4 py-2 rounded-xl border text-xs text-[var(--status-danger)] bg-[var(--bg-surface)] shadow-lg"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            {error}
          </div>
        )}
      </div>
    </I18nProvider>
  );
}

export default App;
