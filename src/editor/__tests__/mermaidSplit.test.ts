import { describe, expect, it } from 'vitest';
import { splitMarkdownMermaidBlocks } from '../mermaidSplit';

describe('splitMarkdownMermaidBlocks', () => {
  it('extracts mermaid blocks while preserving surrounding markdown', () => {
    const md = [
      '# Architecture',
      '',
      'Voici le flux principal :',
      '',
      '```mermaid',
      'flowchart LR',
      '  UI --> API --> DB',
      '```',
      '',
      'Et du code normal :',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    const segments = splitMarkdownMermaidBlocks(md);
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({
      type: 'markdown',
      content: '# Architecture\n\nVoici le flux principal :',
    });
    expect(segments[1]).toEqual({
      type: 'mermaid',
      code: 'flowchart LR\n  UI --> API --> DB',
    });
    expect(segments[2]).toEqual({
      type: 'markdown',
      content: 'Et du code normal :\n\n```ts\nconst x = 1;\n```',
    });
  });

  it('falls back to markdown on unclosed mermaid fences', () => {
    const md = '```mermaid\nflowchart TD\n  A --> B';
    const segments = splitMarkdownMermaidBlocks(md);
    expect(segments).toHaveLength(1);
    expect(segments[0].type).toBe('markdown');
  });
});
