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

function serializeMarks(text: string, marks: JSONContent['marks']): string {
  if (!marks || marks.length === 0) return text;
  let out = text;

  const hasCode = marks.some((m) => m.type === 'code');
  if (hasCode) {
    const backticks = out.includes('`') ? '``' : '`';
    out = `${backticks}${out}${backticks}`;
  }

  for (const mark of marks) {
    if (mark.type === 'bold') {
      out = `**${out}**`;
    } else if (mark.type === 'italic') {
      out = `*${out}*`;
    } else if (mark.type === 'strike') {
      out = `~~${out}~~`;
    } else if (mark.type === 'link') {
      const href = String(mark.attrs?.href ?? '');
      out = `[${out}](${href})`;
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
        const alt = String(node.attrs?.alt ?? '');
        const rel = node.attrs?.relSrc ? String(node.attrs.relSrc) : '';
        const src = rel || String(node.attrs?.src ?? '');
        return `![${alt}](${src})`;
      }
      return '';
    })
    .join('');
}

function serializeList(listNode: JSONContent, depth: number): string {
  const items = listNode.content ?? [];
  const isOrdered = listNode.type === 'orderedList';
  const isTaskList = listNode.type === 'taskList';
  const start = Number(listNode.attrs?.start ?? 1);
  const indent = '  '.repeat(depth);

  return items
    .map((item, idx) => {
      const prefix = isTaskList
        ? `${indent}- [${item.attrs?.checked ? 'x' : ' '}] `
        : isOrdered
          ? `${indent}${start + idx}. `
          : `${indent}- `;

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
          lines.push(serializeList(child, depth + 1));
        } else {
          const rendered = serializeBlock(child, depth);
          if (cIdx === 0) {
            lines.push(`${prefix}${rendered}`);
          } else {
            lines.push(
              rendered
                .split('\n')
                .map((l) => `${indent}  ${l}`)
                .join('\n')
            );
          }
        }
      });

      return lines.join('\n');
    })
    .join('\n');
}

function serializeTable(tableNode: JSONContent): string {
  const rows = tableNode.content ?? [];
  if (rows.length === 0) return '';

  const matrix: string[][] = rows.map((row) =>
    (row.content ?? []).map((cell) => {
      const text = (cell.content ?? [])
        .map((b) => serializeBlock(b, 0))
        .join(' ')
        .replace(/\n+/g, ' ')
        .replace(/\|/g, '\\|')
        .trim();
      return text;
    })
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
      const lang = String(node.attrs?.language ?? '');
      const code = (node.content ?? []).map((n) => n.text ?? '').join('');
      const fence = code.includes('```') ? '~~~~' : '```';
      return `${fence}${lang}\n${code}\n${fence}`;
    }
    case 'table':
      return serializeTable(node);
    case 'horizontalRule':
      return '---';
    case 'image': {
      const alt = String(node.attrs?.alt ?? '');
      const rel = node.attrs?.relSrc ? String(node.attrs.relSrc) : '';
      const src = rel || String(node.attrs?.src ?? '');
      return `![${alt}](${src})`;
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return serializeList(node, depth);
    default:
      return serializeInline(node.content);
  }
}

export function tiptapJsonToMarkdown(doc: JSONContent): string {
  const blocks = (doc.content ?? []).map((node) => serializeBlock(node, 0));
  const body = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  return body ? `${body}\n` : '';
}

export function extractHeadingsFromMarkdown(body: string): TocHeading[] {
  const headings: TocHeading[] = [];
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let inCodeFence = false;
  let idx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (match) {
      const level = match[1].length;
      const text = match[2].replace(/[`*_~]/g, '').trim();
      if (text) {
        headings.push({ level, text, index: idx++ });
      }
    }
  }
  return headings;
}
