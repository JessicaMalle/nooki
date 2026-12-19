import { describe, expect, it } from 'vitest';
import {
  extractHeadingsFromMarkdown,
  markdownBodyToTiptapHtml,
  tiptapJsonToMarkdown,
} from '../markdownBridge';

describe('DocNook markdownBridge', () => {
  it('converts GitHub alerts to callout divs and serializes them back', () => {
    const md = '> [!TIP]\n> Utilise `/` pour insérer un bloc.\n';
    const html = markdownBodyToTiptapHtml(md, (r) => r);
    expect(html).toContain('data-type="callout"');
    expect(html).toContain('data-callout="tip"');

    const serialized = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { kind: 'tip' },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Utilise / pour insérer un bloc.' }],
            },
          ],
        },
      ],
    });
    expect(serialized).toBe('> [!TIP]\n> Utilise / pour insérer un bloc.\n');
  });

  it('serializes GFM tables cleanly', () => {
    const md = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Champ' }] }],
                },
                {
                  type: 'tableHeader',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Type' }] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'title' }] }],
                },
                {
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'string' }] }],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(md).toBe('| Champ | Type |\n| --- | --- |\n| title | string |\n');
  });

  it('extracts H1-H3 headings while ignoring code fences', () => {
    const md = `# Intro\n\n\`\`\`bash\n# not a heading\n\`\`\`\n\n## Architecture\n### Backend\n`;
    const toc = extractHeadingsFromMarkdown(md);
    expect(toc).toEqual([
      { level: 1, text: 'Intro', index: 0 },
      { level: 2, text: 'Architecture', index: 1 },
      { level: 3, text: 'Backend', index: 2 },
    ]);
  });

  it('preserves relative asset paths via data-rel-src', () => {
    const html = markdownBodyToTiptapHtml('![Mascot](../assets/nooki.png)', (r) => `asset://${r}`);
    expect(html).toContain('data-rel-src="../assets/nooki.png"');
    expect(html).toContain('src="asset://../assets/nooki.png"');
  });
});
