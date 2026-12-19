import { mergeAttributes, Node } from '@tiptap/core';

export type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

const CALLOUT_LABELS: Record<CalloutKind, { label: string; emoji: string }> = {
  note: { label: 'Note', emoji: 'ℹ️' },
  tip: { label: 'Tip', emoji: '💡' },
  important: { label: 'Important', emoji: '📌' },
  warning: { label: 'Warning', emoji: '⚠️' },
  caution: { label: 'Caution', emoji: '🚨' },
};

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (kind?: CalloutKind) => ReturnType;
    };
  }
}

export const CalloutExtension = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'note' as CalloutKind,
        parseHTML: (element) => {
          const raw = (element.getAttribute('data-callout') || 'note').toLowerCase();
          if (raw in CALLOUT_LABELS) return raw as CalloutKind;
          return 'note';
        },
        renderHTML: (attrs) => ({
          'data-callout': attrs.kind || 'note',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const kind = ((HTMLAttributes['data-callout'] as string) || 'note') as CalloutKind;
    const meta = CALLOUT_LABELS[kind] ?? CALLOUT_LABELS.note;
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'callout',
        class: 'dn-callout',
      }),
      [
        'div',
        { class: 'dn-callout-header', contenteditable: 'false' },
        `${meta.emoji} ${meta.label}`,
      ],
      ['div', { class: 'dn-callout-body' }, 0],
    ];
  },

  addCommands() {
    return {
      setCallout:
        (kind: CalloutKind = 'note') =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: { kind },
            content: [{ type: 'paragraph' }],
          });
        },
    };
  },
});
