import { useEffect, useMemo, useRef, useState } from 'react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
  AlertTriangle,
  Bold,
  CheckSquare,
  Code,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Info,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  ShieldAlert,
  Sparkles,
  Strikethrough,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { CalloutExtension } from '@/editor/calloutExtension';
import { markdownBodyToTiptapHtml, tiptapJsonToMarkdown } from '@/editor/markdownBridge';
import { useI18n } from '@/i18n';
import { api, resolveLocalAssetUrl } from '@/lib/tauri';

const lowlight = createLowlight(common);

const DocImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      relSrc: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-rel-src'),
        renderHTML: (attrs) => (attrs.relSrc ? { 'data-rel-src': attrs.relSrc } : {}),
      },
    };
  },
});

interface SlashItem {
  id: string;
  label: string;
  desc: string;
  keywords: string;
  icon: React.ReactNode;
  run: () => void;
}

interface NotionEditorProps {
  repoId: string;
  repoPath: string;
  relPath: string;
  initialBody: string;
  pageKey: string;
  readOnly: boolean;
  onBodyChange: (markdown: string) => void;
}

export function NotionEditor({
  repoId,
  repoPath,
  relPath,
  initialBody,
  pageKey,
  readOnly,
  onBodyChange,
}: NotionEditorProps) {
  const { t } = useI18n();
  const suppressEmitRef = useRef(false);
  const lastBodyRef = useRef(initialBody);
  const previousPageKeyRef = useRef(pageKey);
  const containerRef = useRef<HTMLDivElement>(null);

  // Slash command popup state
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashPos, setSlashPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [slashRange, setSlashRange] = useState<{ from: number; to: number } | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);

  // Floating selection bubble menu state
  const [bubblePos, setBubblePos] = useState<{ top: number; left: number } | null>(null);
  const [inTable, setInTable] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkValue, setLinkValue] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadPageKeyRef = useRef(pageKey);
  const readOnlyRef = useRef(readOnly);
  uploadPageKeyRef.current = pageKey;
  readOnlyRef.current = readOnly;

  const resolveAsset = (rel: string) => resolveLocalAssetUrl(repoPath, relPath, rel);

  const initialHtml = useMemo(
    () => markdownBodyToTiptapHtml(initialBody, resolveAsset),
    // Only recompute initial HTML when pageKey changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageKey]
  );

  const uploadImageFile = async (
    file: File
  ): Promise<{ src: string; relSrc: string; pageKey: string } | null> => {
    const targetPageKey = pageKey;
    setUploadError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const relAsset = await api.saveAsset(
        repoId,
        relPath,
        file.name || 'pasted-image.png',
        base64
      );
      return {
        src: resolveLocalAssetUrl(repoPath, relPath, relAsset),
        relSrc: relAsset,
        pageKey: targetPageKey,
      };
    } catch (e) {
      setUploadError(String(e));
      return null;
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
      }),
      CodeBlockLowlight.configure({ lowlight }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      DocImage.configure({ inline: false, allowBase64: true }),
      CalloutExtension,
      Placeholder.configure({
        placeholder: t.workspace.editorPlaceholder,
      }),
    ],
    content: initialHtml,
    editable: !readOnly,
    editorProps: {
      handlePaste: (_view, event) => {
        if (readOnly) return false;
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              event.preventDefault();
              void uploadImageFile(file).then((saved) => {
                if (
                  saved &&
                  editor &&
                  saved.pageKey === uploadPageKeyRef.current &&
                  !readOnlyRef.current
                ) {
                  const imageAttrs = {
                    src: saved.src,
                    alt: file.name || 'image',
                    relSrc: saved.relSrc,
                  };
                  editor.chain().focus().setImage(imageAttrs).run();
                }
              });
              return true;
            }
          }
        }
        return false;
      },
      handleDrop: (_view, event) => {
        if (readOnly) return false;
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;
        const imgFile = Array.from(files).find((f) => f.type.startsWith('image/'));
        if (!imgFile) return false;
        event.preventDefault();
        void uploadImageFile(imgFile).then((saved) => {
          if (
            saved &&
            editor &&
            saved.pageKey === uploadPageKeyRef.current &&
            !readOnlyRef.current
          ) {
            const imageAttrs = {
              src: saved.src,
              alt: imgFile.name || 'image',
              relSrc: saved.relSrc,
            };
            editor.chain().focus().setImage(imageAttrs).run();
          }
        });
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (suppressEmitRef.current) return;
      const md = tiptapJsonToMarkdown(ed.getJSON());
      lastBodyRef.current = md;
      onBodyChange(md);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setInTable(ed.isActive('table'));

      // Check selection bubble menu
      const { from, to, empty } = ed.state.selection;
      const container = containerRef.current;
      if (!empty && !readOnly && container && !ed.isActive('codeBlock')) {
        const start = ed.view.coordsAtPos(from);
        const end = ed.view.coordsAtPos(to);
        const box = container.getBoundingClientRect();
        const midX = (start.left + end.left) / 2 - box.left;
        const top = Math.max(8, start.top - box.top - 48);
        setBubblePos({ top, left: Math.max(120, Math.min(box.width - 140, midX)) });
      } else {
        setBubblePos(null);
      }

      // Check `/` slash command trigger
      if (empty && !readOnly && container && !ed.isActive('codeBlock')) {
        const $from = ed.state.selection.$from;
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
        const match = /(?:^|\s)\/([a-zA-Z0-9_-]*)$/.exec(textBefore);
        if (match) {
          const query = match[1] ?? '';
          const slashStart = from - query.length - 1;
          const coords = ed.view.coordsAtPos(from);
          const box = container.getBoundingClientRect();
          setSlashRange({ from: slashStart, to: from });
          setSlashQuery(query);
          setSlashPos({
            top: coords.bottom - box.top + 8,
            left: Math.max(8, Math.min(box.width - 280, coords.left - box.left)),
          });
          setSlashIdx(0);
          setSlashOpen(true);
          return;
        }
      }
      setSlashRange(null);
      setSlashOpen(false);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly, false);
    if (readOnly) {
      setSlashOpen(false);
      setBubblePos(null);
    }
  }, [editor, readOnly]);

  // Sync external updates (e.g. file watcher or history restore or page switch)
  useEffect(() => {
    if (!editor) return;
    const pageChanged = previousPageKeyRef.current !== pageKey;
    previousPageKeyRef.current = pageKey;
    if (!pageChanged && initialBody === lastBodyRef.current) return;
    lastBodyRef.current = initialBody;
    suppressEmitRef.current = true;
    const html = markdownBodyToTiptapHtml(initialBody, resolveAsset);
    editor.commands.setContent(html, { emitUpdate: false });
    suppressEmitRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, initialBody, pageKey]);

  const slashItems: SlashItem[] = useMemo(() => {
    if (!editor) return [];
    const clearSlash = () => {
      if (slashRange) {
        editor.chain().focus().deleteRange(slashRange).run();
      }
      setSlashRange(null);
      setSlashOpen(false);
    };

    return [
      {
        id: 'h1',
        label: t.slash.heading1,
        desc: t.slash.heading1Desc,
        keywords: 'h1 heading titre 1',
        icon: <Heading1 className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleHeading({ level: 1 }).run();
        },
      },
      {
        id: 'h2',
        label: t.slash.heading2,
        desc: t.slash.heading2Desc,
        keywords: 'h2 heading titre 2',
        icon: <Heading2 className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleHeading({ level: 2 }).run();
        },
      },
      {
        id: 'h3',
        label: t.slash.heading3,
        desc: t.slash.heading3Desc,
        keywords: 'h3 heading titre 3',
        icon: <Heading3 className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleHeading({ level: 3 }).run();
        },
      },
      {
        id: 'callout-note',
        label: t.slash.calloutNote,
        desc: t.slash.calloutNoteDesc,
        keywords: 'callout note info alert',
        icon: <Info className="w-4 h-4 text-blue-400" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setCallout('note').run();
        },
      },
      {
        id: 'callout-tip',
        label: t.slash.calloutTip,
        desc: t.slash.calloutTipDesc,
        keywords: 'callout tip astuce conseil',
        icon: <Lightbulb className="w-4 h-4 text-emerald-400" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setCallout('tip').run();
        },
      },
      {
        id: 'callout-important',
        label: t.slash.calloutImportant,
        desc: t.slash.calloutImportantDesc,
        keywords: 'callout important',
        icon: <Sparkles className="w-4 h-4 text-violet-400" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setCallout('important').run();
        },
      },
      {
        id: 'callout-warning',
        label: t.slash.calloutWarning,
        desc: t.slash.calloutWarningDesc,
        keywords: 'callout warning attention',
        icon: <AlertTriangle className="w-4 h-4 text-amber-400" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setCallout('warning').run();
        },
      },
      {
        id: 'callout-caution',
        label: t.slash.calloutCaution,
        desc: t.slash.calloutCautionDesc,
        keywords: 'callout caution danger',
        icon: <ShieldAlert className="w-4 h-4 text-rose-400" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setCallout('caution').run();
        },
      },
      {
        id: 'table',
        label: t.slash.table,
        desc: t.slash.tableDesc,
        keywords: 'table tableau grid gfm',
        icon: <TableIcon className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
        },
      },
      {
        id: 'code',
        label: t.slash.codeBlock,
        desc: t.slash.codeBlockDesc,
        keywords: 'code block snippet',
        icon: <Code2 className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleCodeBlock().run();
        },
      },
      {
        id: 'bullet',
        label: t.slash.bulletList,
        desc: t.slash.bulletListDesc,
        keywords: 'bullet list puces ul',
        icon: <List className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleBulletList().run();
        },
      },
      {
        id: 'ordered',
        label: t.slash.orderedList,
        desc: t.slash.orderedListDesc,
        keywords: 'ordered list numerotee ol',
        icon: <ListOrdered className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleOrderedList().run();
        },
      },
      {
        id: 'task',
        label: t.slash.taskList,
        desc: t.slash.taskListDesc,
        keywords: 'task todo checklist taches',
        icon: <CheckSquare className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleTaskList().run();
        },
      },
      {
        id: 'quote',
        label: t.slash.quote,
        desc: t.slash.quoteDesc,
        keywords: 'quote citation blockquote',
        icon: <Quote className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().toggleBlockquote().run();
        },
      },
      {
        id: 'divider',
        label: t.slash.divider,
        desc: t.slash.dividerDesc,
        keywords: 'divider hr ligne separateur',
        icon: <Minus className="w-4 h-4" />,
        run: () => {
          clearSlash();
          editor.chain().focus().setHorizontalRule().run();
        },
      },
    ];
  }, [editor, slashRange, t]);

  const filteredSlash = useMemo(() => {
    const q = slashQuery.trim().toLowerCase();
    if (!q) return slashItems;
    return slashItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.keywords.includes(q)
    );
  }, [slashItems, slashQuery]);

  // Keyboard capture for slash menu
  useEffect(() => {
    if (!slashOpen || !editor?.isInitialized) return;
    const target = editor.view.dom;
    const removeRange = (focus: boolean) => {
      if (slashRange) {
        const chain = editor.chain();
        if (focus) chain.focus();
        chain.deleteRange(slashRange).run();
      }
      setSlashRange(null);
      setSlashOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIdx((i) => (filteredSlash.length === 0 ? 0 : (i + 1) % filteredSlash.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIdx((i) =>
          filteredSlash.length === 0
            ? 0
            : (i - 1 + filteredSlash.length) % filteredSlash.length
        );
      } else if (e.key === 'Enter' && filteredSlash[slashIdx]) {
        e.preventDefault();
        filteredSlash[slashIdx].run();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        removeRange(true);
      }
    };
    const onBlur = () => removeRange(false);
    target.addEventListener('keydown', onKeyDown, true);
    target.addEventListener('blur', onBlur);
    return () => {
      target.removeEventListener('keydown', onKeyDown, true);
      target.removeEventListener('blur', onBlur);
    };
  }, [editor, slashOpen, filteredSlash, slashIdx, slashRange]);

  if (!editor) return null;

  const setLink = () => {
    setLinkValue(editor.getAttributes('link').href ?? '');
    setLinkDialogOpen(true);
  };

  const applyLink = () => {
    const next = linkValue.trim();
    if (next === '') {
      editor.chain().focus().unsetLink().run();
    } else {
      editor.chain().focus().setLink({ href: next }).run();
    }
    setLinkDialogOpen(false);
  };

  return (
    <div ref={containerRef} className="relative dn-editor">
      {/* Compact Table Toolbar when cursor is inside a table */}
      {inTable && !readOnly && (
        <div
          className="mb-3 inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-xl border bg-[var(--bg-surface)] text-xs shadow-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="px-1.5 text-[var(--text-muted)] font-medium">Table</span>
          <button
            type="button"
            onClick={() => editor.chain().focus().addRowAfter().run()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Ligne
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Colonne
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().deleteRow().run()}
            className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          >
            − Ligne
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().deleteColumn().run()}
            className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          >
            − Colonne
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().deleteTable().run()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Floating Selection Bubble Menu */}
      {bubblePos && !readOnly && (
        <div
          className="absolute z-30 -translate-x-1/2 flex items-center gap-0.5 px-1.5 py-1 rounded-xl border bg-[var(--bg-surface)] shadow-lg"
          style={{
            top: bubblePos.top,
            left: bubblePos.left,
            borderColor: 'var(--border-strong)',
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <BubbleBtn
            active={editor.isActive('bold')}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="Bold"
          >
            <Bold className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn
            active={editor.isActive('italic')}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="Italic"
          >
            <Italic className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn
            active={editor.isActive('strike')}
            onClick={() => editor.chain().focus().toggleStrike().run()}
            title="Strikethrough"
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn
            active={editor.isActive('code')}
            onClick={() => editor.chain().focus().toggleCode().run()}
            title="Inline code"
          >
            <Code className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn active={editor.isActive('link')} onClick={setLink} title="Link">
            <Link2 className="w-3.5 h-3.5" />
          </BubbleBtn>
          <div className="w-px h-4 mx-1 bg-[var(--border-subtle)]" />
          <BubbleBtn
            active={editor.isActive('heading', { level: 2 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            title="H2"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn
            active={editor.isActive('heading', { level: 3 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            title="H3"
          >
            <Heading3 className="w-3.5 h-3.5" />
          </BubbleBtn>
        </div>
      )}

      {/* Slash Command `/` Floating Menu */}
      {slashOpen && !readOnly && (
        <div
          className="absolute z-40 w-72 max-h-80 overflow-y-auto scroller rounded-2xl border bg-[var(--bg-surface)] shadow-2xl p-1.5"
          style={{
            top: slashPos.top,
            left: slashPos.left,
            borderColor: 'var(--border-strong)',
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {filteredSlash.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
              {t.slash.noMatch}
            </div>
          ) : (
            filteredSlash.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSlashIdx(idx)}
                onClick={item.run}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                  idx === slashIdx ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <span
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {item.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{item.desc}</div>
                </div>
              </button>
            ))
          )}
        </div>
      )}

      {uploadError && (
        <div
          role="alert"
          className="mb-3 px-3 py-2 rounded-xl border text-xs text-[var(--status-danger)]"
          style={{ borderColor: 'var(--status-danger)' }}
        >
          {uploadError}
        </div>
      )}
      <EditorContent editor={editor} />
      <Modal
        open={linkDialogOpen}
        onClose={() => setLinkDialogOpen(false)}
        title="Lien"
        maxWidthClass="w-[480px]"
      >
        <div className="p-6 space-y-4">
          <input
            autoFocus
            type="url"
            aria-label="URL du lien"
            placeholder="https://…"
            value={linkValue}
            onChange={(event) => setLinkValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') applyLink();
              if (event.key === 'Escape') setLinkDialogOpen(false);
            }}
            className="w-full px-3 py-2 rounded-xl border bg-[var(--bg-canvas)] text-sm outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setLinkDialogOpen(false)}
              className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)]"
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={applyLink}
              className="px-4 py-2 rounded-xl text-sm font-medium text-white"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {t.common.save}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function BubbleBtn({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
        active
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
      }`}
    >
      {children}
    </button>
  );
}
