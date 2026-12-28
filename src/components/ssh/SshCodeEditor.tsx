import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { LanguageDescription, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { searchKeymap } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';

interface SshCodeEditorProps {
  docKey: string;
  filename: string;
  value: string;
  readOnly?: boolean;
  onChange: (next: string) => void;
  onSave?: () => void;
}

export function SshCodeEditor({
  docKey,
  filename,
  value,
  readOnly = false,
  onChange,
  onSave,
}: SshCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const applyingExternalRef = useRef(false);

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        history(),
        EditorView.lineWrapping,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        langCompartmentRef.current.of([]),
        readOnlyCompartmentRef.current.of(EditorState.readOnly.of(readOnly)),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.theme({
          '&': {
            height: '100%',
            fontSize: '12.5px',
            fontFamily: "var(--font-mono, 'JetBrains Mono', monospace)",
            backgroundColor: 'var(--bg-canvas)',
            color: 'var(--text-primary)',
          },
          '.cm-scroller': { overflow: 'auto', padding: '8px 0' },
          '.cm-gutters': {
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-muted)',
            borderRight: '1px solid var(--border-subtle)',
          },
          '.cm-content': { caretColor: 'var(--accent)' },
          '.cm-activeLine': { backgroundColor: 'var(--accent-soft)' },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    // Dynamically load matching syntax grammar from @codemirror/language-data
    let cancelled = false;
    const desc = LanguageDescription.matchFilename(languages, filename);
    if (desc) {
      void desc.load().then((support) => {
        if (!cancelled && viewRef.current === view) {
          view.dispatch({
            effects: langCompartmentRef.current.reconfigure(support),
          });
        }
      });
    }

    return () => {
      cancelled = true;
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor when switching remote document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, filename]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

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

  return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
}
