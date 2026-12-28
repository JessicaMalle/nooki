import type { AppIconId } from '@/types';

export const APP_ICON_ASSETS = {
  defaultDark: '/app-icons/default-dark.png',
  bright: '/app-icons/bright.png',
  twilight: '/app-icons/twilight.png',
  leaf: '/app-icons/leaf.png',
  glass: '/app-icons/glass.png',
  spookie: '/app-icons/spookie.png',
} as const;

export interface AppIconAlternateMeta {
  id: Exclude<AppIconId, 'dynamic'>;
  label: string;
  description: string;
  src: string;
}

export const APP_ICON_ALTERNATES: AppIconAlternateMeta[] = [
  {
    id: 'bright',
    label: 'Bright',
    description: 'Nooki lumineux sur fond blanc perle',
    src: APP_ICON_ASSETS.bright,
  },
  {
    id: 'twilight',
    label: 'Twilight',
    description: 'Crépuscule indigo et reflets magenta',
    src: APP_ICON_ASSETS.twilight,
  },
  {
    id: 'leaf',
    label: 'Leaf',
    description: 'Feuille Sanctuary givrée sur dégradé vibrant',
    src: APP_ICON_ASSETS.leaf,
  },
  {
    id: 'glass',
    label: 'Glass',
    description: 'Verre dépoli argenté façon macOS Liquid Glass',
    src: APP_ICON_ASSETS.glass,
  },
  {
    id: 'spookie',
    label: 'Spookie',
    description: 'Nooki fantôme bleu nuit & clin d’œil',
    src: APP_ICON_ASSETS.spookie,
  },
];

export function normalizeAppIconId(raw?: string | null): AppIconId {
  switch (raw) {
    case 'bright':
    case 'twilight':
    case 'leaf':
    case 'glass':
    case 'spookie':
    case 'dynamic':
      return raw;
    default:
      return 'dynamic';
  }
}

export function resolveAppIconSrc(iconId: AppIconId | undefined, isDark: boolean): string {
  switch (normalizeAppIconId(iconId)) {
    case 'bright':
      return APP_ICON_ASSETS.bright;
    case 'twilight':
      return APP_ICON_ASSETS.twilight;
    case 'leaf':
      return APP_ICON_ASSETS.leaf;
    case 'glass':
      return APP_ICON_ASSETS.glass;
    case 'spookie':
      return APP_ICON_ASSETS.spookie;
    case 'dynamic':
    default:
      return isDark ? APP_ICON_ASSETS.defaultDark : APP_ICON_ASSETS.bright;
  }
}
