import { SshEntryIcon } from '@/components/ssh/SshEntryIcon';
import type { RemoteDirEntry } from '@/types';

interface SshGridViewProps {
  entries: RemoteDirEntry[];
  selectedPaths: Set<string>;
  onSelect: (entry: RemoteDirEntry, multi: boolean) => void;
  onOpen: (entry: RemoteDirEntry) => void;
  onContextMenu: (entry: RemoteDirEntry, x: number, y: number) => void;
}

export function SshGridView({
  entries,
  selectedPaths,
  onSelect,
  onOpen,
  onContextMenu,
}: SshGridViewProps) {
  if (entries.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
        Ce dossier est vide.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroller p-5">
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 select-none">
        {entries.map((entry) => {
          const selected = selectedPaths.has(entry.path);
          return (
            <button
              key={entry.path}
              type="button"
              onClick={(e) => onSelect(entry, e.metaKey || e.ctrlKey)}
              onDoubleClick={() => onOpen(entry)}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(entry, e.clientX, e.clientY);
              }}
              className={`flex flex-col items-center gap-2 p-3 rounded-2xl border transition-all cursor-pointer ${
                selected
                  ? 'ring-2 ring-[var(--accent)] border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-transparent hover:bg-[var(--bg-elevated)] hover:border-[var(--border-subtle)]'
              } ${entry.is_hidden ? 'opacity-65' : ''}`}
            >
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center"
                style={{ backgroundColor: 'var(--bg-surface)' }}
              >
                <SshEntryIcon entry={entry} className="w-7 h-7" />
              </div>
              <span className="text-[11.5px] font-medium text-center leading-tight line-clamp-2 break-all w-full">
                {entry.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
