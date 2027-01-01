import { ConnectAccount, guidance, type Provider } from '../forge/ConnectAccount';
import { CommitIdentity } from '../git/FirstProject';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Database,
  Download,
  Globe,
  Layers,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Server,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Terminal as TerminalIcon,
} from 'lucide-react';
import { AppIconPicker } from '@/components/modals/AppIconPicker';
import { ThemePicker } from '@/components/modals/ThemePicker';
import { getTerminalXtermTheme } from '@/components/terminal/terminalTheme';
import { Modal } from '@/components/ui/Modal';
import { useAppIcon } from '@/context/AppIconContext';
import { useAppearance } from '@/context/AppearanceContext';
import type { AppUpdaterState } from '@/hooks/useAppUpdater';
import { useI18n } from '@/i18n';
import { normalizeAppIconId } from '@/lib/appIcons';
import {
  MAX_READING_FONT_SIZE,
  MIN_READING_FONT_SIZE,
  READING_FONTS,
  clampReadingFontSize,
  normalizeReadingFont,
  normalizeThemeMode,
  normalizeThemePresetId,
} from '@/lib/themes';
import { api, pickDirectory } from '@/lib/tauri';
import type {
  AiProvider,
  AppIconId,
  CliAvailability,
  InitialsMode,
  Locale,
  ModulesConfig,
  NookiConfig,
  ReadingFontFamily,
  TerminalConfig,
  TerminalShellOption,
  TerminalThemeMode,
  ThemeMode,
  ThemePresetId,
  UnifiedAiConfig,
} from '@/types';

const DEFAULT_TERMINAL: TerminalConfig = {
  shell: '',
  font_size: 13,
  theme_mode: 'auto',
  confirm_multiline_paste: true,
};

const DEFAULT_AI: UnifiedAiConfig = {
  provider: 'agy',
  model: '',
  fast_model: '',
  reasoning_model: '',
  api_key: '',
  base_url: 'http://localhost:11434/v1',
  idle_timeout_secs: 45,
  hard_timeout_secs: 300,
  max_turns: 4,
  concurrency: 3,
  commit_language: 'fr',
  preview_before_commit: false,
};

type SettingsTab = 'general' | 'appearance' | 'modules' | 'terminal' | 'servers' | 'ai' | 'mcp';

interface SettingsModalProps {
  open: boolean;
  config: NookiConfig;
  updater?: AppUpdaterState;
  onClose: () => void;
  onSaveConfig: (next: NookiConfig) => Promise<void>;
  onToast?: (msg: string) => void;
}

const MODULE_ITEMS: Array<{ key: keyof Omit<ModulesConfig, 'onboarding_completed' | 'active_profile'>; label: string; desc: string }> = [
  { key: 'git', label: 'Client Git & AI Commits', desc: 'Diff visuel, historique, multi-remotes et commits intelligents' },
  { key: 'docs', label: 'Studio Documentation', desc: 'Éditeur Notion, schémas Mermaid, AST RepoMap et santé doc' },
  { key: 'ai_harness', label: 'Harness IA (Drift & Bootstrap)', desc: 'Synchronisation IA de la documentation et planificateur' },
  { key: 'terminal', label: 'Terminal intégré (PTY natif)', desc: 'Shell interactif multi-onglets par projet, persistant et isolé de l’IA/MCP' },
  { key: 'grimoires', label: 'Grimoires (Notes Markdown)', desc: 'Coffre local-first avec wikilinks, backlinks et 4 modes d’édition' },
  { key: 'sanctuary', label: 'Sas de décharge mentale (Zen)', desc: 'Espace apaisant + fenêtre Zen détachable et triage IA' },
  { key: 'tickets', label: 'Tickets Kanban (Jira-like)', desc: 'Tableau Kanban par projet (.nooki/ ou privé hors-Git) avec outils & Skill MCP agents' },
  { key: 'tasks', label: 'Tâches Cross-Espaces', desc: 'Vue unifiée de toutes les cases - [ ] (Grimoires + Projets)' },
  { key: 'forge', label: 'Forge (GitNook & GitHub)', desc: 'Parcourir les dépôts distants, tokens PAT, clés SSH et 2FA' },
  { key: 'ssh', label: 'Serveurs & SSH (SFTP Finder)', desc: 'Explorateur distant façon Finder, éditeur CodeMirror, transferts et terminal SSH' },
];

export function SettingsModal({
  open,
  config,
  updater,
  onClose,
  onSaveConfig,
  onToast,
}: SettingsModalProps) {
  const { t, locale } = useI18n();
  const { setPreviewIconId } = useAppIcon();
  const { setPreview, isDark, systemDark } = useAppearance();
  const baseId = useId();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [draft, setDraft] = useState<NookiConfig>(config);
  function savedCredential(kind: 'github' | 'gitnook' | 'ai') {
    if (!draft.stored_secrets?.[kind]) return null;
    return (
      <button
        type="button"
        className="text-xs underline"
        onClick={async () => {
          try {
            await api.forgetCredential(kind);
            setDraft((d) => ({
              ...d,
              stored_secrets: { ...d.stored_secrets, [kind]: false },
              [kind]: { ...d[kind], [kind === 'ai' ? 'api_key' : 'token']: '' },
            }));
          } catch (e) {
            setError(String(e));
          }
        }}
      >
        {locale === 'fr' ? 'Oublier l’identifiant enregistré dans le trousseau' : 'Forget saved credential'}
      </button>
    );
  }
  const [cli, setCli] = useState<CliAvailability | null>(null);
  const [shells, setShells] = useState<TerminalShellOption[]>([]);
  const [refreshingCli, setRefreshingCli] = useState(false);
  const [testingGn, setTestingGn] = useState(false);
  const [gnStatus, setGnStatus] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<Provider | null>(null);
  const [testingGh, setTestingGh] = useState(false);
  const [ghStatus, setGhStatus] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (open) {
      const current = configRef.current;
      setDraft({
        ...current,
        theme: normalizeThemeMode(current.theme),
        app_icon: normalizeAppIconId(current.app_icon),
        theme_preset: normalizeThemePresetId(current.theme_preset),
        reading_font: normalizeReadingFont(current.reading_font),
        reading_font_size: clampReadingFontSize(current.reading_font_size),
        ai: { ...DEFAULT_AI, ...(current.ai ?? {}) },
        terminal: { ...DEFAULT_TERMINAL, ...(current.terminal ?? {}) },
      });
      setPreview(null);
      setPreviewIconId(null);
      setError(null);
      setConnecting(null);
      setGnStatus(null);
      setGhStatus(null);
      api
        .checkAiAvailability()
        .then(setCli)
        .catch(() => setCli(null));
      api
        .terminalListShells()
        .then(setShells)
        .catch(() => setShells([]));
    } else {
      setDraft(configRef.current);
      setPreview(null);
      setPreviewIconId(null);
    }
  }, [open, setPreview, setPreviewIconId]);

  useEffect(() => {
    return () => {
      setPreview(null);
      setPreviewIconId(null);
    };
  }, [setPreview, setPreviewIconId]);

  const handleRefreshModels = async () => {
    setRefreshingCli(true);
    try {
      const next = await api.refreshAiAvailability();
      setCli(next);
    } catch {
      // ignore transient errors
    } finally {
      setRefreshingCli(false);
    }
  };

  const applyProfileToDraft = (profile: 'product_builder' | 'full' | 'dev_duo' | 'sanctuary') => {
    if (profile === 'product_builder') {
      setDraft((d) => ({
        ...d,
        ui_bridge_mode: true,
        ai: { ...d.ai, preview_before_commit: true },
        modules: {
          ...d.modules,
          git: true,
          docs: true,
          ai_harness: true,
          grimoires: true,
          sanctuary: true,
          tickets: true,
          tasks: true,
          forge: false,
          terminal: true,
          ssh: false,
          active_profile: 'product_builder',
        },
      }));
    } else if (profile === 'full') {
      setDraft((d) => ({
        ...d,
        modules: {
          ...d.modules,
          git: true,
          docs: true,
          ai_harness: true,
          grimoires: true,
          sanctuary: true,
          tickets: true,
          tasks: true,
          forge: true,
          terminal: true,
          ssh: true,
          active_profile: 'full',
        },
      }));
    } else if (profile === 'dev_duo') {
      setDraft((d) => ({
        ...d,
        ui_bridge_mode: false,
        modules: {
          ...d.modules,
          git: true,
          docs: true,
          ai_harness: true,
          grimoires: false,
          sanctuary: false,
          tickets: true,
          tasks: true,
          forge: true,
          terminal: true,
          ssh: true,
          active_profile: 'dev_duo',
        },
      }));
    } else {
      setDraft((d) => ({
        ...d,
        modules: {
          ...d.modules,
          git: false,
          docs: false,
          ai_harness: false,
          grimoires: true,
          sanctuary: true,
          tickets: false,
          tasks: true,
          forge: false,
          terminal: false,
          ssh: false,
          active_profile: 'sanctuary',
        },
      }));
    }
  };

  const providers: Array<{
    id: AiProvider;
    title: string;
    fastDefault: string;
    reasoningDefault: string;
    ready: boolean;
    needsKey: boolean;
    needsBaseUrl?: boolean;
  }> = [
    {
      id: 'agy',
      title: 'Antigravity (agy)',
      fastDefault: cli?.agy_fast_model || cli?.agy_default_model || 'gemini-4-carbon-low',
      reasoningDefault: cli?.agy_reasoning_model || 'gemini-4-carbon-medium',
      ready: cli?.agy_available ?? true,
      needsKey: false,
    },
    {
      id: 'claude',
      title: 'Claude CLI',
      fastDefault: 'haiku',
      reasoningDefault: cli?.claude_default_model ?? 'sonnet',
      ready: cli?.claude_available ?? false,
      needsKey: false,
    },
    {
      id: 'vibe',
      title: 'Mistral Vibe',
      fastDefault: cli?.vibe_default_model ?? 'mistral-medium-3.5',
      reasoningDefault: cli?.vibe_default_model ?? 'mistral-medium-3.5',
      ready: cli?.vibe_available ?? false,
      needsKey: false,
    },
    {
      id: 'gemini_api',
      title: 'Gemini API',
      fastDefault: cli?.gemini_default_model ?? 'gemini-2.5-flash',
      reasoningDefault: cli?.gemini_default_model ?? 'gemini-2.5-flash',
      ready: true,
      needsKey: true,
    },
    {
      id: 'anthropic_api',
      title: 'Anthropic API',
      fastDefault: 'claude-haiku-4-5',
      reasoningDefault: cli?.anthropic_default_model ?? 'claude-sonnet-4-5',
      ready: true,
      needsKey: true,
    },
    {
      id: 'open_ai_api',
      title: 'OpenAI API',
      fastDefault: cli?.openai_default_model ?? 'gpt-4.1-mini',
      reasoningDefault: 'gpt-4.1',
      ready: true,
      needsKey: true,
    },
    {
      id: 'mistral_api',
      title: 'Mistral API',
      fastDefault: 'mistral-small-latest',
      reasoningDefault: cli?.mistral_default_model ?? 'mistral-medium-latest',
      ready: true,
      needsKey: true,
    },
    {
      id: 'local_open_ai',
      title: 'Ollama / MLX Local',
      fastDefault: cli?.local_default_model ?? 'qwen2.5-coder:14b',
      reasoningDefault: cli?.local_default_model ?? 'qwen2.5-coder:14b',
      ready: true,
      needsKey: false,
      needsBaseUrl: true,
    },
  ];

  const selectedProvider = providers.find((p) => p.id === draft.ai.provider) ?? providers[0];

  const handleClose = () => {
    setPreview(null);
    setPreviewIconId(null);
    onClose();
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSaveConfig(draft);
      setPreview(null);
      setPreviewIconId(null);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const draftTheme = normalizeThemeMode(draft.theme);
  const draftPreset = normalizeThemePresetId(draft.theme_preset);
  const draftReadingFont = normalizeReadingFont(draft.reading_font);
  const draftReadingFontSize = clampReadingFontSize(draft.reading_font_size);

  const previewTerminalIsDark =
    draft.terminal.theme_mode === 'dark'
      ? true
      : draft.terminal.theme_mode === 'light'
        ? false
        : draftTheme === 'dark'
          ? true
          : draftTheme === 'light'
            ? false
            : systemDark;
  const previewTerminalTheme = getTerminalXtermTheme(previewTerminalIsDark, draftPreset);

  const applyAppearancePreview = (patch: {
    theme?: ThemeMode;
    preset?: ThemePresetId;
    readingFont?: ReadingFontFamily;
    readingFontSize?: number;
  }) => {
    setPreview({
      theme: patch.theme ?? draftTheme,
      preset: patch.preset ?? draftPreset,
      readingFont: patch.readingFont ?? draftReadingFont,
      readingFontSize: patch.readingFontSize ?? draftReadingFontSize,
    });
  };

  return (
    <Modal open={open} onClose={handleClose} title="Paramètres Nooki" maxWidthClass="w-[700px]">
      <div className="flex flex-col max-h-[78vh] overflow-hidden">
        {/* Tabs Navigation */}
        <div
          className="px-5 pt-3 pb-2 border-b flex flex-wrap gap-1.5 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              ['general', 'Général', Sliders],
              ['appearance', t.settings.tabAppearance, Palette],
              ['modules', 'Modules', Layers],
              ['terminal', 'Terminal', TerminalIcon],
              ['servers', 'Serveurs', Server],
              ['ai', 'IA Nooki', Cpu],
              ['mcp', 'MCP & Index', Database],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="p-6 space-y-5 overflow-y-auto scroller flex-1 text-xs">
          {tab === 'general' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor={`${baseId}-locale`}
                  className="block font-medium text-[var(--text-secondary)] mb-1"
                >
                  {t.settings.localeLabel}
                </label>
                <select
                  id={`${baseId}-locale`}
                  value={draft.locale}
                  onChange={(e) => setDraft({ ...draft, locale: e.target.value as Locale })}
                  className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor={`${baseId}-initials`}
                  className="block font-medium text-[var(--text-secondary)] mb-1"
                >
                  Initiales des tuiles projets (rail gauche)
                </label>
                <select
                  id={`${baseId}-initials`}
                  value={draft.initials_mode}
                  onChange={(e) =>
                    setDraft({ ...draft, initials_mode: e.target.value as InitialsMode })
                  }
                  className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="smart">Smart (ex. docnook → DN, my-app → MA)</option>
                  <option value="first_two">2 premières lettres (ex. DO)</option>
                  <option value="first_last">Première & dernière lettre (ex. DK)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor={`${baseId}-clone-dir`}
                  className="block font-medium text-[var(--text-secondary)] mb-1"
                >
                  Dossier par défaut pour cloner / créer des projets
                </label>
                <div className="flex gap-2">
                  <input
                    id={`${baseId}-clone-dir`}
                    type="text"
                    value={draft.default_clone_dir}
                    onChange={(e) => setDraft({ ...draft, default_clone_dir: e.target.value })}
                    placeholder="~/Projects/apps"
                    className="flex-1 px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const dir = await pickDirectory('Dossier de projets par défaut');
                      if (dir) setDraft((d) => ({ ...d, default_clone_dir: dir }));
                    }}
                    className="px-3 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    Parcourir
                  </button>
                </div>
              </div>

              <label
                className="flex items-start gap-2.5 p-3 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <input
                  type="checkbox"
                  checked={draft.ui_bridge_mode ?? true}
                  onChange={(e) => setDraft({ ...draft, ui_bridge_mode: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-[var(--text-primary)]">
                    Mode Passerelle Produit ↔ Tech (vocabulaire hybride)
                  </strong>
                  <span className="text-[var(--text-muted)]">
                    Associe les vrais termes techniques (<code>Commit</code>, <code>Push</code>,{' '}
                    <code>npm run dev</code>, <code>Ctrl+C</code>) à leur sens concret pour que les
                    profils produit et tech partagent exactement la même interface. Décoche pour un
                    mode compact 100 % dev.
                  </span>
                </span>
              </label>

              <label
                className="flex items-start gap-2.5 p-3 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <input
                  type="checkbox"
                  checked={draft.close_to_tray}
                  onChange={(e) => setDraft({ ...draft, close_to_tray: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-[var(--text-primary)]">
                    Garder Nooki dans la barre de menu macOS à la fermeture
                  </strong>
                  <span className="text-[var(--text-muted)]">
                    Fermer la fenêtre principale masque Nooki en arrière-plan pour un accès instantané
                    (Capture rapide, Sas Zen, AI Commit).
                  </span>
                </span>
              </label>

              {/* In-App Updates Card (GitHub Releases + Ed25519 signature) */}
              {updater && (
                <div
                  className="p-4 rounded-2xl border bg-[var(--bg-canvas)] space-y-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                      <div>
                        <div className="font-semibold text-sm text-[var(--text-primary)]">
                          Mises à jour Nooki
                        </div>
                        <div className="text-[11px] font-mono text-[var(--text-muted)]">
                          Version installée : v{updater.currentVersion} · GitHub Releases
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {updater.status === 'available' ? (
                        <button
                          type="button"
                          onClick={() => void updater.installUpdate()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-white cursor-pointer"
                          style={{ backgroundColor: 'var(--accent-strong)' }}
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          Installer v{updater.availableVersion}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            updater.status === 'checking' ||
                            updater.status === 'downloading' ||
                            updater.status === 'installing'
                          }
                          onClick={() => void updater.checkForUpdates(false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] font-medium cursor-pointer disabled:opacity-50"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${updater.status === 'checking' ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          {updater.status === 'checking'
                            ? 'Vérification…'
                            : 'Vérifier maintenant'}
                        </button>
                      )}
                    </div>
                  </div>

                  {updater.status === 'up-to-date' && (
                    <div className="text-[11px] text-[var(--status-success)] inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Tu utilises déjà la dernière version de Nooki.
                    </div>
                  )}

                  {(updater.status === 'downloading' || updater.status === 'installing') && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>
                          {updater.status === 'installing'
                            ? 'Installation et redémarrage…'
                            : `Téléchargement de v${updater.availableVersion}…`}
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
                  )}

                  {updater.status === 'error' && updater.error && (
                    <div className="text-[11px] text-[var(--status-warning)]">{updater.error}</div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'appearance' && (
            <div className="space-y-4">
              {/* Display Mode */}
              <div
                className="p-3.5 rounded-2xl border bg-[var(--bg-canvas)] space-y-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {t.settings.modeLabel}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {t.settings.themeLivePreview}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label={t.settings.modeLabel}
                  className="grid grid-cols-3 gap-2"
                >
                  {(
                    [
                      ['system', t.settings.themeSystem, Monitor],
                      ['light', t.settings.themeLight, Sun],
                      ['dark', t.settings.themeDark, Moon],
                    ] as const
                  ).map(([modeId, label, Icon]) => {
                    const selected = draftTheme === modeId;
                    return (
                      <button
                        key={modeId}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setDraft((d) => ({ ...d, theme: modeId }));
                          applyAppearancePreview({ theme: modeId });
                        }}
                        className={`h-10 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-medium transition-all cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                        style={{
                          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                        }}
                      >
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Curated Color Palettes */}
              <div
                className="p-3.5 rounded-2xl border bg-[var(--bg-canvas)] space-y-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {t.settings.themePresetLabel}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {t.settings.themeLivePreview}
                  </span>
                </div>
                <ThemePicker
                  value={draftPreset}
                  isDark={isDark}
                  locale={locale}
                  ariaLabel={t.settings.themePresetLabel}
                  allGroupLabel={t.settings.themeGroupAll}
                  classicGroupLabel={t.settings.themeGroupClassic}
                  devGroupLabel={t.settings.themeGroupDev}
                  funGroupLabel={t.settings.themeGroupFun}
                  surpriseLabel={t.settings.themeSurpriseMe}
                  onChange={(nextPreset) => {
                    setDraft((d) => ({ ...d, theme_preset: nextPreset }));
                    applyAppearancePreview({ preset: nextPreset });
                  }}
                />
              </div>

              {/* Reading Comfort */}
              <div
                className="p-3.5 rounded-2xl border bg-[var(--bg-canvas)] space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {t.settings.readingSectionLabel}
                  </span>
                  <span className="text-[11px] font-mono text-[var(--accent)] font-semibold">
                    {draftReadingFontSize} px
                  </span>
                </div>

                <div
                  role="radiogroup"
                  aria-label={t.settings.readingFontLabel}
                  className="grid grid-cols-3 gap-2"
                >
                  {READING_FONTS.map((font) => {
                    const selected = draftReadingFont === font.id;
                    const label =
                      font.id === 'serif'
                        ? t.settings.readingFontSerif
                        : font.id === 'mono'
                          ? t.settings.readingFontMono
                          : t.settings.readingFontSans;
                    return (
                      <button
                        key={font.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setDraft((d) => ({ ...d, reading_font: font.id }));
                          applyAppearancePreview({ readingFont: font.id });
                        }}
                        className={`py-2 px-2.5 rounded-xl border flex flex-col items-center gap-0.5 transition-all cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                        style={{
                          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                        }}
                      >
                        <span
                          className="text-base font-semibold leading-tight"
                          style={{ fontFamily: font.cssFamily }}
                        >
                          {font.sample}
                        </span>
                        <span className="text-[11px] font-medium">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-3">
                  <label
                    htmlFor={`${baseId}-reading-fontsize`}
                    className="text-[11px] text-[var(--text-muted)] shrink-0"
                  >
                    {t.settings.readingFontSizeLabel}
                  </label>
                  <input
                    id={`${baseId}-reading-fontsize`}
                    type="range"
                    min={MIN_READING_FONT_SIZE}
                    max={MAX_READING_FONT_SIZE}
                    step={1}
                    value={draftReadingFontSize}
                    onChange={(e) => {
                      const nextSize = clampReadingFontSize(Number(e.target.value));
                      setDraft((d) => ({ ...d, reading_font_size: nextSize }));
                      applyAppearancePreview({ readingFontSize: nextSize });
                    }}
                    className="flex-1 cursor-pointer"
                  />
                </div>

                <div
                  className="px-3.5 py-2.5 rounded-xl border text-[var(--text-primary)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    fontFamily: 'var(--font-reading)',
                    fontSize: `${draftReadingFontSize}px`,
                    lineHeight: 'var(--reading-line-height)',
                  }}
                >
                  {t.settings.readingPreviewText}
                </div>
              </div>

              {/* Independent App Icon Picker */}
              <AppIconPicker
                value={normalizeAppIconId(draft.app_icon)}
                onChange={(next: AppIconId) => {
                  setDraft((d) => ({ ...d, app_icon: next }));
                  setPreviewIconId(next);
                }}
              />
            </div>
          )}

          {tab === 'modules' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['product_builder', 'Product & Tech (Hybride)'],
                    ['full', 'Suite Complète'],
                    ['dev_duo', 'Dev Studio (Compact)'],
                    ['sanctuary', 'Sanctuaire & Grimoires'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => applyProfileToDraft(id)}
                    className={`px-3 py-1.5 rounded-xl border font-medium cursor-pointer ${
                      draft.modules.active_profile === id
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                    style={{
                      borderColor:
                        draft.modules.active_profile === id
                          ? 'var(--accent)'
                          : 'var(--border-subtle)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                {MODULE_ITEMS.map(({ key, label, desc }) => (
                  <label
                    key={key}
                    className="flex items-start justify-between gap-3 p-3 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">{label}</div>
                      <div className="text-[var(--text-muted)] mt-0.5">{desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.modules[key]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          modules: {
                            ...draft.modules,
                            [key]: e.target.checked,
                            active_profile: 'custom',
                          },
                        })
                      }
                      className="mt-1 w-4 h-4"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {tab === 'terminal' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor={`${baseId}-term-shell`}
                    className="block font-medium mb-1.5 text-[var(--text-secondary)]"
                  >
                    Shell utilisé pour les nouvelles sessions
                  </label>
                  <select
                    id={`${baseId}-term-shell`}
                    value={draft.terminal.shell}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        terminal: { ...draft.terminal, shell: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border bg-[var(--bg-canvas)] font-mono text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="">Shell système par défaut</option>
                    {shells.map((sh) => (
                      <option key={sh.path} value={sh.path}>
                        {sh.name} ({sh.path}){sh.is_default ? ' — défaut' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor={`${baseId}-term-theme`}
                    className="block font-medium mb-1.5 text-[var(--text-secondary)]"
                  >
                    Thème du terminal
                  </label>
                  <select
                    id={`${baseId}-term-theme`}
                    value={draft.terminal.theme_mode}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        terminal: {
                          ...draft.terminal,
                          theme_mode: e.target.value as TerminalThemeMode,
                        },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="auto">Auto (synchronisé avec Nooki)</option>
                    <option value="dark">Toujours sombre cosy</option>
                    <option value="light">Toujours clair</option>
                  </select>
                </div>
              </div>

              <div
                className="p-3.5 rounded-xl border bg-[var(--bg-canvas)] space-y-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={`${baseId}-term-fontsize`}
                    className="font-medium text-[var(--text-primary)]"
                  >
                    Taille de police (JetBrains Mono)
                  </label>
                  <span className="font-mono font-semibold text-[var(--accent)]">
                    {draft.terminal.font_size} px
                  </span>
                </div>
                <input
                  id={`${baseId}-term-fontsize`}
                  type="range"
                  min={10}
                  max={22}
                  step={1}
                  value={draft.terminal.font_size}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      terminal: { ...draft.terminal, font_size: Number(e.target.value) },
                    })
                  }
                  className="w-full cursor-pointer"
                />
                <div
                  className="px-3 py-2 rounded-lg font-mono border truncate"
                  style={{
                    fontSize: `${draft.terminal.font_size}px`,
                    backgroundColor: previewTerminalTheme.background,
                    color: previewTerminalTheme.foreground,
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <span style={{ color: previewTerminalTheme.cursor }}>➜</span>{' '}
                  <span style={{ color: previewTerminalTheme.green }}>nooki</span> git status && cargo test
                </div>
              </div>

              <label
                className="flex items-start gap-2.5 p-3 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <input
                  type="checkbox"
                  checked={draft.terminal.confirm_multiline_paste}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      terminal: {
                        ...draft.terminal,
                        confirm_multiline_paste: e.target.checked,
                      },
                    })
                  }
                  className="mt-0.5 w-4 h-4"
                />
                <span>
                  <strong className="block text-[var(--text-primary)]">
                    Confirmer avant de coller du texte multi-lignes (anti-pastejacking)
                  </strong>
                  <span className="text-[var(--text-muted)]">
                    Affiche un aperçu du contenu et permet de coller sans exécuter dès qu&apos;un
                    retour à la ligne est détecté dans le presse-papiers.
                  </span>
                </span>
              </label>

              <div
                className="p-4 rounded-2xl border bg-[var(--bg-canvas)] space-y-1.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[var(--status-success)]" aria-hidden="true" />
                  Garanties de sécurité actives par défaut
                </div>
                <ul className="list-disc pl-5 text-[var(--text-secondary)] space-y-1">
                  <li>
                    Isolation stricte : ni l&apos;IA Nooki, ni le serveur MCP, ni le rendu Markdown
                    ne peuvent créer ou piloter un terminal.
                  </li>
                  <li>
                    Hygiène des secrets : aucun token GitNook, GitHub ou clé API Nooki n&apos;est
                    injecté dans l&apos;environnement du shell.
                  </li>
                  <li>
                    Séquences OSC 52 bloquées, liens cliquables restreints à <code>⌘+clic</code> sur{' '}
                    <code>http://</code> et <code>https://</code> uniquement.
                  </li>
                  <li>
                    Arrêt propre des groupes de processus à la fermeture d&apos;onglet ou de
                    l&apos;application.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {tab === 'servers' && (
            <div className="space-y-5">
              <section className="space-y-3 rounded-2xl border border-[var(--border-subtle)] p-4">
                <h3 className="font-semibold text-sm">Connecter un compte</h3>
                <div className="flex flex-wrap gap-2">
                  {(['github', 'gitnook'] as const).map((p) => (
                    <button
                      type="button"
                      className="px-3 py-2 rounded-lg border border-[var(--border-subtle)] cursor-pointer"
                      key={p}
                      aria-pressed={p === connecting}
                      onClick={() => setConnecting(p === connecting ? null : p)}
                    >
                      {p === 'github' ? 'GitHub' : 'GitNook · Auto-hébergé'}
                    </button>
                  ))}
                </div>
                {connecting && (
                  <ConnectAccount
                    key={connecting}
                    provider={connecting}
                    onDone={async () => {
                      const cfg = await api.getNookiConfig();
                      setDraft((d) => ({
                        ...d,
                        [connecting]: cfg[connecting],
                        stored_secrets: { ...d.stored_secrets, [connecting]: true },
                      }));
                      setConnecting(null);
                      onToast?.('Compte connecté · @' + cfg[connecting].username);
                    }}
                  />
                )}
                <details>
                  <summary className="cursor-pointer">Identité Git</summary>
                  <CommitIdentity />
                </details>
              </section>
              {/* GitNook Self-Hosted Server */}
              <div
                className="p-4 rounded-2xl border space-y-3 bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[var(--accent)]" />
                    GitNook · Serveur auto-hébergé uniquement
                  </div>
                  <button
                    type="button"
                    disabled={testingGn || !draft.gitnook.url.trim()}
                    onClick={async () => {
                      setTestingGn(true);
                      setGnStatus(null);
                      try {
                        const info = await api.testGitNookConnection(draft.gitnook.url, draft.gitnook.token);
                        setDraft((d) => ({
                          ...d,
                          gitnook: {
                            ...d.gitnook,
                            username: info.username || d.gitnook.username,
                            ssh_host: info.ssh_host || d.gitnook.ssh_host,
                            ssh_port: info.ssh_port || d.gitnook.ssh_port,
                          },
                        }));
                        setGnStatus(
                          `Connecté en tant que @${info.username}${info.version ? ` (v${info.version})` : ''}`
                        );
                      } catch (e) {
                        setGnStatus(guidance(e));
                      } finally {
                        setTestingGn(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    {testingGn ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3 text-[var(--accent)]" />
                    )}
                    Tester la connexion
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="url"
                    value={draft.gitnook.url}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        stored_secrets: { ...draft.stored_secrets, gitnook: false },
                        gitnook: { ...draft.gitnook, token: '', url: e.target.value },
                      })
                    }
                    placeholder="https://git.mon-domaine.fr"
                    className="px-3 py-2 rounded-xl border font-mono bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <input
                    type="password"
                    value={draft.gitnook.token}
                    onChange={(e) =>
                      setDraft({ ...draft, gitnook: { ...draft.gitnook, token: e.target.value } })
                    }
                    placeholder="Token PAT (gnp_...)"
                    className="px-3 py-2 rounded-xl border font-mono bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  {savedCredential('gitnook')}
                  <input
                    type="text"
                    value={draft.gitnook.username}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        gitnook: { ...draft.gitnook, username: e.target.value },
                      })
                    }
                    placeholder="Nom d'utilisateur"
                    className="px-3 py-2 rounded-xl border bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <div className="grid grid-cols-[1fr_80px] gap-2">
                    <input
                      type="text"
                      value={draft.gitnook.ssh_host}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          gitnook: { ...draft.gitnook, ssh_host: e.target.value },
                        })
                      }
                      placeholder="Hôte SSH"
                      className="px-3 py-2 rounded-xl border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                    <input
                      type="number"
                      value={draft.gitnook.ssh_port}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          gitnook: { ...draft.gitnook, ssh_port: Number(e.target.value) || 2222 },
                        })
                      }
                      className="px-2.5 py-2 rounded-xl border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                </div>
                {gnStatus && <div className="text-[11px] text-[var(--accent)]">{gnStatus}</div>}
              </div>

              {/* GitHub Integration */}
              <div
                className="p-4 rounded-2xl border space-y-3 bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-sm">GitHub · Réglages avancés</div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const det = await api.detectGitHubConfig();
                          setGhStatus(
                            det.gh_installed
                              ? 'GitHub CLI détecté. Choisis GitHub ci-dessus pour confirmer le compte.'
                              : 'GitHub CLI facultatif. Connecte GitHub dans le navigateur ou relance la détection après installation.'
                          );
                        } catch (e) {
                          setGhStatus(String(e));
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      Auto-détecter
                    </button>
                    <button
                      type="button"
                      disabled={testingGh || (!draft.github.token.trim() && !draft.stored_secrets?.github)}
                      onClick={async () => {
                        setTestingGh(true);
                        try {
                          const user = await api.testGitHubConnection(draft.github.token);
                          setDraft((d) => ({ ...d, github: { ...d.github, username: user } }));
                          setGhStatus(`Connecté à GitHub en tant que @${user}`);
                        } catch (e) {
                          setGhStatus(guidance(e));
                        } finally {
                          setTestingGh(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer disabled:opacity-50"
                      style={{ borderColor: 'var(--border-strong)' }}
                    >
                      Tester
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={draft.github.username}
                    onChange={(e) =>
                      setDraft({ ...draft, github: { ...draft.github, username: e.target.value } })
                    }
                    placeholder="Username GitHub"
                    className="px-3 py-2 rounded-xl border bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <input
                    type="password"
                    value={draft.github.token}
                    onChange={(e) =>
                      setDraft({ ...draft, github: { ...draft.github, token: e.target.value } })
                    }
                    placeholder="Token PAT (ghp_...) optionnel si gh CLI"
                    className="px-3 py-2 rounded-xl border font-mono bg-[var(--bg-surface)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  {savedCredential('github')}
                </div>
                {ghStatus && <div className="text-[11px] text-[var(--accent)]">{ghStatus}</div>}
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <section className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[var(--text-secondary)]">
                  Un seul moteur IA partagé entre les AI Commits, le triage du Sas et le Harness de
                  documentation.
                </p>
                <button
                  type="button"
                  disabled={refreshingCli}
                  onClick={() => void handleRefreshModels()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer shrink-0 disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingCli ? 'animate-spin' : ''}`} />
                  {refreshingCli ? t.settings.aiRefreshingModels : t.settings.aiRefreshModels}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {providers.map((p) => {
                  const active = draft.ai.provider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          ...(draft.ai.provider === p.id ? {} : {
                            stored_secrets: { ...draft.stored_secrets, ai: false },
                            ai: { ...draft.ai, api_key: '', provider: p.id },
                          }),
                        })
                      }
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-soft)]'
                          : 'bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)]'
                      }`}
                      style={{ borderColor: active ? 'var(--accent)' : 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold truncate">{p.title}</span>
                        {!p.needsKey && !p.needsBaseUrl && (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            title={p.ready ? t.settings.aiCliReady : t.settings.aiCliMissing}
                            style={{
                              backgroundColor: p.ready
                                ? 'var(--status-success)'
                                : 'var(--status-danger)',
                            }}
                          />
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)] truncate mt-1">
                        {p.fastDefault}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor={`${baseId}-fast-model`}
                    className="block font-medium text-[var(--text-secondary)] mb-1"
                  >
                    {t.settings.aiFastModelLabel}
                  </label>
                  <input
                    id={`${baseId}-fast-model`}
                    type="text"
                    placeholder={t.settings.aiModelPlaceholder(selectedProvider.fastDefault)}
                    value={draft.ai.fast_model}
                    onChange={(e) =>
                      setDraft({ ...draft, ai: { ...draft.ai, fast_model: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </div>

                <div>
                  <label
                    htmlFor={`${baseId}-reasoning-model`}
                    className="block font-medium text-[var(--text-secondary)] mb-1"
                  >
                    {t.settings.aiReasoningModelLabel}
                  </label>
                  <input
                    id={`${baseId}-reasoning-model`}
                    type="text"
                    placeholder={t.settings.aiModelPlaceholder(selectedProvider.reasoningDefault)}
                    value={draft.ai.reasoning_model}
                    onChange={(e) =>
                      setDraft({ ...draft, ai: { ...draft.ai, reasoning_model: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </div>
              </div>

              {selectedProvider.needsKey && (
                <div>
                  <label
                    htmlFor={`${baseId}-api-key`}
                    className="block font-medium text-[var(--text-secondary)] mb-1"
                  >
                    {t.settings.aiApiKeyLabel} ({selectedProvider.title})
                  </label>
                  <input
                    id={`${baseId}-api-key`}
                    type="password"
                    placeholder="sk-... / AIza..."
                    value={draft.ai.api_key}
                    onChange={(e) =>
                      setDraft({ ...draft, ai: { ...draft.ai, api_key: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  {savedCredential('ai')}
                </div>
              )}

              {selectedProvider.needsBaseUrl && (
                <div>
                  <label
                    htmlFor={`${baseId}-base-url`}
                    className="block font-medium text-[var(--text-secondary)] mb-1"
                  >
                    {t.settings.aiBaseUrlLabel} (Ollama / MLX Server)
                  </label>
                  <input
                    id={`${baseId}-base-url`}
                    type="url"
                    placeholder="http://localhost:11434/v1"
                    value={draft.ai.base_url}
                    onChange={(e) =>
                      setDraft({ ...draft, ai: { ...draft.ai, api_key:'',base_url: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </div>
              )}

              {/* Git AI Commit Preferences */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor={`${baseId}-commit-lang`}
                    className="block font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Langue des messages AI Commit
                  </label>
                  <select
                    id={`${baseId}-commit-lang`}
                    value={draft.ai.commit_language}
                    onChange={(e) =>
                      setDraft({ ...draft, ai: { ...draft.ai, commit_language: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-xl border bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="fr">Français</option>
                    <option value="en">English</option>
                  </select>
                </div>

                <label
                  className="flex items-center gap-2 px-3 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer self-end"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <input
                    type="checkbox"
                    checked={draft.ai.preview_before_commit}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        ai: { ...draft.ai, preview_before_commit: e.target.checked },
                      })
                    }
                  />
                  <span>Toujours prévisualiser le plan avant AI Commit</span>
                </label>
              </div>

              <details
                className="rounded-xl border bg-[var(--bg-canvas)] px-3.5 py-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <summary className="cursor-pointer select-none font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                  {t.settings.aiAdvancedSummary}
                </summary>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
                  <div>
                    <label htmlFor={`${baseId}-idle`} className="block text-[11px] text-[var(--text-muted)] mb-1">
                      {t.settings.aiIdleTimeoutLabel}
                    </label>
                    <input
                      id={`${baseId}-idle`}
                      type="number"
                      min={10}
                      max={600}
                      value={draft.ai.idle_timeout_secs}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          ai: {
                            ...draft.ai,
                            idle_timeout_secs: Math.max(10, Number(e.target.value) || 45),
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${baseId}-hard`} className="block text-[11px] text-[var(--text-muted)] mb-1">
                      {t.settings.aiHardTimeoutLabel}
                    </label>
                    <input
                      id={`${baseId}-hard`}
                      type="number"
                      min={30}
                      max={1800}
                      value={draft.ai.hard_timeout_secs}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          ai: {
                            ...draft.ai,
                            hard_timeout_secs: Math.max(30, Number(e.target.value) || 300),
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${baseId}-turns`} className="block text-[11px] text-[var(--text-muted)] mb-1">
                      {t.settings.aiMaxTurnsLabel}
                    </label>
                    <input
                      id={`${baseId}-turns`}
                      type="number"
                      min={1}
                      max={20}
                      value={draft.ai.max_turns}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          ai: { ...draft.ai, max_turns: Math.max(1, Number(e.target.value) || 4) },
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${baseId}-concurrency`} className="block text-[11px] text-[var(--text-muted)] mb-1">
                      {t.settings.aiConcurrencyLabel}
                    </label>
                    <input
                      id={`${baseId}-concurrency`}
                      type="number"
                      min={1}
                      max={6}
                      value={draft.ai.concurrency}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          ai: {
                            ...draft.ai,
                            concurrency: Math.max(1, Math.min(6, Number(e.target.value) || 3)),
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border font-mono bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                </div>
              </details>
            </section>
          )}

          {tab === 'mcp' && (
            <div className="space-y-4">
              <div
                className="p-4 rounded-2xl border space-y-3 bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold text-sm flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[var(--accent)]" />
                  Confidentialité du serveur MCP (`nooki mcp`)
                </div>
                <p className="text-[var(--text-secondary)]">
                  Par défaut, les agents IA connectés en MCP (Claude Code, Cursor, Antigravity)
                  voient uniquement tes <strong>Projets</strong> (RepoMap, Docs, Drift, Tâches projet).
                  Tes Grimoires personnels et ton Sas de décharge restent <strong>strictement privés</strong>.
                </p>
                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={draft.mcp.expose_notes}
                    onChange={(e) =>
                      setDraft({ ...draft, mcp: { ...draft.mcp, expose_notes: e.target.checked } })
                    }
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="block text-[var(--text-primary)]">
                      Autoriser le MCP à lire mes Grimoires et capturer dans le Sas (opt-in)
                    </strong>
                    <span className="text-[var(--text-muted)]">
                      Active les outils MCP <code>capture_thought</code> et <code>search_grimoires</code>.
                    </span>
                  </span>
                </label>
              </div>

              <div
                className="p-4 rounded-2xl border flex items-center justify-between gap-3 bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="font-semibold text-sm">Index universel SQLite FTS5</div>
                  <div className="text-[var(--text-muted)] mt-0.5">
                    Alimente la palette ⌘K instantanée sur tous tes Projets, Grimoires et le Sas.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={async () => {
                    setReindexing(true);
                    try {
                      const count = await api.rebuildSearchIndex();
                      onToast?.(`Index FTS5 reconstruit (${count} documents indexés)`);
                    } catch (e) {
                      setError(String(e));
                    } finally {
                      setReindexing(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] font-medium cursor-pointer shrink-0 disabled:opacity-50"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reindexing ? 'animate-spin' : ''}`} />
                  Réindexer
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="text-xs text-[var(--status-danger)]" role="alert">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex justify-end gap-2 px-6 py-3.5 border-t shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {saving ? t.common.saving : t.common.save}
          </button>
        </div>
      </div>
    </Modal>
  );
}
