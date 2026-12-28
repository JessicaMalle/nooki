import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Check, CheckSquare, Send, Sparkles } from 'lucide-react';
import { AppIconProvider, NookiIcon } from '@/context/AppIconContext';
import { AppearanceProvider } from '@/context/AppearanceContext';
import { useNookiSync } from '@/hooks/useNookiSync';
import { api } from '@/lib/tauri';
import type { NookiConfig } from '@/types';

export function QuickCaptureWindow() {
  const [config, setConfig] = useState<NookiConfig | null>(null);
  const [mode, setMode] = useState<'dump' | 'task'>('dump');
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [targetSpaceId, setTargetSpaceId] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api
      .getNookiConfig()
      .then((cfg) => {
        setConfig(cfg);
        const firstTaskable = cfg.spaces.find((s) => s.kind !== 'sanctuary');
        if (firstTaskable) setTargetSpaceId(firstTaskable.id);
      })
      .catch(() => {});
  }, []);

  useNookiSync({
    onConfigUpdated: (cfg) => setConfig(cfg),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void getCurrentWindow().close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      if (mode === 'dump') {
        await api.addDumpEntry(trimmed, category.trim() || undefined);
      } else if (targetSpaceId) {
        await api.addSpaceTask({ spaceId: targetSpaceId, text: trimmed });
      }
      setDone(true);
      setText('');
      window.setTimeout(() => {
        void getCurrentWindow().close();
      }, 450);
    } finally {
      setSaving(false);
    }
  };

  const taskableSpaces = (config?.spaces ?? []).filter((s) => s.kind !== 'sanctuary');

  return (
    <AppearanceProvider
      theme={config?.theme ?? 'system'}
      preset={config?.theme_preset}
      readingFont={config?.reading_font}
      readingFontSize={config?.reading_font_size}
    >
      <AppIconProvider iconId={config?.app_icon} theme={config?.theme ?? 'system'} syncDock={false}>
    <div
      className="h-screen w-screen flex flex-col p-4 gap-3"
      style={{ backgroundColor: 'var(--bg-zen)', color: 'var(--text-primary)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <NookiIcon alt="Nooki" className="w-6 h-6 rounded-lg object-cover" />
          <span className="text-xs font-semibold">Capture rapide Nooki</span>
        </div>

        <div
          className="inline-flex p-0.5 rounded-xl border text-[11px]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => setMode('dump')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium cursor-pointer ${
              mode === 'dump' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Pensée (Sas)
          </button>
          <button
            type="button"
            onClick={() => setMode('task')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium cursor-pointer ${
              mode === 'task' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <CheckSquare className="w-3 h-3" />
            Tâche
          </button>
        </div>
      </div>

      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSubmit();
          }
        }}
        placeholder={
          mode === 'dump'
            ? 'Dépose ta pensée ici… (⌘↵ pour enregistrer, Esc pour fermer)'
            : 'Nouvelle tâche (#tag, @2026-12-30)…'
        }
        className="flex-1 w-full rounded-2xl border p-3.5 text-sm bg-[var(--bg-surface)] outline-none resize-none leading-relaxed"
        style={{ borderColor: 'var(--border-subtle)' }}
      />

      <div className="flex items-center justify-between gap-2">
        {mode === 'dump' ? (
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Catégorie optionnelle…"
            className="flex-1 px-3 py-1.5 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        ) : (
          <select
            value={targetSpaceId}
            onChange={(e) => setTargetSpaceId(e.target.value)}
            className="flex-1 px-3 py-1.5 rounded-xl border text-xs bg-[var(--bg-surface)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {taskableSpaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.emoji || (s.kind === 'project' ? '📚' : '📓')} {s.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          disabled={!text.trim() || saving}
          onClick={() => void handleSubmit()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
          style={{ background: 'var(--brand-gradient)' }}
        >
          {done ? (
            <>
              <Check className="w-3.5 h-3.5" />
              Enregistré
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              Enregistrer (⌘↵)
            </>
          )}
        </button>
      </div>
    </div>
    </AppIconProvider>
    </AppearanceProvider>
  );
}
