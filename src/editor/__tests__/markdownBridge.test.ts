// @vitest-environment jsdom
import { marked } from 'marked';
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

  it('preserves blank lines inside code fences', () => {
    const markdown = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'a\n\n\n\nb' }],
        },
      ],
    });
    expect(markdown).toBe('```ts\na\n\n\n\nb\n```\n');
  });

  it('creates valid code spans and link destinations', () => {
    const code = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: ' `start', marks: [{ type: 'code' }] }],
        },
      ],
    });
    expect(marked.parse(code)).toContain('<code> `start</code>');

    const link = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'a]b',
              marks: [{ type: 'link', attrs: { href: 'https://x.y/a(b' } }],
            },
          ],
        },
      ],
    });
    expect(link).toContain('](<https://x.y/a(b>)');
    expect(marked.parse(link)).toContain('href="https://x.y/a(b"');
    expect(marked.parse(link)).toContain('a]b');
  });

  it('indents nested task and ordered list content by marker width', () => {
    const task = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'listItem',
              attrs: { checked: true },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'done' }] },
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nested' }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(task).toBe('- [x] done\n      - nested\n');

    const ordered = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { start: 10 },
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'first para' }] },
                { type: 'paragraph', content: [{ type: 'text', text: 'second para' }] },
              ],
            },
          ],
        },
      ],
    });
    expect(ordered).toBe('10. first para\n    second para\n');
  });

  it('does not serialize local asset URLs and keeps portable images', () => {
    const local = tiptapJsonToMarkdown({
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'asset://localhost/Users/me/private.png', alt: 'private' } }],
    });
    expect(local).not.toContain('asset://');
    expect(local).toContain('private');

    const portable = tiptapJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { src: 'asset://localhost/Users/me/private.png', relSrc: '../assets/pic.png', alt: 'pic' },
        },
      ],
    });
    expect(portable).toBe('![pic](<../assets/pic.png>)\n');
  });

  it('extracts Setext, quoted and mixed-fence headings without misalignment', () => {
    const headings = extractHeadingsFromMarkdown(
      'Title\n=====\n\n> # Quoted\n\n```js\n~~~\n# hidden\n```\n\n## Real H2\n'
    );
    expect(headings).toEqual([
      { level: 1, text: 'Title', index: 0 },
      { level: 1, text: 'Quoted', index: 1 },
      { level: 2, text: 'Real H2', index: 2 },
    ]);
  });

  it('serializes code blocks in table cells as inline code', () => {
    const markdown = tiptapJsonToMarkdown({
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
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Code' }] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [
                    {
                      type: 'codeBlock',
                      attrs: { language: 'ts' },
                      content: [{ type: 'text', text: 'a\nb' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(markdown).toContain('`a b`');
    expect(markdown).not.toContain('```');
  });
});

it('renders remote content without any active asset, HTML, link or style',()=>{
 const html=markdownBodyToTiptapHtml(
   '**ok** ![photo](asset://localhost/file) [lien](https://example.org)\n\n<img src="https://example.org"><svg></svg>',
   ()=>{throw Error('Local resolver called');},true);
 expect(html).toContain('<strong>ok</strong>');
 expect(html).not.toMatch(/<img|<svg|href|src=|asset:|https:|style=/i);
});
