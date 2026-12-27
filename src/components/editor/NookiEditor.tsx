import { lazy, Suspense, useEffect } from 'react';
import { Code2, Eye, FileCode, Pencil } from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { resolveLocalAssetUrl } from '@/lib/tauri';
import type { EditorViewMode, NoteIndexItem } from '@/types';

const NotionEditor = lazy(() =>
  import('@/components/editor/NotionEditor').then((m) => ({ default: m.NotionEditor }))
);
const CodeMirrorEditor = lazy(() =>
  import('@/components/editor/CodeMirrorEditor').then((m) => ({ default: m.CodeMirrorEditor }))
);

interface NookiEditorProps {
  spaceId: string;
  spacePath: string;
  relPath: string;
  docKey: string;
  value: string;
  mode: EditorViewMode;
  notesIndex?: NoteIndexItem[];
  allTags?: string[];
  onChangeMode: (mode: EditorViewMode) => void;
  onChange: (nextMarkdown: string) => void;
  onOpenWikilink?: (target: string) => void;
  onUploadImage?: (file: File) => Promise<string | null>;
}

const MODES: Array<{ id: EditorViewMode; label: string; Icon: typeof Eye }> = [
  { id: 'reading', label: 'Lecture', Icon: Eye },
  { id: 'wysiwyg', label: 'WYSIWYG', Icon: Pencil },
  { id: 'live', label: 'Live MD', Icon: Code2 },
  { id: 'source', label: 'Source', Icon: FileCode },
];

export function NookiEditor({
  spaceId,
  spacePath,
  relPath,
  docKey,
  value,
  mode,
  notesIndex,
  allTags,
  onChangeMode,
  onChange,
  onOpenWikilink,
  onUploadImage,
}: NookiEditorProps) {
  // Glyph-inspired Cmd+E instant toggle between Reading and WYSIWYG/Live editing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        onChangeMode(mode === 'reading' ? 'wysiwyg' : 'reading');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, onChangeMode]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-end gap-1 pb-2 shrink-0">
        <div
          className="inline-flex items-center p-0.5 rounded-xl border"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {MODES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeMode(id)}
              title={`${label} (⌘E bascule Lecture/Édition)`}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                mode === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3 h-3" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0">
        {mode === 'reading' ? (
          <MarkdownReader body={value} repoPath={spacePath} relPath={relPath} />
        ) : mode === 'wysiwyg' ? (
          <Suspense
            fallback={<div className="py-8 text-xs text-[var(--text-muted)]">Chargement de l'éditeur…</div>}
          >
            <NotionEditor
              repoId={spaceId}
              repoPath={spacePath}
              relPath={relPath}
              initialBody={value}
              pageKey={docKey}
              readOnly={false}
              onBodyChange={onChange}
            />
          </Suspense>
        ) : (
          <Suspense
            fallback={<div className="py-8 text-xs text-[var(--text-muted)]">Chargement de CodeMirror…</div>}
          >
            <CodeMirrorEditor
              docKey={docKey}
              value={value}
              mode={mode}
              notesIndex={notesIndex}
              allTags={allTags}
              resolveAssetSrc={(rel) => resolveLocalAssetUrl(spacePath, relPath, rel)}
              onChange={onChange}
              onOpenWikilink={onOpenWikilink}
              onUploadImage={onUploadImage}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
