import type { JSONContent } from '@tiptap/core';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

export interface TocHeading {
  level: number;
  text: string;
  index: number;
}

function isRemoteOrDataUrl(src: string): boolean {
  return /^(https?:|data:|blob:|asset:)/i.test(src);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function transformTaskListsInHtml(html: string): string {
  const withTaskItems = html.replace(
    /<li>\s*(?:<p>)?\s*<input\b([^>]*\btype="checkbox"[^>]*)>\s*/gi,
    (_match, attrs: string) => {
      const checked = /\bchecked\b/i.test(attrs);
      return `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}"><p>`;
    }
  );

  const balancedTaskItems = withTaskItems.replace(
    /(<li data-type="taskItem" data-checked="(?:true|false)">)<p>([\s\S]*?)<\/li>/gi,
    (_m, openLi: string, inner: string) => {
      if (inner.includes('</p>')) {
        return `${openLi}<p>${inner}</li>`;
      }
      const nestedIdx = inner.search(/<(?:ul|ol)\b/i);
      if (nestedIdx !== -1) {
        const beforeNested = inner.slice(0, nestedIdx).trim();
        const nestedPart = inner.slice(nestedIdx);
        return `${openLi}<p>${beforeNested}</p>${nestedPart}</li>`;
      }
      return `${openLi}<p>${inner.trim()}</p></li>`;
    }
  );

  return balancedTaskItems.replace(
    /<ul>(\s*<li data-type="taskItem")/gi,
    '<ul data-type="taskList">$1'
  );
}

/**
 * Converts GitHub-native alert blockquotes (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`)
 * into DocNook callout HTML nodes for TipTap.
 */
function transformGithubCalloutsInHtml(html: string): string {
  return html.replace(
    /<blockquote>\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<br\s*\/?>|\s*\n|\s+)?([\s\S]*?)<\/blockquote>/gi,
    (_match, rawKind: string, rest: string) => {
      const kind = rawKind.toLowerCase();
      const trimmedRest = rest.trim();
      const bodyHtml = trimmedRest.startsWith('<p>')
        ? trimmedRest
        : `<p>${trimmedRest}`;
      return `<div data-type="callout" data-callout="${kind}">${bodyHtml}</div>`;
    }
  );
}

export function markdownBodyToTiptapHtml(
  body: string,
  resolveAssetSrc: (rel: string) => string
): string {
  const rawHtml = marked.parse(body, { gfm: true, breaks: false }) as string;
  const withCallouts = transformGithubCalloutsInHtml(rawHtml);
  const withTasks = transformTaskListsInHtml(withCallouts);

  const rewrittenHtml = withTasks.replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    const srcMatch = /\bsrc="([^"]*)"/i.exec(attrs);
    if (!srcMatch) return `<img${attrs}>`;
    const origSrc = srcMatch[1];
    if (isRemoteOrDataUrl(origSrc)) {
      return `<img${attrs}>`;
    }
    const resolved = escapeHtmlAttr(resolveAssetSrc(origSrc));
    const relAttr = `data-rel-src="${escapeHtmlAttr(origSrc)}"`;
    const replacedAttrs = attrs.replace(/\bsrc="[^"]*"/i, `src="${resolved}" ${relAttr}`);
    return `<img${replacedAttrs}>`;
  });

  if (typeof (DOMPurify as unknown as { sanitize?: unknown })?.sanitize === 'function') {
    return DOMPurify.sanitize(rewrittenHtml, {
      ADD_ATTR: ['data-type', 'data-checked', 'data-rel-src', 'data-callout', 'colspan', 'rowspan'],
      ALLOWED_URI_REGEXP:
        /^(?:(?:https?|mailto|asset|data|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    });
  }

  return rewrittenHtml
    .replace(/<(script|style|iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi, '$1=$2#$2');
}

function escapeLinkLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function escapeDestination(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/[\r\n]/g, '');
}

function serializeCodeSpan(text: string): string {
  if (!text) return '';
  const runs = text.match(/`+/g) ?? [];
  const delimiter = '`'.repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const padding = /^[\s`]|[\s`]$/.test(text) ? ' ' : '';
  return `${delimiter}${padding}${text}${padding}${delimiter}`;
}

function portableImageSource(value: string): boolean {
  const isAbsolute = value.startsWith('/') || value.startsWith('\\\\') || /^[a-z]:/i.test(value);
  if (!value || /^(asset|blob):/i.test(value) || isAbsolute) {
    return false;
  }
  if (/^data:/i.test(value)) return /^data:image\//i.test(value);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return /^https?:/i.test(value);
  return true;
}

function serializeImageNode(node: JSONContent): string {
  const alt = escapeLinkLabel(String(node.attrs?.alt ?? ''));
  const rel = node.attrs?.relSrc ? String(node.attrs.relSrc) : '';
  const source = rel || String(node.attrs?.src ?? '');
  if (!portableImageSource(source)) return alt;
  return `![${alt}](<${escapeDestination(source)}>)`;
}

function serializeMarks(text: string, marks: JSONContent['marks']): string {
  if (!marks || marks.length === 0) return text;
  let out = text;

  const hasCode = marks.some((m) => m.type === 'code');
  if (hasCode) {
    out = serializeCodeSpan(out);
  }

  for (const mark of marks) {
    if (mark.type === 'bold') {
      out = `**${out}**`;
    } else if (mark.type === 'italic') {
      out = `*${out}*`;
    } else if (mark.type === 'strike') {
      out = `~~${out}~~`;
    } else if (mark.type === 'link') {
      const href = escapeDestination(String(mark.attrs?.href ?? ''));
      out = `[${escapeLinkLabel(out)}](<${href}>)`;
    }
  }
  return out;
}

function serializeInline(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'text') {
        return serializeMarks(node.text ?? '', node.marks);
      }
      if (node.type === 'hardBreak') {
        return '  \n';
      }
      if (node.type === 'image') {
        return serializeImageNode(node);
      }
      return '';
    })
    .join('');
}

function serializeList(listNode: JSONContent, indent = ''): string {
  const items = listNode.content ?? [];
  const isOrdered = listNode.type === 'orderedList';
  const isTaskList = listNode.type === 'taskList';
  const parsedStart = Number(listNode.attrs?.start ?? 1);
  const start = Number.isFinite(parsedStart) ? parsedStart : 1;

  return items
    .map((item, idx) => {
      const marker = isTaskList
        ? `- [${item.attrs?.checked ? 'x' : ' '}] `
        : isOrdered
          ? `${start + idx}. `
          : '- ';
      const prefix = `${indent}${marker}`;
      const contentIndent = `${indent}${' '.repeat(marker.length)}`;
      const children = item.content ?? [];
      if (children.length === 0) {
        return prefix.trimEnd();
      }

      const lines: string[] = [];
      children.forEach((child, cIdx) => {
        if (
          child.type === 'bulletList' ||
          child.type === 'orderedList' ||
          child.type === 'taskList'
        ) {
          lines.push(serializeList(child, contentIndent));
        } else {
          const rendered = serializeBlock(child, 0);
          if (cIdx === 0) {
            lines.push(`${prefix}${rendered}`);
          } else {
            lines.push(
              rendered
                .split('\n')
                .map((line) => `${contentIndent}${line}`)
                .join('\n')
            );
          }
        }
      });

      return lines.join('\n');
    })
    .join('\n');
}

function serializeTableCell(cell: JSONContent): string {
  const text = (cell.content ?? [])
    .map((block) => {
      if (block.type === 'codeBlock') {
        const code = (block.content ?? []).map((node) => node.text ?? '').join('');
        return serializeCodeSpan(code);
      }
      return serializeBlock(block, 0);
    })
    .join(' ');
  return text.replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim();
}

function serializeTable(tableNode: JSONContent): string {
  const rows = tableNode.content ?? [];
  if (rows.length === 0) return '';

  const matrix: string[][] = rows.map((row) =>
    (row.content ?? []).map(serializeTableCell)
  );

  const colCount = Math.max(1, ...matrix.map((r) => r.length));
  const padded = matrix.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  const header = `| ${padded[0].join(' | ')} |`;
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const bodyRows = padded.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [header, sep, ...bodyRows].join('\n');
}

function serializeBlock(node: JSONContent, depth = 0): string {
  switch (node.type) {
    case 'paragraph':
      return serializeInline(node.content);
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }
    case 'callout': {
      const kind = String(node.attrs?.kind ?? 'note').toUpperCase();
      const inner = (node.content ?? []).map((c) => serializeBlock(c, depth)).join('\n\n');
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
        .join('\n');
      return `> [!${kind}]\n${quoted}`;
    }
    case 'blockquote': {
      const inner = (node.content ?? []).map((c) => serializeBlock(c, depth)).join('\n\n');
      return inner
        .split('\n')
        .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
        .join('\n');
    }
    case 'codeBlock': {
      const lang = String(node.attrs?.language ?? '').replace(/[\r\n`]/g, '');
      const code = (node.content ?? []).map((n) => n.text ?? '').join('');
      const backtickRuns = code.match(/`+/g) ?? [];
      const tildeRuns = code.match(/~+/g) ?? [];
      const backtickMax = Math.max(0, ...backtickRuns.map((run) => run.length));
      const tildeMax = Math.max(0, ...tildeRuns.map((run) => run.length));
      const useTilde = backtickMax >= 3;
      const fenceChar = useTilde ? '~' : '`';
      const fenceLength = Math.max(3, (useTilde ? tildeMax : backtickMax) + 1);
      const fence = fenceChar.repeat(fenceLength);
      const separator = code.endsWith('\n') ? '' : '\n';
      return `${fence}${lang}\n${code}${separator}${fence}`;
    }
    case 'table':
      return serializeTable(node);
    case 'horizontalRule':
      return '---';
    case 'image':
      return serializeImageNode(node);
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return serializeList(node, '  '.repeat(depth));
    default:
      return serializeInline(node.content);
  }
}

export function tiptapJsonToMarkdown(doc: JSONContent): string {
  const blocks = (doc.content ?? []).map((node) => serializeBlock(node, 0));
  const body = blocks.join('\n\n').trimEnd();
  return body ? `${body}\n` : '';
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
