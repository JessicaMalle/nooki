import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { livePreviewExtension } from '@/editor/livePreview';
import { createMarkdownAutocomplete } from '@/editor/wikilinkComplete';
import type { NoteIndexItem } from '@/types';

interface CodeMirrorEditorProps {
  docKey: string;
  value: string;
  mode: 'live' | 'source';
  notesIndex?: NoteIndexItem[];
  allTags?: string[];
  resolveAssetSrc: (relPath: string) => string;
  onChange: (nextValue: string) => void;
  onOpenWikilink?: (target: string) => void;
  onUploadImage?: (file: File) => Promise<string | null>;
}

export function CodeMirrorEditor({
  docKey,
  value,
  mode,
  notesIndex = [],
  allTags = [],
  resolveAssetSrc,
  onChange,
  onOpenWikilink,
  onUploadImage,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modeCompartmentRef = useRef(new Compartment());

  const notesRef = useRef(notesIndex);
  const tagsRef = useRef(allTags);
  const onChangeRef = useRef(onChange);
  const onOpenWikiRef = useRef(onOpenWikilink);
  const onUploadRef = useRef(onUploadImage);
  const resolveAssetRef = useRef(resolveAssetSrc);
  const applyingExternalRef = useRef(false);

  notesRef.current = notesIndex;
  tagsRef.current = allTags;
  onChangeRef.current = onChange;
  onOpenWikiRef.current = onOpenWikilink;
  onUploadRef.current = onUploadImage;
  resolveAssetRef.current = resolveAssetSrc;

  const buildModeExtension = (m: 'live' | 'source'): Extension =>
    m === 'source'
      ? []
      : livePreviewExtension({
          resolveAssetSrc: (rel) => resolveAssetRef.current(rel),
          onOpenWikilink: (target) => onOpenWikiRef.current?.(target),
        });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        createMarkdownAutocomplete(
          () => notesRef.current,
          () => tagsRef.current
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        modeCompartmentRef.current.of(buildModeExtension(mode)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.domEventHandlers({
          paste(e, view) {
            const uploader = onUploadRef.current;
            const files = e.clipboardData?.files;
            if (!uploader || !files || files.length === 0) return false;
            const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
            if (!imageFile) return false;
            e.preventDefault();
            void uploader(imageFile).then((relPath) => {
              if (!relPath) return;
              const pos = view.state.selection.main.head;
              const insert = `![${imageFile.name || 'image'}](${relPath})\n`;
              view.dispatch({
                changes: { from: pos, to: pos, insert },
                selection: { anchor: pos + insert.length },
              });
            });
            return true;
          },
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor state only when switching documents
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: modeCompartmentRef.current.reconfigure(buildModeExtension(mode)) });
  }, [mode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      applyingExternalRef.current = true;
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
      applyingExternalRef.current = false;
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className={`nooki-cm-host h-full w-full ${mode === 'source' ? 'cm-raw-mode' : ''}`}
    />
  );
}
