import { useState } from 'react';
import { ChevronRight, Plus, Tag, Trash2, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import type { DocPageMeta, PageStatus } from '@/types';

interface PageHeaderProps {
  repoName: string;
  relPath: string;
  isRootFile: boolean;
  meta: DocPageMeta | null;
  readOnly: boolean;
  onChangeMeta: (next: DocPageMeta) => void;
  onDeletePage?: () => void;
}

const STATUS_STYLES: Record<PageStatus, { bg: string; fg: string }> = {
  draft: { bg: 'rgba(180, 83, 9, 0.14)', fg: 'var(--status-warning)' },
  review: { bg: 'var(--accent-soft)', fg: 'var(--accent)' },
  done: { bg: 'rgba(21, 128, 61, 0.14)', fg: 'var(--status-success)' },
};

export function PageHeader({
  repoName,
  relPath,
  isRootFile,
  meta,
  readOnly,
  onChangeMeta,
  onDeletePage,
}: PageHeaderProps) {
  const { t } = useI18n();
  const [tagInput, setTagInput] = useState('');
  const [addingTag, setAddingTag] = useState(false);

  const crumbs = relPath.split('/').filter(Boolean);

  const effectiveMeta: DocPageMeta = meta ?? {
    title: relPath.split('/').pop()?.replace(/\.md$/i, '') ?? 'Untitled',
    icon: isRootFile ? '🏠' : '📄',
    status: 'draft',
    order: 50,
    tags: [],
  };

  const addTag = () => {
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned || effectiveMeta.tags.includes(cleaned)) {
      setTagInput('');
      setAddingTag(false);
      return;
    }
    onChangeMeta({ ...effectiveMeta, tags: [...effectiveMeta.tags, cleaned] });
    setTagInput('');
    setAddingTag(false);
  };

  const removeTag = (tag: string) => {
    onChangeMeta({
      ...effectiveMeta,
      tags: effectiveMeta.tags.filter((x) => x !== tag),
    });
  };

  const statusKey: PageStatus =
    effectiveMeta.status === 'review' || effectiveMeta.status === 'done'
      ? effectiveMeta.status
      : 'draft';

  return (
    <div className="mb-6 pb-5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
      {/* Breadcrumbs */}
      <div className="flex items-center justify-between gap-2 mb-4">
        <nav className="flex items-center gap-1 text-xs text-[var(--text-muted)] flex-wrap">
          <span className="font-medium text-[var(--text-secondary)]">{repoName}</span>
          {crumbs.map((seg, idx) => (
            <span key={`${seg}-${idx}`} className="inline-flex items-center gap-1">
              <ChevronRight className="w-3 h-3 opacity-60" />
              <span className={idx === crumbs.length - 1 ? 'font-mono text-[var(--text-primary)]' : ''}>
                {seg}
              </span>
            </span>
          ))}
        </nav>

        {!isRootFile && !readOnly && onDeletePage && (
          <button
            type="button"
            onClick={onDeletePage}
            title={t.common.delete}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isRootFile ? (
        <div className="flex items-center gap-3">
          <span className="text-3xl">{effectiveMeta.icon}</span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{relPath}</h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {t.workspace.rootFileNoFrontmatter}
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Notion Icon + Editable H1 Title */}
          <div className="flex items-center gap-3">
            {readOnly ? (
              <span className="text-3xl select-none">{effectiveMeta.icon || '📄'}</span>
            ) : (
              <input
                type="text"
                aria-label="Page icon"
                value={effectiveMeta.icon}
                onChange={(e) => onChangeMeta({ ...effectiveMeta, icon: e.target.value })}
                className="w-11 h-11 text-3xl text-center rounded-xl bg-transparent hover:bg-[var(--bg-elevated)] focus:bg-[var(--bg-elevated)] outline-none transition-colors"
              />
            )}

            {readOnly ? (
              <h1 className="text-3xl font-bold tracking-tight flex-1">{effectiveMeta.title}</h1>
            ) : (
              <input
                type="text"
                placeholder={t.workspace.pageTitlePlaceholder}
                value={effectiveMeta.title}
                onChange={(e) => onChangeMeta({ ...effectiveMeta, title: e.target.value })}
                className="flex-1 text-3xl font-bold tracking-tight bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            )}
          </div>

          {/* Metadata properties row (Status + Tags) */}
          <div className="flex flex-wrap items-center gap-2 mt-4">
            <select
              disabled={readOnly}
              value={statusKey}
              onChange={(e) =>
                onChangeMeta({ ...effectiveMeta, status: e.target.value as PageStatus })
              }
              className="text-xs font-medium px-2.5 py-1 rounded-full border-0 outline-none cursor-pointer disabled:cursor-default"
              style={{
                backgroundColor: STATUS_STYLES[statusKey].bg,
                color: STATUS_STYLES[statusKey].fg,
              }}
            >
              <option value="draft">{t.workspace.status.draft}</option>
              <option value="review">{t.workspace.status.review}</option>
              <option value="done">{t.workspace.status.done}</option>
            </select>

            {effectiveMeta.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Tag className="w-3 h-3 text-[var(--accent)]" />
                {tag}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => removeTag(tag)}
                    className="hover:text-[var(--status-danger)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}

            {!readOnly &&
              (addingTag ? (
                <input
                  type="text"
                  autoFocus
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onBlur={addTag}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addTag();
                    if (e.key === 'Escape') {
                      setTagInput('');
                      setAddingTag(false);
                    }
                  }}
                  placeholder={t.workspace.addTagPlaceholder}
                  className="text-xs px-2.5 py-0.5 rounded-full border bg-[var(--bg-canvas)] w-28 outline-none"
                  style={{ borderColor: 'var(--accent)' }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Tag
                </button>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
