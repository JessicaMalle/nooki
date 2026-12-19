import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Cpu, Folder, Server } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api, pickDirectory } from '@/lib/tauri';
import type { AiProvider, AppConfig, CliAvailability, Locale, ThemeMode } from '@/types';

interface SettingsModalProps {
  open: boolean;
  config: AppConfig;
  onClose: () => void;
  onSaveConfig: (next: AppConfig) => Promise<void>;
}

export function SettingsModal({ open, config, onClose, onSaveConfig }: SettingsModalProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<AppConfig>(config);
  const [cli, setCli] = useState<CliAvailability | null>(null);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState<string | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (open) {
      const current = configRef.current;
      setDraft({
        ...current,
        ai: current.ai ?? { provider: 'agy', model: '', api_key: '' },
      });
      setTestOk(null);
      setTestErr(null);
      api
        .checkAiAvailability()
        .then(setCli)
        .catch(() => setCli(null));
    }
  }, [open]);

  const providers: Array<{
    id: AiProvider;
    title: string;
    defaultModel: string;
    ready: boolean;
    needsKey: boolean;
  }> = [
    {
      id: 'agy',
      title: 'Antigravity (agy)',
      defaultModel: cli?.agy_default_model ?? 'gemini-4-hydrogen-low',
      ready: cli?.agy_available ?? true,
      needsKey: false,
    },
    {
      id: 'claude',
      title: 'Claude CLI',
      defaultModel: cli?.claude_default_model ?? 'sonnet',
      ready: cli?.claude_available ?? false,
      needsKey: false,
    },
    {
      id: 'vibe',
      title: 'Mistral Vibe',
      defaultModel: cli?.vibe_default_model ?? 'mistral-medium-3.5',
      ready: cli?.vibe_available ?? false,
      needsKey: false,
    },
    {
      id: 'gemini_api',
      title: 'Gemini API',
      defaultModel: cli?.gemini_default_model ?? 'gemini-2.5-flash',
      ready: true,
      needsKey: true,
    },
    {
      id: 'anthropic_api',
      title: 'Anthropic API',
      defaultModel: cli?.anthropic_default_model ?? 'claude-sonnet-4-5',
      ready: true,
      needsKey: true,
    },
    {
      id: 'open_ai_api',
      title: 'OpenAI API',
      defaultModel: cli?.openai_default_model ?? 'gpt-4.1-mini',
      ready: true,
      needsKey: true,
    },
    {
      id: 'mistral_api',
      title: 'Mistral API',
      defaultModel: cli?.mistral_default_model ?? 'mistral-medium-latest',
      ready: true,
      needsKey: true,
    },
  ];

  const selectedProvider = providers.find((p) => p.id === draft.ai.provider) ?? providers[0];

  const handleTestGitNook = async () => {
    setTesting(true);
    setTestOk(null);
    setTestErr(null);
    try {
      const info = await api.testGitNookConnection(draft.gitnook.url, draft.gitnook.token);
      setDraft((prev) => ({
        ...prev,
        gitnook: {
          ...prev.gitnook,
          username: info.username,
          ssh_host: info.ssh_host,
          ssh_port: info.ssh_port,
        },
      }));
      setTestOk(t.settings.connectedAs(info.username));
    } catch (e) {
      setTestErr(String(e));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSaveConfig(draft);
      onClose();
    } catch (e) {
      setTestErr(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.settings.title} maxWidthClass="w-[620px]">
      <div className="p-6 space-y-6 overflow-y-auto scroller">
        {/* AI Agent Provider (aligned with GitNook Desktop) */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--accent)]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t.settings.aiSection}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{t.settings.aiDesc}</p>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {providers.map((p) => {
              const active = draft.ai.provider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      ai: { ...draft.ai, provider: p.id },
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
                    <span className="text-xs font-semibold truncate">{p.title}</span>
                    {!p.needsKey && (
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
                    {p.defaultModel}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t.settings.aiModelLabel}
              </label>
              <input
                type="text"
                placeholder={t.settings.aiModelPlaceholder(selectedProvider.defaultModel)}
                value={draft.ai.model}
                onChange={(e) =>
                  setDraft({ ...draft, ai: { ...draft.ai, model: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {selectedProvider.needsKey && (
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t.settings.aiApiKeyLabel} ({selectedProvider.title})
                </label>
                <input
                  type="password"
                  placeholder="sk-... / AIza..."
                  value={draft.ai.api_key}
                  onChange={(e) =>
                    setDraft({ ...draft, ai: { ...draft.ai, api_key: e.target.value } })
                  }
                  className="w-full px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}
          </div>
        </section>

        {/* Appearance & Language */}
        <section
          className="space-y-3 pt-4 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t.settings.appearance}
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t.settings.themeLabel}
              </label>
              <select
                value={draft.theme}
                onChange={(e) => setDraft({ ...draft, theme: e.target.value as ThemeMode })}
                className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="system">{t.settings.themeSystem}</option>
                <option value="light">{t.settings.themeLight}</option>
                <option value="dark">{t.settings.themeDark}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t.settings.localeLabel}
              </label>
              <select
                value={draft.locale}
                onChange={(e) => setDraft({ ...draft, locale: e.target.value as Locale })}
                className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="fr">Français</option>
                <option value="en">English</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.settings.cloneDirLabel}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={draft.default_clone_dir}
                onChange={(e) => setDraft({ ...draft, default_clone_dir: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await pickDirectory(t.settings.cloneDirLabel);
                  if (dir) setDraft((p) => ({ ...p, default_clone_dir: dir }));
                }}
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Folder className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* GitNook Server */}
        <section
          className="space-y-3 pt-4 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[var(--accent)]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t.settings.gitnookSection}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{t.settings.gitnookDesc}</p>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.settings.gitnookUrl}
            </label>
            <input
              type="url"
              placeholder={t.settings.gitnookUrlPlaceholder}
              value={draft.gitnook.url}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  gitnook: { ...draft.gitnook, url: e.target.value },
                })
              }
              className="w-full px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.settings.gitnookToken}
            </label>
            <input
              type="password"
              placeholder="gnp_..."
              value={draft.gitnook.token}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  gitnook: { ...draft.gitnook, token: e.target.value },
                })
              }
              className="w-full px-3 py-2 rounded-xl border text-sm font-mono bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={testing || !draft.gitnook.url.trim() || !draft.gitnook.token.trim()}
              onClick={handleTestGitNook}
              className="px-3.5 py-1.5 rounded-xl text-xs font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {testing ? t.common.loading : t.settings.testConnection}
            </button>

            {testOk && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--status-success)] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> {testOk}
              </span>
            )}
            {testErr && <span className="text-xs text-[var(--status-danger)]">{testErr}</span>}
          </div>
        </section>

        <div className="flex justify-end gap-2 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {saving ? t.common.saving : t.common.save}
          </button>
        </div>
      </div>
    </Modal>
  );
}
