import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Star,
} from 'lucide-react';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import {
  formatShortDiskPath,
  getProjectMetrics,
  type RailFolderGroup,
} from '@/lib/projectOrganization';
import type { InitialsMode, ProjectGroup, RepoSummary, SpaceEntry } from '@/types';

export type RailTooltipData =
  | {
      kind: 'project';
      space: SpaceEntry;
      summary?: RepoSummary;
      group?: ProjectGroup;
      iconUrl?: string;
    }
  | {
      kind: 'folder';
      folder: RailFolderGroup;
    }
  | {
      kind: 'simple';
      title: string;
      subtitle?: string;
      shortcut?: string;
    };

interface RailTooltipProps {
  id: string;
  data: RailTooltipData;
  anchorTop: number;
  anchorHeight: number;
  railWidth: number;
  initialsMode: InitialsMode;
  repoSummaries: Map<string, RepoSummary>;
}

export function RailTooltip({
  id,
  data,
  anchorTop,
  anchorHeight,
  railWidth,
  initialsMode,
  repoSummaries,
}: RailTooltipProps) {
  const estimatedHeight =
    data.kind === 'project' ? 190 : data.kind === 'folder' ? 180 : 48;
  const centeredTop = anchorTop + anchorHeight / 2 - (data.kind === 'simple' ? 18 : 28);
  const clampedTop = Math.max(
    10,
    Math.min(centeredTop, Math.max(10, window.innerHeight - estimatedHeight - 12))
  );
  const left = railWidth + 10;

  if (data.kind === 'simple') {
    return (
      <div
        id={id}
        role="tooltip"
        className="nooki-tooltip fixed z-50 pointer-events-none px-3 py-1.5 rounded-xl border shadow-xl text-xs flex items-center gap-2 max-w-[260px]"
        style={{
          top: clampedTop,
          left,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div className="min-w-0">
          <div className="font-semibold text-[var(--text-primary)] truncate">{data.title}</div>
          {data.subtitle && (
            <div className="text-[11px] text-[var(--text-muted)] truncate">{data.subtitle}</div>
          )}
        </div>
        {data.shortcut && (
          <kbd
            className="px-1.5 py-0.5 rounded-md font-mono text-[10px] text-[var(--text-muted)] shrink-0 border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {data.shortcut}
          </kbd>
        )}
      </div>
    );
  }

  if (data.kind === 'folder') {
    const { group, projects, totalDirty, totalAhead, hasDrift } = data.folder;
    const folderColor = group.color || '#7c3aed';
    return (
      <div
        id={id}
        role="tooltip"
        className="nooki-tooltip fixed z-50 pointer-events-none w-[264px] rounded-2xl border p-3 shadow-2xl text-xs flex flex-col gap-2"
        style={{
          top: clampedTop,
          left,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-sm"
              style={{ backgroundColor: 'var(--bg-elevated)', color: folderColor }}
            >
              {group.emoji ? group.emoji : <Folder className="w-3.5 h-3.5" />}
            </span>
            <span className="font-semibold text-[13px] truncate">{group.name}</span>
          </div>
          <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
            {projects.length} repo{projects.length > 1 ? 's' : ''}
          </span>
        </div>

        {(totalDirty > 0 || totalAhead > 0 || hasDrift) && (
          <div className="flex flex-wrap gap-1.5">
            {totalDirty > 0 && (
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-white"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {totalDirty} modif{totalDirty > 1 ? 's' : ''}
              </span>
            )}
            {totalAhead > 0 && (
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                ↑{totalAhead} à pousser
              </span>
            )}
            {hasDrift && (
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-medium"
                style={{
                  backgroundColor: 'rgba(217, 119, 6, 0.12)',
                  color: 'var(--status-warning)',
                }}
              >
                drift doc
              </span>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          {projects.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)] italic">
              Dossier vide — glisse un projet ici
            </div>
          ) : (
            projects.slice(0, 5).map((p) => {
              const m = getProjectMetrics(repoSummaries.get(p.id));
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: p.color || folderColor }}
                    />
                    <span className="truncate text-[var(--text-secondary)] font-medium">{p.name}</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0 flex items-center gap-1">
                    {m.dirtyCount > 0 && (
                      <span className="text-[var(--accent)] font-semibold">{m.dirtyCount}m</span>
                    )}
                    {m.aheadCount > 0 && <span>↑{m.aheadCount}</span>}
                  </span>
                </div>
              );
            })
          )}
          {projects.length > 5 && (
            <div className="text-[10.5px] text-[var(--text-muted)]">
              +{projects.length - 5} autre{projects.length - 5 > 1 ? 's' : ''}…
            </div>
          )}
        </div>

        <div className="text-[10px] text-[var(--text-muted)] pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          Cliquer pour {group.collapsed ? 'déplier' : 'replier'} · Glisser un repo ici
        </div>
      </div>
    );
  }

  // Rich Project Hovercard
  const { space, summary, group, iconUrl } = data;
  const metrics = getProjectMetrics(summary);
  const LucideIcon = iconUrl ? null : getLucideIconById(space.lucide_icon);
  const bg = space.color || '#7c3aed';
  const fg = getContrastForeground(bg);
  const initials = computeProjectInitials(space.name, initialsMode);

  return (
    <div
      id={id}
      role="tooltip"
      className="nooki-tooltip fixed z-50 pointer-events-none w-[288px] rounded-2xl border p-3.5 shadow-2xl text-xs flex flex-col gap-2.5"
      style={{
        top: clampedTop,
        left,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* Header: Avatar + Name + Pinned / Group */}
      <div className="flex items-start gap-2.5">
        <div
          className="w-8 h-8 rounded-lg flex items-center justify-center font-semibold text-[11px] shrink-0 shadow-xs"
          style={{
            backgroundColor: iconUrl ? 'var(--bg-elevated)' : bg,
            color: fg,
          }}
        >
          {iconUrl ? (
            <img src={iconUrl} alt="" className="w-full h-full block object-cover rounded-lg" />
          ) : LucideIcon ? (
            <LucideIcon className="w-4 h-4" aria-hidden="true" />
          ) : (
            <span>{initials}</span>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-semibold text-[13.5px] truncate text-[var(--text-primary)]">
              {space.name}
            </span>
            {space.pinned && (
              <Star className="w-3 h-3 fill-amber-400 text-amber-500 shrink-0" aria-hidden="true" />
            )}
          </div>
          <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate mt-0.5">
            {formatShortDiskPath(space.path)}
          </div>
        </div>
      </div>

      {/* Metadata pills: Branch + Group + Docs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {summary?.branch && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-medium"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
          >
            <GitBranch className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
            {summary.branch}
          </span>
        )}

        {group && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium border"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {group.emoji ? (
              <span>{group.emoji}</span>
            ) : (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: group.color || '#7c3aed' }}
              />
            )}
            <span className="truncate max-w-[100px]">{group.name}</span>
          </span>
        )}

        {summary && summary.doc_count > 0 && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] text-[var(--text-muted)]"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <BookOpen className="w-3 h-3" aria-hidden="true" />
            {summary.doc_count} doc{summary.doc_count > 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Live Git & Doc Health Status */}
      <div className="flex flex-wrap items-center gap-1.5">
        {metrics.dirtyCount > 0 && (
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-semibold text-white"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {metrics.dirtyCount} fichier{metrics.dirtyCount > 1 ? 's' : ''} modifié
            {metrics.dirtyCount > 1 ? 's' : ''}
          </span>
        )}
        {metrics.aheadCount > 0 && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <ArrowUpFromLine className="w-3 h-3" aria-hidden="true" />
            {metrics.aheadCount} à pousser
          </span>
        )}
        {metrics.behindCount > 0 && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-medium"
            style={{
              backgroundColor: 'rgba(217, 119, 6, 0.12)',
              color: 'var(--status-warning)',
            }}
          >
            <ArrowDownToLine className="w-3 h-3" aria-hidden="true" />
            {metrics.behindCount} à tirer
          </span>
        )}
        {metrics.hasDrift && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium"
            style={{
              backgroundColor: 'rgba(217, 119, 6, 0.12)',
              color: 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
            Drift doc ({summary?.code_commits_since_doc})
          </span>
        )}
        {metrics.dirtyCount === 0 &&
          metrics.aheadCount === 0 &&
          metrics.behindCount === 0 &&
          !metrics.hasDrift && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-success)]">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Arbre propre et synchronisé
            </span>
          )}
      </div>

      {/* Last Commit Preview */}
      {summary?.last_commit_message && (
        <div
          className="pt-2 border-t flex items-start gap-1.5 text-[11px] text-[var(--text-secondary)]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mt-0.5" />
          <span className="line-clamp-2 leading-snug">{summary.last_commit_message}</span>
        </div>
      )}

      <div
        className="pt-1.5 border-t text-[10px] text-[var(--text-muted)]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        Clic droit : options · Glisser : réordonner
      </div>
    </div>
  );
}
