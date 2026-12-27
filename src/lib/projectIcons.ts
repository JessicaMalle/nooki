import { icons as ALL_LUCIDE_ICONS, type LucideIcon } from 'lucide-react';

export const PROJECT_COLORS: Array<{ hex: string; label: string }> = [
  { hex: '#9333ea', label: 'Violet' },
  { hex: '#db2777', label: 'Rose' },
  { hex: '#6366f1', label: 'Indigo' },
  { hex: '#a855f7', label: 'Lavande' },
  { hex: '#ec4899', label: 'Fuchsia' },
  { hex: '#f43f5e', label: 'Corail' },
  { hex: '#f59e0b', label: 'Ambre' },
  { hex: '#10b981', label: 'Émeraude' },
  { hex: '#14b8a6', label: 'Turquoise' },
  { hex: '#0ea5e9', label: 'Ciel' },
  { hex: '#3b82f6', label: 'Bleu' },
  { hex: '#64748b', label: 'Ardoise' },
];

export interface ProjectLucideIconEntry {
  id: string;
  label: string;
  Icon: LucideIcon;
}

const LEGACY_ALIASES: Record<string, string> = {
  'code-2': 'code-xml',
  'test-tube-2': 'test-tube-diagonal',
  palmtree: 'tree-palm',
  home: 'house',
  'pie-chart': 'chart-pie',
};

const PRIORITY_IDS = [
  'folder-git-2',
  'code-xml',
  'terminal',
  'gamepad-2',
  'sparkles',
  'book-open',
  'notebook-pen',
  'rocket',
  'cat',
  'flame',
  'gem',
  'palette',
  'music',
  'server',
  'database',
  'globe',
  'shield',
  'wand-sparkles',
  'swords',
  'crown',
  'coffee',
  'house',
  'moon-star',
  'leaf',
  'cpu',
  'blocks',
  'bot',
  'heart',
];

function toKebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d)/g, '$1-$2')
    .replace(/(\d)([a-zA-Z])/g, '$1-$2')
    .toLowerCase();
}

const PRIORITY_MAP = new Map(PRIORITY_IDS.map((id, i) => [id, i]));

export const PROJECT_LUCIDE_ICONS: ProjectLucideIconEntry[] = Object.entries(ALL_LUCIDE_ICONS)
  .map(([pascal, Icon]) => {
    const id = toKebabCase(pascal);
    const spaced = id.replace(/-/g, ' ');
    return {
      id,
      label: spaced.charAt(0).toUpperCase() + spaced.slice(1),
      Icon,
    };
  })
  .sort((a, b) => {
    const pa = PRIORITY_MAP.get(a.id);
    const pb = PRIORITY_MAP.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.id.localeCompare(b.id);
  });

const ICON_MAP = new Map<string, LucideIcon>(PROJECT_LUCIDE_ICONS.map((e) => [e.id, e.Icon]));

export function getLucideIconById(id?: string | null): LucideIcon | null {
  if (!id) return null;
  const canonical = ICON_MAP.has(id) ? id : (LEGACY_ALIASES[id] ?? null);
  return canonical ? (ICON_MAP.get(canonical) ?? null) : null;
}

export function getContrastForeground(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.62 ? '#1e1629' : '#ffffff';
}
