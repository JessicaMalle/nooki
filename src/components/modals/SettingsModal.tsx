import { useEffect, useId, useRef, useState } from 'react';
import { Cpu, RefreshCw } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { AiConfig, AiProvider, AppConfig, CliAvailability, Locale, ThemeMode } from '@/types';

const DEFAULT_AI: AiConfig = {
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
};

interface SettingsModalProps {
  open: boolean;
  config: AppConfig;
  onClose: () => void;
  onSaveConfig: (next: AppConfig) => Promise<void>;
}

export function SettingsModal({ open, config, onClose, onSaveConfig }: SettingsModalProps) {
  const { t } = useI18n();
  const baseId = useId();
  const [draft, setDraft] = useState<AppConfig>(config);
  const [cli, setCli] = useState<CliAvailability | null>(null);
  const [refreshingCli, setRefreshingCli] = useState(false);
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
        ai: { ...DEFAULT_AI, ...(current.ai ?? {}) },
      });
      setError(null);
      api
        .checkAiAvailability()
        .then(setCli)
        .catch(() => setCli(null));
    }
  }, [open]);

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
      title: 'Ollama / Local',
      fastDefault: cli?.local_default_model ?? 'qwen2.5-coder:14b',
      reasoningDefault: cli?.local_default_model ?? 'qwen2.5-coder:14b',
      ready: true,
      needsKey: false,
      needsBaseUrl: true,
    },
  ];

  const selectedProvider = providers.find((p) => p.id === draft.ai.provider) ?? providers[0];

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSaveConfig(draft);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.settings.title} maxWidthClass="w-[620px]">
      <div className="p-6 space-y-6 overflow-y-auto scroller">
        {/* AI Harness Runtime */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[var(--accent)]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {t.settings.aiSection}
              </h2>
            </div>

            <button
              type="button"
              disabled={refreshingCli}
              onClick={() => void handleRefreshModels()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <RefreshCw className={`w-3 h-3 ${refreshingCli ? 'animate-spin' : ''}`} />
              {refreshingCli ? t.settings.aiRefreshingModels : t.settings.aiRefreshModels}
            </button>
          </div>

          <p className="text-xs text-[var(--text-secondary)]">{t.settings.aiDesc}</p>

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

          {/* 2-tier Model Routing */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`${baseId}-fast-model`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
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
                className="w-full px-3 py-2 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label
                htmlFor={`${baseId}-reasoning-model`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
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
                className="w-full px-3 py-2 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
          </div>

          {selectedProvider.needsKey && (
            <div>
              <label
                htmlFor={`${baseId}-api-key`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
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
                className="w-full px-3 py-2 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
          )}

          {selectedProvider.needsBaseUrl && (
            <div>
              <label
                htmlFor={`${baseId}-base-url`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
              >
                {t.settings.aiBaseUrlLabel}
              </label>
              <input
                id={`${baseId}-base-url`}
                type="url"
                placeholder="http://localhost:11434/v1"
                value={draft.ai.base_url}
                onChange={(e) =>
                  setDraft({ ...draft, ai: { ...draft.ai, base_url: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
          )}

          {/* Native collapsible disclosure for Harness anti-timeout budgets */}
          <details
            className="rounded-xl border bg-[var(--bg-canvas)] px-3.5 py-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <summary className="cursor-pointer select-none text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              {t.settings.aiAdvancedSummary}
            </summary>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
              <div>
                <label
                  htmlFor={`${baseId}-idle`}
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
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
                  className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-[var(--bg-surface)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${baseId}-hard`}
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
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
                  className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-[var(--bg-surface)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${baseId}-turns`}
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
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
                  className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-[var(--bg-surface)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${baseId}-concurrency`}
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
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
                  className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-[var(--bg-surface)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            </div>
          </details>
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
              <label
                htmlFor={`${baseId}-theme`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
              >
                {t.settings.themeLabel}
              </label>
              <select
                id={`${baseId}-theme`}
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
              <label
                htmlFor={`${baseId}-locale`}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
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
          </div>
        </section>

        {error && (
          <div className="text-xs text-[var(--status-danger)]" role="alert">
            {error}
          </div>
        )}

        <div
          className="flex justify-end gap-2 pt-3 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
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
