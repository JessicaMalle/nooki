import type { TocHeading } from '@/editor/markdownBridge';
import { useI18n } from '@/i18n';

interface TableOfContentsProps {
  headings: TocHeading[];
  onJumpToHeading: (index: number) => void;
}

export function TableOfContents({ headings, onJumpToHeading }: TableOfContentsProps) {
  const { t } = useI18n();

  return (
    <aside
      className="hidden xl:flex flex-col w-56 shrink-0 border-l px-4 py-6 overflow-y-auto scroller"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-3">
        {t.workspace.toc}
      </div>

      {headings.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">{t.workspace.tocEmpty}</p>
      ) : (
        <nav className="space-y-1">
          {headings.map((h) => (
            <button
              key={`${h.index}-${h.text}`}
              type="button"
              onClick={() => onJumpToHeading(h.index)}
              className="block w-full text-left text-xs py-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors truncate cursor-pointer"
              style={{ paddingLeft: `${(h.level - 1) * 12}px` }}
              title={h.text}
            >
              {h.text}
            </button>
          ))}
        </nav>
      )}
    </aside>
  );
}
