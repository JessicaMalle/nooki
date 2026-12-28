import { useEffect, useId, useState } from 'react';
import DOMPurify from 'dompurify';
import { Code2, Eye } from 'lucide-react';
import { useI18n } from '@/i18n';
import { getMermaidThemeVariables, normalizeThemePresetId } from '@/lib/themes';
import type { ThemePresetId } from '@/types';

interface MermaidDiagramProps {
  code: string;
}

function detectDarkMode(): boolean {
  if (typeof document === 'undefined') return false;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta?.content === 'dark') return true;
  if (meta?.content === 'light') return false;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function detectThemePreset(): ThemePresetId {
  if (typeof document === 'undefined') return 'nooki';
  return normalizeThemePresetId(document.documentElement.dataset.theme);
}

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null;

function loadMermaid() {
  mermaidPromise ??= import('mermaid').then((mod) => mod.default);
  return mermaidPromise;
}

function sanitizeSvg(svg: string): string {
  if (typeof (DOMPurify as unknown as { sanitize?: unknown })?.sanitize === 'function') {
    return DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true, html: true },
      ADD_TAGS: ['foreignObject'],
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
    });
  }
  return svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/\s*script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

export function MermaidDiagram({ code }: MermaidDiagramProps) {
  const { t } = useI18n();
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [dark, setDark] = useState<boolean>(detectDarkMode);
  const [preset, setPreset] = useState<ThemePresetId>(detectThemePreset);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    const syncTheme = () => {
      setDark(detectDarkMode());
      setPreset(detectThemePreset());
    };
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', syncTheme);

    const headObserver = new MutationObserver(syncTheme);
    headObserver.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['content'],
    });

    const rootObserver = new MutationObserver(syncTheme);
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => {
      mq?.removeEventListener?.('change', syncTheme);
      headObserver.disconnect();
      rootObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    void loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: getMermaidThemeVariables(preset, dark),
          flowchart: { curve: 'basis' },
          sequence: { useMaxWidth: true },
          fontFamily:
            "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif",
        });

        const renderId = `dn-mermaid-${reactId}-${Date.now()}`;
        const result = await mermaid.render(renderId, code);
        if (cancelled) return;
        setSvg(sanitizeSvg(result.svg));
      })
      .catch((err) => {
        if (cancelled) return;
        setSvg(null);
        setError(String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [code, dark, preset, reactId]);

  if (error || showCode) {
    return (
      <div className="dn-mermaid-card my-4">
        <div className="flex items-center justify-between px-3.5 py-2 border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
          <span className="font-mono uppercase tracking-wider">Mermaid</span>
          {!error && (
            <button
              type="button"
              onClick={() => setShowCode(false)}
              className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              {t.workspace.mermaidDiagram}
            </button>
          )}
        </div>
        <pre className="!m-0 !border-0 !rounded-none">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  return (
    <figure className="dn-mermaid-card group relative my-5">
      <button
        type="button"
        onClick={() => setShowCode(true)}
        className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-opacity cursor-pointer"
        style={{ borderColor: 'var(--border-subtle)' }}
        title={t.workspace.mermaidSource}
      >
        <Code2 className="w-3 h-3" />
        {t.workspace.mermaidSource}
      </button>

      {svg ? (
        <div
          className="dn-mermaid-svg overflow-x-auto p-5 flex justify-center"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">
          {t.common.loading}
        </div>
      )}
    </figure>
  );
}
