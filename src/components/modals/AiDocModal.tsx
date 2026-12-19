import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FilePlus,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { buildDocNookAiPrompt } from '@/lib/aiPrompt';
import { computeLineDiff } from '@/lib/diff';
import { api } from '@/lib/tauri';
import type { AiDocResult, DocPageMeta } from '@/types';

interface AiDocModalProps {
  open: boolean;
  repoId: string;
  repoName: string;
  activeRelPath: string | null;
  currentBody: string;
  availableDirs: Array<{ path: string; label: string }>;
  onClose: () => void;
  onOpenSettings: () => void;
  onApplyEdit: (nextBody: string) => void;
  onCreatedPage: (relPath: string) => void;
}

export function AiDocModal({
  open,
  repoId,
  repoName,
  activeRelPath,
  currentBody,
  availableDirs,
  onClose,
  onOpenSettings,
  onApplyEdit,
  onCreatedPage,
}: AiDocModalProps) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<'edit' | 'generate'>(activeRelPath ? 'edit' : 'generate');
  const [instruction, setInstruction] = useState('');
  const [sectionDir, setSectionDir] = useState(availableDirs[0]?.path || 'docs');
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<AiDocResult | null>(null);
  const [genTitle, setGenTitle] = useState('');
  const [genIcon, setGenIcon] = useState('📄');
  const [error, setError] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const agentRequestRef = useRef(0);
  const savingRef = useRef(false);
  const availableDirsRef = useRef(availableDirs);
  availableDirsRef.current = availableDirs;

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(buildDocNookAiPrompt(repoName, locale));
      setCopiedRules(true);
      window.setTimeout(() => setCopiedRules(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  useEffect(() => {
    savingRef.current = false;
    setSaving(false);
    if (open) {
      agentRequestRef.current += 1;
      setRunning(false);
      setTab(activeRelPath ? 'edit' : 'generate');
      setInstruction('');
      setSectionDir(availableDirsRef.current[0]?.path || 'docs');
      setResult(null);
      setError(null);
    } else {
      agentRequestRef.current += 1;
      setRunning(false);
    }
  }, [open, activeRelPath]);

  useEffect(() => {
    if (!open) return;
    setSectionDir((current) =>
      availableDirs.some((dir) => dir.path === current)
        ? current
        : availableDirs[0]?.path || 'docs'
    );
  }, [availableDirs, open]);

  const selectTab = (next: 'edit' | 'generate') => {
    agentRequestRef.current += 1;
    savingRef.current = false;
    setSaving(false);
    setRunning(false);
    setTab(next);
    setResult(null);
    setError(null);
  };

  const diffLines = useMemo(() => {
    if (!result || tab !== 'edit') return [];
    return computeLineDiff(currentBody, result.markdown_body);
  }, [result, tab, currentBody]);

  const runAgent = async (customPrompt?: string) => {
    const promptToRun = (customPrompt ?? instruction).trim();
    if (!promptToRun || savingRef.current) return;
    if (tab === 'edit' && !activeRelPath) return;

    const requestId = ++agentRequestRef.current;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      if (tab === 'edit' && activeRelPath) {
        const res = await api.aiEditDocPage({
          repoId,
          relPath: activeRelPath,
          currentBody,
          instruction: promptToRun,
        });
        if (requestId !== agentRequestRef.current) return;
        setResult(res);
      } else {
        const res = await api.aiGenerateDocPage({
          repoId,
          sectionDir,
          instruction: promptToRun,
        });
        if (requestId !== agentRequestRef.current) return;
        setResult(res);
        setGenTitle(res.title || 'Documentation');
        setGenIcon(res.icon || '📄');
      }
    } catch (e) {
      if (requestId === agentRequestRef.current) setError(String(e));
    } finally {
      if (requestId === agentRequestRef.current) setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!result || savingRef.current) return;
    if (tab === 'edit') {
      onApplyEdit(result.markdown_body);
      onClose();
      return;
    }

    const requestId = ++agentRequestRef.current;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const title = genTitle.trim() || result.title || 'Documentation';
      const icon = genIcon.trim() || result.icon || '📄';
      const meta: DocPageMeta = {
        title,
        icon,
        status: 'draft',
        order: 20,
        tags: result.tags ?? [],
      };
      const relPath = await api.createPageWithContent({
        repoId,
        parentDir: sectionDir,
        title,
        icon,
        body: result.markdown_body,
        frontmatter: meta,
      });
      if (requestId !== agentRequestRef.current) return;
      onCreatedPage(relPath);
      onClose();
    } catch (e) {
      if (requestId === agentRequestRef.current) setError(String(e));
    } finally {
      if (requestId === agentRequestRef.current) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  const editPresets = [
    { label: t.aiModal.presetSyncCode, prompt: t.aiModal.presetSyncCodePrompt },
    { label: t.aiModal.presetPolish, prompt: t.aiModal.presetPolishPrompt },
    { label: t.aiModal.presetTranslate, prompt: t.aiModal.presetTranslatePrompt },
  ];

  const generatePresets = [
    { label: t.aiModal.presetArch, prompt: t.aiModal.presetArchPrompt },
    { label: t.aiModal.presetGuide, prompt: t.aiModal.presetGuidePrompt },
    { label: t.aiModal.presetRef, prompt: t.aiModal.presetRefPrompt },
  ];

  const presets = tab === 'edit' ? editPresets : generatePresets;

  return (
    <Modal open={open} onClose={onClose} title={t.aiModal.title} maxWidthClass="w-[740px]">
      <div className="p-6 space-y-4 overflow-y-auto scroller">
        {/* Mode Tabs + Settings shortcut */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex gap-1 p-1 rounded-xl bg-[var(--bg-elevated)] flex-1">
            <button
              type="button"
              onClick={() => selectTab('edit')}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'edit'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              {t.aiModal.tabEdit}
              {activeRelPath && (
                <span className="font-mono text-[10px] text-[var(--text-muted)] truncate max-w-[140px]">
                  ({activeRelPath.split('/').pop()})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => selectTab('generate')}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'generate'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <FilePlus className="w-3.5 h-3.5 text-[var(--accent)]" />
              {t.aiModal.tabGenerate}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] shrink-0 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Settings className="w-3.5 h-3.5" />
            {t.aiModal.openSettings}
          </button>
        </div>

        {tab === 'edit' && !activeRelPath ? (
          <div className="py-6 text-center text-sm text-[var(--text-secondary)]">
            {t.aiModal.noPageWarning}
          </div>
        ) : (
          <>
            {tab === 'generate' && (
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t.aiModal.targetSection}
                </label>
                <select
                  value={sectionDir}
                  onChange={(e) => setSectionDir(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {availableDirs.map((d) => (
                    <option key={d.path} value={d.path}>
                      {d.label} ({d.path})
                    </option>
                  ))}
                  {!availableDirs.some((d) => d.path === 'docs') && (
                    <option value="docs">docs/</option>
                  )}
                </select>
              </div>
            )}

            {/* Quick Presets */}
            <div>
              <div className="text-[11px] font-medium text-[var(--text-muted)] mb-1.5">
                {t.aiModal.presetsLabel}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setInstruction(p.prompt);
                      void runAgent(p.prompt);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors disabled:opacity-50 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Prompt textarea */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t.aiModal.instructionLabel}
              </label>
              <textarea
                rows={3}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void runAgent();
                  }
                }}
                placeholder={
                  tab === 'edit' ? t.aiModal.editPlaceholder : t.aiModal.generatePlaceholder
                }
                className="w-full px-3 py-2.5 rounded-xl border text-sm bg-[var(--bg-canvas)] resize-none outline-none focus:border-[var(--accent)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {error && (
              <div
                className="text-xs px-3 py-2.5 rounded-xl border text-[var(--status-danger)]"
                style={{ borderColor: 'var(--status-danger)' }}
              >
                {error}
              </div>
            )}

            {running && (
              <div
                className="flex items-center justify-center gap-2.5 py-8 rounded-xl border bg-[var(--bg-elevated)] text-sm text-[var(--text-secondary)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                {t.aiModal.running}
              </div>
            )}

            {/* Preview / Diff */}
            {result && !running && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {t.aiModal.previewTitle}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[11px]">
                    {result.provider_used} · {result.model_used}
                  </span>
                </div>

                {tab === 'generate' && (
                  <div className="grid grid-cols-[72px_1fr] gap-2.5">
                    <input
                      type="text"
                      value={genIcon}
                      onChange={(e) => setGenIcon(e.target.value)}
                      className="px-2 py-1.5 rounded-xl border text-center text-lg bg-[var(--bg-canvas)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                    <input
                      type="text"
                      value={genTitle}
                      onChange={(e) => setGenTitle(e.target.value)}
                      placeholder={t.aiModal.generatedTitleLabel}
                      className="px-3 py-1.5 rounded-xl border text-sm font-medium bg-[var(--bg-canvas)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                )}

                {tab === 'edit' ? (
                  <div
                    className="max-h-72 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-2.5 font-mono text-[11.5px] leading-relaxed"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className="px-1.5 whitespace-pre-wrap break-words"
                        style={{
                          backgroundColor:
                            line.type === 'add'
                              ? 'rgba(21, 128, 61, 0.14)'
                              : line.type === 'del'
                                ? 'rgba(185, 28, 28, 0.14)'
                                : 'transparent',
                          color:
                            line.type === 'add'
                              ? 'var(--status-success)'
                              : line.type === 'del'
                                ? 'var(--status-danger)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                        {line.text}
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre
                    className="max-h-72 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {result.markdown_body}
                  </pre>
                )}
              </div>
            )}

            {/* Footer actions */}
            <div
              className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyRules()}
                  title={t.workspace.copyAiPromptTooltip}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {copiedRules ? (
                    <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[var(--accent)]" />
                  )}
                  <span>{copiedRules ? t.common.copied : t.workspace.copyAiPrompt}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {result ? (
                  <>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => void runAgent()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {t.aiModal.regenerate}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleApply()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <Check className="w-4 h-4" />
                      {tab === 'edit' ? t.aiModal.applyEdit : t.aiModal.createGenerated}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={running || !instruction.trim()}
                    onClick={() => void runAgent()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <Sparkles className="w-4 h-4" />
                    {t.aiModal.runButton}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
