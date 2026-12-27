import { useMemo } from 'react';
import { FileCode2, Loader2 } from 'lucide-react';

interface DiffViewerProps {
  title: string;
  subtitle?: string;
  diffText: string;
  loading: boolean;
  emptyContent?: React.ReactNode;
  topBanner?: React.ReactNode;
  actionBar?: React.ReactNode;
}

interface ParsedDiffLine {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'ctx';
  oldNum: number | null;
  newNum: number | null;
  text: string;
}

function parseUnifiedDiff(raw: string): ParsedDiffLine[] {
  const lines = raw.split('\n');
  const out: ParsedDiffLine[] = [];
  let oldLn = 0;
  let newLn = 0;

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
      out.push({ kind: 'hunk', oldNum: null, newNum: null, text: line });
    } else if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file') ||
      line.startsWith('commit ') ||
      line.startsWith('Author:') ||
      line.startsWith('Date:')
    ) {
      out.push({ kind: 'meta', oldNum: null, newNum: null, text: line });
    } else if (line.startsWith('+')) {
      out.push({ kind: 'add', oldNum: null, newNum: newLn++, text: line });
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', oldNum: oldLn++, newNum: null, text: line });
    } else {
      out.push({
        kind: 'ctx',
        oldNum: oldLn > 0 ? oldLn++ : null,
        newNum: newLn > 0 ? newLn++ : null,
        text: line,
      });
    }
  }
  return out;
}

export function DiffViewer({
  title,
  subtitle,
  diffText,
  loading,
  emptyContent,
  topBanner,
  actionBar,
}: DiffViewerProps) {
  const parsed = useMemo(() => parseUnifiedDiff(diffText), [diffText]);
  const hasSelection = Boolean(loading || diffText.trim());

  if (!hasSelection && emptyContent) {
    return (
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
        {topBanner}
        <div className="flex-1 flex flex-col overflow-y-auto scroller">{emptyContent}</div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
      {topBanner}
      {/* Exact h-11 (44px) bar aligning horizontally with the left Git toolbar */}
      <div
        className="h-11 px-4 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="text-xs font-mono font-semibold truncate">{title}</span>
        </div>
        {subtitle && (
          <span
            className="px-2 py-0.5 rounded-md text-[11px] font-mono text-[var(--text-muted)] shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            {subtitle}
          </span>
        )}
      </div>
      {actionBar}

      {loading ? (
        <div className="flex-1 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
          Chargement du diff…
        </div>
      ) : !diffText.trim() ? (
        <div className="flex-1 flex items-center justify-center text-sm text-[var(--text-muted)]">
          Sélectionne un fichier modifié ou un commit pour inspecter le diff.
        </div>
      ) : (
        <div className="flex-1 overflow-auto scroller font-mono text-[12px] leading-5">
          <table className="w-full border-collapse">
            <tbody>
              {parsed.map((line, idx) => {
                const bg =
                  line.kind === 'add'
                    ? 'var(--diff-add-bg)'
                    : line.kind === 'del'
                      ? 'var(--diff-del-bg)'
                      : line.kind === 'hunk'
                        ? 'var(--diff-hunk-bg)'
                        : 'transparent';
                const color =
                  line.kind === 'add'
                    ? 'var(--diff-add-text)'
                    : line.kind === 'del'
                      ? 'var(--diff-del-text)'
                      : line.kind === 'hunk'
                        ? 'var(--diff-hunk-text)'
                        : line.kind === 'meta'
                          ? 'var(--text-muted)'
                          : 'var(--text-primary)';
                return (
                  <tr key={idx} style={{ backgroundColor: bg, color }}>
                    <td className="w-10 px-2 text-right select-none text-[10px] opacity-50 align-top">
                      {line.oldNum ?? ''}
                    </td>
                    <td className="w-10 px-2 text-right select-none text-[10px] opacity-50 align-top border-r border-[var(--border-subtle)]">
                      {line.newNum ?? ''}
                    </td>
                    <td className="px-3 whitespace-pre-wrap break-all">{line.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
