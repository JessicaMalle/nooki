import { useCallback, useMemo } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { MermaidDiagram } from '@/components/editor/MermaidDiagram';
import { markdownBodyToTiptapHtml } from '@/editor/markdownBridge';
import { splitMarkdownMermaidBlocks } from '@/editor/mermaidSplit';
import { resolveLocalAssetUrl } from '@/lib/tauri';

interface MarkdownReaderProps {
  repoPath: string;
  relPath: string;
  body: string;
  onNavigateMarkdown?: (targetRelPath: string) => void;
  /** Untrusted/remote content: never resolve image paths against the local
   *  filesystem (only `https:` and `data:` images are rendered). */
  disableLocalAssets?: boolean;
}

const CALLOUT_LABELS: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

function enhanceCalloutsForReadMode(html: string): string {
  return html.replace(
    /<div data-type="callout" data-callout="(note|tip|important|warning|caution)">([\s\S]*?)<\/div>/gi,
    (_full, rawKind: string, inner: string) => {
      const kind = rawKind.toLowerCase();
      const label = CALLOUT_LABELS[kind] ?? 'Note';
      return `<aside class="dn-callout" data-callout="${kind}"><div class="dn-callout-header">${label}</div><div class="dn-callout-body">${inner}</div></aside>`;
    }
  );
}

function resolveRemoteOnlyAssetUrl(src: string): string {
  const trimmed = src.trim();
  return /^(https:\/\/|data:image\/)/i.test(trimmed) ? trimmed : '';
}

function resolveRelativeDocPath(currentRelPath: string, href: string): string | null {
  const cleanHref = href.split('#')[0]?.split('?')[0]?.trim() ?? '';
  if (!cleanHref || !/\.md$/i.test(cleanHref)) return null;
  if (/^(https?:|mailto:|#)/i.test(cleanHref)) return null;

  const baseParts = currentRelPath.split('/').slice(0, -1);
  const combined = cleanHref.startsWith('/') ? [] : [...baseParts];
  for (const part of cleanHref.replace(/^\/+/, '').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') combined.pop();
    else combined.push(part);
  }
  return combined.join('/');
}

export function MarkdownReader({
  repoPath,
  relPath,
  body,
  onNavigateMarkdown,
  disableLocalAssets = false,
}: MarkdownReaderProps) {
  const segments = useMemo(() => splitMarkdownMermaidBlocks(body), [body]);

  const renderedSegments = useMemo(() => {
    const resolveAsset = (rel: string) =>
      disableLocalAssets
        ? resolveRemoteOnlyAssetUrl(rel)
        : resolveLocalAssetUrl(repoPath, relPath, rel);
    return segments.map((seg) => {
      if (seg.type === 'mermaid') return seg;
      const tiptapHtml = markdownBodyToTiptapHtml(seg.content, resolveAsset, disableLocalAssets);
      return {
        type: 'markdown' as const,
        html: enhanceCalloutsForReadMode(tiptapHtml),
      };
    });
  }, [segments, repoPath, relPath, disableLocalAssets]);

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest('a');
      if (!anchor) return;
      if (disableLocalAssets) {event.preventDefault();return;}
      const href = anchor.getAttribute('href');
      if (!href) return;

      if (/^https?:\/\//i.test(href)) {
        event.preventDefault();
        void openUrl(href);
        return;
      }

      if (href.startsWith('#')) {
        return;
      }

      const targetDoc = resolveRelativeDocPath(relPath, href);
      if (targetDoc && onNavigateMarkdown) {
        event.preventDefault();
        onNavigateMarkdown(targetDoc);
      }
    },
    [relPath, onNavigateMarkdown, disableLocalAssets]
  );

  return (
    <article className="dn-prose" onClick={handleClick}>
      {renderedSegments.map((seg, idx) =>
        seg.type === 'mermaid' ? (
          disableLocalAssets ? <pre key={idx}>{seg.code}</pre> : <MermaidDiagram key={`mermaid-${idx}`} code={seg.code} />
        ) : (
          <div
            key={`md-${idx}`}
            dangerouslySetInnerHTML={{ __html: seg.html }}
          />
        )
      )}
    </article>
  );
}
