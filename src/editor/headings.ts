export interface TocHeading {
  level: number;
  text: string;
  index: number;
}

function cleanHeadingText(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim();
}

function parseAtxHeading(line: string): { level: number; text: string } | null {
  const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
  if (!match) return null;
  const text = cleanHeadingText(match[2]);
  return text ? { level: match[1].length, text } : null;
}

export function extractHeadingsFromMarkdown(body: string): TocHeading[] {
  const headings: TocHeading[] = [];
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let fence: { marker: string; length: number } | null = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const trimmed = lines[lineIndex].trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.marker && fenceMatch[1].length >= fence.length) {
        if (trimmed.slice(fenceMatch[1].length).trim() === '') fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }

    const content = trimmed.replace(/^(?:>\s?)+/, '');
    if (!content || content.startsWith('[!')) continue;
    const atx = parseAtxHeading(content);
    if (atx) {
      headings.push({ level: atx.level, text: atx.text, index: headings.length });
      continue;
    }

    if (lineIndex + 1 < lines.length) {
      const nextContent = lines[lineIndex + 1].trim().replace(/^(?:>\s?)+/, '');
      const underline = /^(=+|-+)\s*$/.exec(nextContent);
      if (underline && !content.startsWith('#')) {
        const text = cleanHeadingText(content);
        if (text) {
          headings.push({
            level: underline[1][0] === '=' ? 1 : 2,
            text,
            index: headings.length,
          });
          lineIndex += 1;
        }
      }
    }
  }
  return headings;
}
