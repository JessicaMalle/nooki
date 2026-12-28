import { ArrowDown, ArrowUp } from 'lucide-react';
import { SshEntryIcon } from '@/components/ssh/SshEntryIcon';
import {
  formatBytes,
  formatTimestamp,
  isDirLike,
  type SortColumn,
  type SortDirection,
} from '@/components/ssh/sshFormat';
import type { RemoteDirEntry } from '@/types';

interface SshListViewProps {
  entries: RemoteDirEntry[];
  selectedPaths: Set<string>;
  sortColumn: SortColumn;
  sortDirection: SortDirection;
  onToggleSort: (col: SortColumn) => void;
  onSelect: (entry: RemoteDirEntry, multi: boolean) => void;
  onOpen: (entry: RemoteDirEntry) => void;
  onContextMenu: (entry: RemoteDirEntry, x: number, y: number) => void;
}

export function SshListView({
  entries,
  selectedPaths,
  sortColumn,
  sortDirection,
  onToggleSort,
  onSelect,
  onOpen,
  onContextMenu,
}: SshListViewProps) {
  const renderSortIcon = (col: SortColumn) => {
    if (sortColumn !== col) return null;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1" />
    );
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto scroller">
      <table className="w-full text-xs border-collapse select-none">
        <thead
          className="sticky top-0 z-10 border-b text-[11px] font-medium text-[var(--text-muted)]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <tr>
            <th className="text-left px-4 py-2">
              <button
                type="button"
                onClick={() => onToggleSort('name')}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Nom {renderSortIcon('name')}
              </button>
            </th>
            <th className="text-right px-3 py-2 w-24">
              <button
                type="button"
                onClick={() => onToggleSort('size')}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Taille {renderSortIcon('size')}
              </button>
            </th>
            <th className="text-left px-3 py-2 w-32">
              <button
                type="button"
                onClick={() => onToggleSort('modified_at')}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Modifié {renderSortIcon('modified_at')}
              </button>
            </th>
            <th className="text-left px-3 py-2 w-36">
              <button
                type="button"
                onClick={() => onToggleSort('permissions')}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Droits {renderSortIcon('permissions')}
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.length === 0 ? (
            <tr>
              <td colSpan={4} className="py-16 text-center text-[var(--text-muted)]">
                Ce dossier est vide.
              </td>
            </tr>
          ) : (
            entries.map((entry) => {
              const selected = selectedPaths.has(entry.path);
              return (
                <tr
                  key={entry.path}
                  onClick={(e) => onSelect(entry, e.metaKey || e.ctrlKey)}
                  onDoubleClick={() => onOpen(entry)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onContextMenu(entry, e.clientX, e.clientY);
                  }}
                  className={`border-b cursor-pointer transition-colors ${
                    selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-elevated)]'
                  } ${entry.is_hidden ? 'opacity-65' : ''}`}
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <td className="px-4 py-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <SshEntryIcon entry={entry} />
                      <span className="truncate font-medium">{entry.name}</span>
                      {entry.symlink_target && (
                        <span className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                          → {entry.symlink_target}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-[11px] text-[var(--text-secondary)]">
                    {isDirLike(entry) ? '—' : formatBytes(entry.size)}
                  </td>
                  <td className="px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
                    {formatTimestamp(entry.modified_at)}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                    {entry.permissions_display}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
