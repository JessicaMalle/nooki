export type MarkdownSegment =
  | { type: 'markdown'; content: string }
  | { type: 'mermaid'; code: string };

/**
 * Splits a Markdown document into alternating standard Markdown chunks and
 * top-level fenced ```mermaid (or ~~~mermaid) diagram blocks.
 */
export function splitMarkdownMermaidBlocks(markdown: string): MarkdownSegment[] {
  const lines = markdown.split(/\r?\n/);
  const segments: MarkdownSegment[] = [];
  let mdBuffer: string[] = [];

  let inFence = false;
  let fenceChar = '`';
  let fenceLen = 3;
  let isMermaidFence = false;
  let mermaidBuffer: string[] = [];

  const flushMarkdown = () => {
    const text = mdBuffer.join('\n').trim();
    if (text) {
      segments.push({ type: 'markdown', content: text });
    }
    mdBuffer = [];
  };

  for (const line of lines) {
    if (!inFence) {
      const openMatch = /^\s*(`{3,}|~{3,})\s*([^\s`~]*).*$/.exec(line);
      if (openMatch) {
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        const lang = (openMatch[2] ?? '').trim().toLowerCase();
        inFence = true;
        if (lang === 'mermaid') {
          flushMarkdown();
          isMermaidFence = true;
          mermaidBuffer = [];
          continue;
        }
        isMermaidFence = false;
        mdBuffer.push(line);
        continue;
      }
      mdBuffer.push(line);
    } else {
      const closeRe = new RegExp(`^\\s*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        if (isMermaidFence) {
          const code = mermaidBuffer.join('\n').trim();
          if (code) {
            segments.push({ type: 'mermaid', code });
          }
          mermaidBuffer = [];
        } else {
          mdBuffer.push(line);
        }
        inFence = false;
        isMermaidFence = false;
        continue;
      }

      if (isMermaidFence) {
        mermaidBuffer.push(line);
      } else {
        mdBuffer.push(line);
      }
    }
  }

  // Unclosed mermaid fence falls back gracefully to normal markdown
  if (inFence && isMermaidFence && mermaidBuffer.length > 0) {
    mdBuffer.push(`${fenceChar.repeat(fenceLen)}mermaid`, ...mermaidBuffer);
  }
  flushMarkdown();

  return segments;
}
