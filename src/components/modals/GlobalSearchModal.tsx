import { useEffect, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { SearchHit } from '@/types';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectHit: (repoId: string, relPath: string) => void;
}

export function GlobalSearchModal({ open, onClose, onSelectHit }: GlobalSearchModalProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [searching, setSearching] = useState(false);
  const searchRequestRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setHits([]);
    setActiveIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) {
      searchRequestRef.current += 1;
      setSearching(false);
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      searchRequestRef.current += 1;
      setHits([]);
      setSearching(false);
      return;
    }
    const requestId = ++searchRequestRef.current;
    const timer = window.setTimeout(() => {
      setSearching(true);
      api
        .searchDocs(trimmed, 30)
        .then((res) => {
          if (requestId !== searchRequestRef.current) return;
          setHits(res);
          setActiveIdx(0);
        })
        .catch(() => {
          if (requestId === searchRequestRef.current) setHits([]);
        })
        .finally(() => {
          if (requestId === searchRequestRef.current) setSearching(false);
        });
    }, 140);
    return () => {
      window.clearTimeout(timer);
      if (requestId === searchRequestRef.current) searchRequestRef.current += 1;
    };
  }, [open, query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, Math.min(hits.length - 1, i + 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && hits[activeIdx]) {
      e.preventDefault();
      const hit = hits[activeIdx];
      onSelectHit(hit.repo_id, hit.rel_path);
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={onClose} hideHeader maxWidthClass="w-[640px]">
      <div className="flex flex-col max-h-[75vh]">
        <div
          className="flex items-center gap-3 px-4 py-3.5 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t.search.placeholder}
            className="flex-1 bg-transparent text-sm outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] font-mono">
            ESC
          </kbd>
        </div>

        <div className="overflow-y-auto scroller p-2 max-h-[420px]">
          {!query.trim() ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t.search.hint}
            </div>
          ) : searching ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t.common.loading}
            </div>
          ) : hits.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t.search.empty}
            </div>
          ) : (
            <div className="space-y-1">
              {hits.map((hit, idx) => (
                <button
                  key={`${hit.repo_id}:${hit.rel_path}`}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onSelectHit(hit.repo_id, hit.rel_path);
                    onClose();
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                    idx === activeIdx ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span>{hit.icon}</span>
                      <span className="text-sm font-medium truncate">{hit.title}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-pill)] text-[var(--accent)] shrink-0">
                        {hit.repo_icon} {hit.repo_name}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5 truncate">
                      {hit.rel_path}
                    </div>
                    {hit.snippet && (
                      <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-1">
                        {hit.snippet}
                      </p>
                    )}
                  </div>
                  {idx === activeIdx && (
                    <CornerDownLeft className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-1" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
