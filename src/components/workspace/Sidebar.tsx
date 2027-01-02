import { useEffect, useId, useRef, useState } from 'react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useI18n } from '@/i18n';
import { writeClipboardText } from '@/lib/clipboard';
import { api } from '@/lib/tauri';
import type { DocTreeNode, PageDriftInfo, RepoSummary } from '@/types';

interface SidebarProps {
  repos: RepoSummary[];
  activeRepo: RepoSummary;
  rootFiles: DocTreeNode[];
  sections: DocTreeNode[];
  activeRelPath: string | null;
  pageDriftMap?: Map<string, PageDriftInfo>;
  embeddedInNooki?: boolean;
  onSelectPage: (relPath: string) => void;
  onEditPage?: (relPath: string) => void;
  onOpenAiForPage?: (relPath: string) => void;
  onNewPage: (parentDir: string) => void;
  onSwitchRepo: (repoId: string) => void;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onRemoveRepo: (repoId: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenInitModal: () => void;
}

export function Sidebar({
  repos,
  activeRepo,
  rootFiles,
  sections,
  activeRelPath,
  pageDriftMap,
  embeddedInNooki = false,
  onSelectPage,
  onEditPage,
  onOpenAiForPage,
  onNewPage,
  onSwitchRepo,
  onAddLocalRepo,
  onOpenScanModal,
  onRemoveRepo,
  onOpenSearch,
  onOpenSettings,
  onOpenInitModal,
}: SidebarProps) {
  const { t } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!switcherOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!switcherRef.current?.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSwitcherOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [switcherOpen]);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRemove = async (repo: RepoSummary) => {
    setSwitcherOpen(false);
    if (await confirmDialog(t.home.removeRepoConfirm(repo.name))) {
      onRemoveRepo(repo.id);
    }
  };

  const renderDriftDot = (relPath: string | null) => {
    if (!relPath || !pageDriftMap) return null;
    const drift = pageDriftMap.get(relPath);
    if (!drift || drift.severity === 'none' || drift.severity === 'low') return null;
    const tooltip = t.workspace.pageDriftTooltip(
      drift.changed_files.length,
      drift.broken_refs.length
    );
    return (
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{
          backgroundColor:
            drift.severity === 'critical' ? 'var(--status-danger)' : 'var(--status-warning)',
        }}
        title={tooltip}
        aria-label={tooltip}
      />
    );
  };

  const openNodeContextMenu = (e: React.MouseEvent, node: DocTreeNode) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(node.id);
    const relTarget = node.rel_path ?? node.dir_path ?? null;
    const absTarget = relTarget
      ? `${activeRepo.path.replace(/\/+$/, '')}/${relTarget.replace(/^\/+/, '')}`
      : null;

    const items: ContextMenuItem[] = [
      { type: 'label', label: node.title },
      ...(node.rel_path
        ? [
            {
              type: 'item' as const,
              id: 'open-read',
              label: 'Ouvrir en lecture',
              icon: <BookOpen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => onSelectPage(node.rel_path!),
            },
            ...(onEditPage
              ? [
                  {
                    type: 'item' as const,
                    id: 'open-edit',
                    label: 'Modifier cette page',
                    icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
                    onSelect: () => onEditPage(node.rel_path!),
                  },
                ]
              : []),
          ]
        : []),
      ...(node.dir_path
        ? [
            {
              type: 'item' as const,
              id: 'new-subpage',
              label: t.workspace.newSubPage,
              icon: <Plus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => onNewPage(node.dir_path!),
            },
          ]
        : []),
      ...(hasChildren || node.is_section
        ? [
            {
              type: 'item' as const,
              id: 'toggle-collapse',
              label: isCollapsed ? 'Déplier la section' : 'Replier la section',
              icon: isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              ),
              onSelect: () => toggleCollapse(node.id),
            },
          ]
        : []),
      ...(relTarget
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'copy-rel',
              label: 'Copier le chemin relatif',
              icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                void writeClipboardText(relTarget).catch(() => {});
              },
            },
          ]
        : []),
      ...(absTarget
        ? [
            {
              type: 'item' as const,
              id: 'reveal-finder',
              label: 'Ouvrir dans le Finder',
              icon: <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                void api.revealInFileManager(absTarget).catch(() => {});
              },
            },
          ]
        : []),
      ...(node.rel_path && onOpenAiForPage
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'ai-page',
              label: "Améliorer avec l'Assistant IA",
              icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => onOpenAiForPage(node.rel_path!),
            },
          ]
        : []),
    ];

    openContextMenu(e, items, { ariaLabel: `Actions pour ${node.title}` });
  };

  const openSidebarBackgroundMenu = (e: React.MouseEvent) => {
    const items: ContextMenuItem[] = [
      {
        type: 'item',
        id: 'new-doc-page',
        label: 'Nouvelle page…',
        icon: <Plus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => onNewPage('docs'),
      },
      {
        type: 'item',
        id: 'search-docs',
        label: 'Rechercher dans la doc…',
        icon: <Search className="w-3.5 h-3.5" aria-hidden="true" />,
        shortcut: '⌘K',
        onSelect: onOpenSearch,
      },
    ];
    openContextMenu(e, items, { ariaLabel: 'Actions de la documentation' });
  };

  const renderNode = (node: DocTreeNode, depth = 0) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(node.id);
    const isActive = Boolean(node.rel_path && node.rel_path === activeRelPath);

    return (
      <div key={node.id}>
        <div
          onContextMenu={(e) => openNodeContextMenu(e, node)}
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
            <span className="truncate text-[13px] flex-1">{node.title}</span>
            {renderDriftDot(node.rel_path)}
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
      onContextMenu={openSidebarBackgroundMenu}
      className="w-64 shrink-0 border-r flex flex-col bg-[var(--bg-surface)]"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {!embeddedInNooki && (
        <>
          {/* macOS traffic lights drag spacer */}
          <div className="titlebar-drag h-10 shrink-0" />

          {/* Project Switcher */}
          <div ref={switcherRef} className="relative px-3 pb-2.5">
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={switcherOpen}
          aria-controls={menuId}
          onClick={() => setSwitcherOpen((open) => !open)}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0">{activeRepo.icon || '📚'}</span>
            <span className="font-semibold text-sm truncate text-[var(--text-primary)]">
              {activeRepo.name}
            </span>
          </div>
          <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        </button>

        {switcherOpen && (
          <div
            id={menuId}
            role="menu"
            aria-label={t.workspace.switchProject}
            className="absolute left-3 right-3 top-full mt-1 z-40 rounded-xl border bg-[var(--bg-surface)] shadow-xl p-1.5"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="max-h-60 overflow-y-auto scroller space-y-0.5">
              {repos.map((repo) => {
                const isCurrent = repo.id === activeRepo.id;
                const hasPendingDocs = repo.doc_dirty_count > 0;
                return (
                  <div
                    key={repo.id}
                    className={`group flex items-center gap-1 rounded-lg pr-1 ${
                      isCurrent
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSwitcherOpen(false);
                        if (!isCurrent) onSwitchRepo(repo.id);
                      }}
                      className="flex-1 flex items-center gap-2 px-2 py-1.5 text-left min-w-0 cursor-pointer"
                    >
                      <span className="text-sm shrink-0">{repo.icon || '📚'}</span>
                      <span className="text-[13px] font-medium truncate flex-1">{repo.name}</span>
                      {hasPendingDocs && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--status-warning)' }}
                          title={t.home.docChanges(repo.doc_dirty_count)}
                        />
                      )}
                      {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>

                    <button
                      type="button"
                      title={t.home.removeFromLibrary}
                      aria-label={`${t.common.remove} ${repo.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemove(repo);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <hr aria-hidden="true" className="my-1.5 border-0 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSwitcherOpen(false);
                onAddLocalRepo();
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
              {t.home.addRepo}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSwitcherOpen(false);
                onOpenScanModal();
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[var(--accent)]" />
              {t.home.scanFolder}
            </button>
          </div>
        )}
      </div>

      {/* Quick Search Button */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={onOpenSearch}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="inline-flex items-center gap-2">
            <Search className="w-3.5 h-3.5" />
            <span>{t.common.search}…</span>
          </span>
          <kbd className="font-mono text-[10px] opacity-80">⌘K</kbd>
        </button>
      </div>
        </>
      )}

      {embeddedInNooki && (
        <div
          className="h-11 px-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t.workspace.documentation}
          </span>
          <button
            type="button"
            onClick={() => onNewPage(sections[0]?.dir_path || 'docs')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer"
            title={t.workspace.newPage}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Page</span>
          </button>
        </div>
      )}

      {/* Tree Navigation */}
      <div className={`flex-1 overflow-y-auto scroller px-2.5 pb-4 space-y-5 ${embeddedInNooki ? 'pt-3' : ''}`}>
        {rootFiles.length > 0 && (
          <div>
            <div className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer text-left ${
                      isActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="truncate flex-1">{node.id}</span>
                    {renderDriftDot(node.rel_path)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between px-2 mb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t.workspace.documentation}
            </span>
            <button
              type="button"
              onClick={() => onNewPage(sections[0]?.dir_path || 'docs')}
              className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              title={t.workspace.newPage}
              aria-label={t.workspace.newPage}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {sections.length === 0 ? (
            <div className="space-y-2 px-1">
              {!activeRepo.initialized && (
                <button
                  type="button"
                  onClick={onOpenInitModal}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border text-xs font-medium text-[var(--accent)] bg-[var(--accent-soft)] hover:brightness-105 transition-all cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {t.workspace.initButton}
                </button>
              )}
              <button
                type="button"
                onClick={() => onNewPage('docs')}
                className="w-full px-3 py-2.5 rounded-xl border border-dashed text-xs text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                + {t.workspace.newPage}
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">{sections.map((sec) => renderNode(sec, 0))}</div>
          )}

          {!activeRepo.initialized && sections.length > 0 && (
            <button
              type="button"
              onClick={onOpenInitModal}
              className="mt-3 w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              {t.workspace.initCompact}
            </button>
          )}
        </div>
      </div>

      {/* Discreet Sidebar Footer (hidden when embedded in Nooki since Rail has Settings) */}
      {!embeddedInNooki && (
        <div
          className="shrink-0 px-3 py-2.5 border-t flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{t.home.settings}</span>
          </button>
        </div>
      )}
    </aside>
  );
}
