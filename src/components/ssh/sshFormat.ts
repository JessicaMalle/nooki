import type { RemoteDirEntry } from '@/types';

export type SortColumn = 'name' | 'size' | 'modified_at' | 'permissions';
export type SortDirection = 'asc' | 'desc';

export function isDirLike(entry: Pick<RemoteDirEntry, 'kind' | 'symlink_is_dir'>): boolean {
  return entry.kind === 'dir' || (entry.kind === 'symlink' && entry.symlink_is_dir);
}

export function normalizePosixPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  const isAbs = trimmed.startsWith('/');
  const parts: string[] = [];
  for (const part of trimmed.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  const joined = parts.join('/');
  return isAbs ? `/${joined}` : joined || '.';
}

export function joinPosix(base: string, name: string): string {
  const cleanBase = base === '/' ? '' : base.replace(/\/+$/, '');
  const cleanName = name.replace(/^\/+/, '');
  return normalizePosixPath(`${cleanBase}/${cleanName}`);
}

export function dirnamePosix(path: string): string {
  const norm = normalizePosixPath(path);
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

export function basenamePosix(path: string): string {
  const norm = normalizePosixPath(path);
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function buildBreadcrumbs(path: string): Array<{ label: string; path: string }> {
  const norm = normalizePosixPath(path);
  const crumbs: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
  if (norm === '/') return crumbs;
  const parts = norm.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} o`;
  const units = ['Ko', 'Mo', 'Go', 'To'];
  let val = bytes / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx += 1;
  }
  return `${val >= 10 ? val.toFixed(0) : val.toFixed(1)} ${units[unitIdx]}`;
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

export function formatTimestamp(epochSeconds: number | null): string {
  if (!epochSeconds) return '—';
  const d = new Date(epochSeconds * 1000);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function sortEntries(
  entries: RemoteDirEntry[],
  column: SortColumn,
  direction: SortDirection
): RemoteDirEntry[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    const aDir = isDirLike(a) ? 0 : 1;
    const bDir = isDirLike(b) ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;

    switch (column) {
      case 'size':
        return (a.size - b.size) * factor || a.name.localeCompare(b.name);
      case 'modified_at':
        return ((a.modified_at ?? 0) - (b.modified_at ?? 0)) * factor || a.name.localeCompare(b.name);
      case 'permissions':
        return (
          (a.permissions_octal ?? '').localeCompare(b.permissions_octal ?? '') * factor ||
          a.name.localeCompare(b.name)
        );
      case 'name':
      default:
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) * factor;
    }
  });
}

export type FileCategory =
  | 'dir'
  | 'symlink'
  | 'markdown'
  | 'image'
  | 'code'
  | 'config'
  | 'archive'
  | 'script'
  | 'file';

export function classifyEntry(entry: RemoteDirEntry): FileCategory {
  if (entry.kind === 'dir') return 'dir';
  if (entry.kind === 'symlink') return entry.symlink_is_dir ? 'dir' : 'symlink';
  const lower = entry.name.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.mdx') || lower.endsWith('.markdown')) return 'markdown';
  if (/\.(png|jpe?g|webp|gif|svg|ico|bmp)$/i.test(lower)) return 'image';
  if (/\.(zip|tar|gz|tgz|bz2|xz|7z|rar|zst)$/i.test(lower)) return 'archive';
  if (/\.(sh|bash|zsh|fish|ps1)$/i.test(lower)) return 'script';
  if (
    /\.(json|ya?ml|toml|ini|conf|cfg|env|properties|service|nginx)$/i.test(lower) ||
    lower.startsWith('.env') ||
    lower === 'dockerfile' ||
    lower === 'makefile' ||
    lower === 'caddyfile'
  ) {
    return 'config';
  }
  if (
    /\.(ts|tsx|js|jsx|mjs|cjs|rs|py|go|java|kt|c|cc|cpp|h|hpp|cs|rb|php|sql|html|css|scss|vue|svelte|gd|lua|xml)$/i.test(
      lower
    )
  ) {
    return 'code';
  }
  return 'file';
}

export function parseOctalMode(raw: string): number | null {
  const cleaned = raw.trim();
  if (!/^[0-7]{3,4}$/.test(cleaned)) return null;
  return parseInt(cleaned, 8) & 0o7777;
}

export function formatOctalMode(mode: number): string {
  return (mode & 0o7777).toString(8).padStart(4, '0');
}

export function formatSymbolicFromOctal(mode: number): string {
  const bits = [
    [0o400, 'r'],
    [0o200, 'w'],
    [0o100, 'x'],
    [0o040, 'r'],
    [0o020, 'w'],
    [0o010, 'x'],
    [0o004, 'r'],
    [0o002, 'w'],
    [0o001, 'x'],
  ] as const;
  return bits.map(([bit, ch]) => (mode & bit ? ch : '-')).join('');
}
