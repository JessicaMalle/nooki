import { Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import type { DocPageMeta } from '@/types';

interface PageHeaderProps {
  relPath: string;
  isRootFile: boolean;
  body: string;
  meta: DocPageMeta | null;
  readOnly: boolean;
  onChangeMeta: (next: DocPageMeta) => void;
  onDeletePage?: () => void;
}

export function PageHeader({
  relPath,
  isRootFile,
  body,
  meta,
  readOnly,
  onChangeMeta,
  onDeletePage,
}: PageHeaderProps) {
  const { t } = useI18n();

  const fallbackTitle = relPath.split('/').pop()?.replace(/\.md$/i, '') ?? 'Untitled';
  const effectiveMeta: DocPageMeta = meta ?? {
    title: fallbackTitle,
    icon: isRootFile ? '🏠' : '📄',
    status: 'draft',
    order: 50,
    tags: [],
  };

  // Root files (like README.md) often start with their own H1 — avoid duplicating the title in read mode.
  const bodyStartsWithHeading = /^\s*#\s+/.test(body) || /^\s*<div[^>]*>\s*[\s\S]*?<h1\b/i.test(body);
  if (isRootFile && readOnly && bodyStartsWithHeading) {
    return null;
  }

  return (
    <div className="mb-6">
      {isRootFile ? (
        <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)]">{relPath}</h1>
      ) : (
        <div className="flex items-start justify-between gap-3">
          {readOnly ? (
            <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] flex-1">
              {effectiveMeta.title}
            </h1>
          ) : (
            <input
              type="text"
              placeholder={t.workspace.pageTitlePlaceholder}
              value={effectiveMeta.title}
              onChange={(e) => onChangeMeta({ ...effectiveMeta, title: e.target.value })}
              className="flex-1 text-3xl font-bold tracking-tight bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          )}

          {!readOnly && onDeletePage && (
            <button
              type="button"
              onClick={onDeletePage}
              title={t.common.delete}
              aria-label={t.common.delete}
              className="mt-1 p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
