import { useState } from 'react';
import { ChevronDown, ChevronRight, FilePlus, FolderPlus, Plus } from 'lucide-react';
import { useI18n } from '@/i18n';
import type { DocTreeNode } from '@/types';

interface SidebarProps {
  repoName: string;
  repoIcon: string;
  rootFiles: DocTreeNode[];
  sections: DocTreeNode[];
  activeRelPath: string | null;
  onSelectPage: (relPath: string) => void;
  onNewPage: (parentDir: string) => void;
}

export function Sidebar({
  repoName,
  repoIcon,
  rootFiles,
  sections,
  activeRelPath,
  onSelectPage,
  onNewPage,
}: SidebarProps) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: DocTreeNode, depth = 0) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(node.id);
    const isActive = Boolean(node.rel_path && node.rel_path === activeRelPath);

    return (
      <div key={node.id}>
        <div
          className={`group flex items-center gap-1 rounded-lg pr-1.5 py-1.5 text-sm transition-colors ${
            isActive
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
          }`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
        >
          {hasChildren || node.is_section ? (
            <button
              type="button"
              onClick={() => toggleCollapse(node.id)}
              className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] shrink-0 cursor-pointer"
              aria-label="Toggle section"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => {
              if (node.rel_path) {
                onSelectPage(node.rel_path);
              } else if (hasChildren || node.is_section) {
                toggleCollapse(node.id);
              }
            }}
            className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <span className="text-sm shrink-0">{node.icon || '📄'}</span>
            <span className="truncate text-[13px]">{node.title}</span>
          </button>

          {node.dir_path && (
            <button
              type="button"
              title={t.workspace.newSubPage}
              onClick={(e) => {
                e.stopPropagation();
                onNewPage(node.dir_path!);
              }}
              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)] transition-opacity cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {!isCollapsed && hasChildren && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="w-64 shrink-0 border-r flex flex-col bg-[var(--bg-surface)]"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {/* Project Header */}
      <div
        className="titlebar-drag h-12 shrink-0 px-3.5 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-lg shrink-0">{repoIcon}</span>
          <span className="font-semibold text-sm truncate">{repoName}</span>
        </div>
        <button
          type="button"
          title={t.workspace.newPage}
          onClick={() => onNewPage(sections[0]?.dir_path || 'docs')}
          className="titlebar-no-drag p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors cursor-pointer"
        >
          <FilePlus className="w-4 h-4" />
        </button>
      </div>

      {/* Tree Navigation */}
      <div className="flex-1 overflow-y-auto scroller px-2 py-3 space-y-5">
        {rootFiles.length > 0 && (
          <div>
            <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t.workspace.rootFiles}
            </div>
            <div className="space-y-0.5">
              {rootFiles.map((node) => {
                const isActive = Boolean(node.rel_path && node.rel_path === activeRelPath);
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => node.rel_path && onSelectPage(node.rel_path)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{node.icon}</span>
                    <span className="truncate font-mono text-xs">{node.id}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between px-2.5 mb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t.workspace.documentation}
            </span>
            <button
              type="button"
              onClick={() => onNewPage('docs')}
              className="text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
              title={t.workspace.newPage}
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {sections.length === 0 ? (
            <button
              type="button"
              onClick={() => onNewPage('docs')}
              className="w-full px-3 py-4 rounded-xl border border-dashed text-xs text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              + {t.workspace.newPage}
            </button>
          ) : (
            <div className="space-y-0.5">{sections.map((sec) => renderNode(sec, 0))}</div>
          )}
        </div>
      </div>
    </aside>
  );
}
