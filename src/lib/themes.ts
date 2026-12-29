import type { Locale, ReadingFontFamily, ThemeMode, ThemePresetId } from '@/types';

export const DEFAULT_THEME_PRESET: ThemePresetId = 'nooki';
export const DEFAULT_READING_FONT: ReadingFontFamily = 'sans';
export const MIN_READING_FONT_SIZE = 13;
export const MAX_READING_FONT_SIZE = 20;
export const DEFAULT_READING_FONT_SIZE = 15;
export const APPEARANCE_BOOT_STORAGE_KEY = 'nooki:appearance-boot';

export interface ThemeSwatch {
  canvas: string;
  rail: string;
  surface: string;
  elevated: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  accent: string;
  accentStrong: string;
  gradient: string;
}

export type ThemePresetGroup = 'classic' | 'dev' | 'fun';

export interface ThemePresetMeta {
  id: ThemePresetId;
  group: ThemePresetGroup;
  emoji?: string;
  labelFr: string;
  labelEn: string;
  descriptionFr: string;
  descriptionEn: string;
  light: ThemeSwatch;
  dark: ThemeSwatch;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  {
    id: 'nooki',
    group: 'classic',
    labelFr: 'Nooki Violet',
    labelEn: 'Nooki Violet',
    descriptionFr: 'Lavande & prune velours',
    descriptionEn: 'Soft lavender & velvet plum',
    light: {
      canvas: '#faf9fc',
      rail: '#f3eef9',
      surface: '#ffffff',
      elevated: '#f4f0fa',
      border: 'rgba(109, 40, 217, 0.14)',
      textPrimary: '#1f172e',
      textMuted: '#65587c',
      accent: '#7c3aed',
      accentStrong: '#6d28d9',
      gradient: 'linear-gradient(135deg, #8b5cf6 0%, #d946ef 55%, #ec4899 100%)',
    },
    dark: {
      canvas: '#26232c',
      rail: '#2c2833',
      surface: '#312c3b',
      elevated: '#393347',
      border: 'rgba(167, 139, 250, 0.18)',
      textPrimary: '#e4e1e9',
      textMuted: '#aea5c1',
      accent: '#a98dfa',
      accentStrong: '#7c3aed',
      gradient: 'linear-gradient(135deg, #8b5cf6 0%, #d946ef 55%, #ec4899 100%)',
    },
  },
  {
    id: 'sanctuary',
    group: 'classic',
    labelFr: 'Sanctuary Forêt',
    labelEn: 'Sanctuary Forest',
    descriptionFr: 'Sauge & sous-bois émeraude',
    descriptionEn: 'Calm sage & emerald woods',
    light: {
      canvas: '#f6faf7',
      rail: '#edf5ef',
      surface: '#ffffff',
      elevated: '#eaf4ed',
      border: 'rgba(4, 120, 87, 0.14)',
      textPrimary: '#13261e',
      textMuted: '#4d6e5f',
      accent: '#047857',
      accentStrong: '#065f46',
      gradient: 'linear-gradient(135deg, #059669 0%, #10b981 55%, #14b8a6 100%)',
    },
    dark: {
      canvas: '#212825',
      rail: '#242d2a',
      surface: '#27332f',
      elevated: '#2b3b35',
      border: 'rgba(52, 211, 153, 0.16)',
      textPrimary: '#dbe4e0',
      textMuted: '#96b1a5',
      accent: '#34d399',
      accentStrong: '#047857',
      gradient: 'linear-gradient(135deg, #059669 0%, #10b981 55%, #14b8a6 100%)',
    },
  },
  {
    id: 'twilight',
    group: 'classic',
    labelFr: 'Crépuscule',
    labelEn: 'Twilight',
    descriptionFr: 'Indigo & nuit magenta',
    descriptionEn: 'Indigo sky & magenta dusk',
    light: {
      canvas: '#f6f7fc',
      rail: '#eceff9',
      surface: '#ffffff',
      elevated: '#eaedf9',
      border: 'rgba(67, 56, 202, 0.14)',
      textPrimary: '#161b33',
      textMuted: '#58618a',
      accent: '#4338ca',
      accentStrong: '#3730a3',
      gradient: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #db2777 100%)',
    },
    dark: {
      canvas: '#222533',
      rail: '#262a3b',
      surface: '#2b2f43',
      elevated: '#303550',
      border: 'rgba(129, 140, 248, 0.18)',
      textPrimary: '#e0e2ec',
      textMuted: '#a2a9cc',
      accent: '#8e98f9',
      accentStrong: '#4338ca',
      gradient: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #db2777 100%)',
    },
  },
  {
    id: 'ocean',
    group: 'classic',
    labelFr: 'Océan Minuit',
    labelEn: 'Midnight Ocean',
    descriptionFr: 'Écume & abysse cyan',
    descriptionEn: 'Crisp seafoam & deep cyan',
    light: {
      canvas: '#f5f9fc',
      rail: '#eaf2f8',
      surface: '#ffffff',
      elevated: '#e7f1f8',
      border: 'rgba(3, 105, 161, 0.14)',
      textPrimary: '#0f2233',
      textMuted: '#4d6b85',
      accent: '#0369a1',
      accentStrong: '#075985',
      gradient: 'linear-gradient(135deg, #0284c7 0%, #0ea5e9 55%, #06b6d4 100%)',
    },
    dark: {
      canvas: '#1f272e',
      rail: '#232c36',
      surface: '#25323d',
      elevated: '#293949',
      border: 'rgba(56, 189, 248, 0.16)',
      textPrimary: '#dce3e8',
      textMuted: '#96aec1',
      accent: '#38bdf8',
      accentStrong: '#0369a1',
      gradient: 'linear-gradient(135deg, #0284c7 0%, #0ea5e9 55%, #06b6d4 100%)',
    },
  },
  {
    id: 'paper',
    group: 'classic',
    labelFr: 'Papier Chaud',
    labelEn: 'Warm Paper',
    descriptionFr: 'Parchemin & espresso ambré',
    descriptionEn: 'Parchment & amber espresso',
    light: {
      canvas: '#fbf8f3',
      rail: '#f3ede3',
      surface: '#fffdf9',
      elevated: '#f1e9dc',
      border: 'rgba(161, 73, 8, 0.14)',
      textPrimary: '#291e14',
      textMuted: '#75614e',
      accent: '#a14908',
      accentStrong: '#8c3d07',
      gradient: 'linear-gradient(135deg, #b45309 0%, #d97706 55%, #ea580c 100%)',
    },
    dark: {
      canvas: '#292623',
      rail: '#2f2b28',
      surface: '#35302c',
      elevated: '#3d3631',
      border: 'rgba(245, 158, 11, 0.16)',
      textPrimary: '#e7e1da',
      textMuted: '#b6a999',
      accent: '#f59e0b',
      accentStrong: '#a14908',
      gradient: 'linear-gradient(135deg, #b45309 0%, #d97706 55%, #ea580c 100%)',
    },
  },
  {
    id: 'sakura',
    group: 'classic',
    labelFr: 'Sakura',
    labelEn: 'Sakura',
    descriptionFr: 'Pétale rosé & framboise',
    descriptionEn: 'Soft petal & berry velvet',
    light: {
      canvas: '#fdf7f9',
      rail: '#f7ecf0',
      surface: '#ffffff',
      elevated: '#f5e8ed',
      border: 'rgba(190, 24, 93, 0.13)',
      textPrimary: '#2b1420',
      textMuted: '#785064',
      accent: '#be185d',
      accentStrong: '#9d174d',
      gradient: 'linear-gradient(135deg, #db2777 0%, #ec4899 55%, #f43f5e 100%)',
    },
    dark: {
      canvas: '#2c2428',
      rail: '#32282e',
      surface: '#382d33',
      elevated: '#42333c',
      border: 'rgba(244, 114, 182, 0.16)',
      textPrimary: '#e9e0e3',
      textMuted: '#c0a2b1',
      accent: '#f475b7',
      accentStrong: '#be185d',
      gradient: 'linear-gradient(135deg, #db2777 0%, #ec4899 55%, #f43f5e 100%)',
    },
  },
  {
    id: 'graphite',
    group: 'classic',
    labelFr: 'Graphite',
    labelEn: 'Graphite',
    descriptionFr: 'Pierre neutre & anthracite',
    descriptionEn: 'Neutral stone & charcoal',
    light: {
      canvas: '#fafafa',
      rail: '#f2f2f4',
      surface: '#ffffff',
      elevated: '#ededf0',
      border: 'rgba(39, 39, 42, 0.12)',
      textPrimary: '#18181b',
      textMuted: '#63636e',
      accent: '#3f3f46',
      accentStrong: '#27272a',
      gradient: 'linear-gradient(135deg, #27272a 0%, #52525b 55%, #71717a 100%)',
    },
    dark: {
      canvas: '#252628',
      rail: '#2a2b2d',
      surface: '#2f3033',
      elevated: '#35373b',
      border: 'rgba(212, 212, 216, 0.14)',
      textPrimary: '#e2e2e3',
      textMuted: '#a9a9b2',
      accent: '#d4d4d8',
      accentStrong: '#52525b',
      gradient: 'linear-gradient(135deg, #3f3f46 0%, #52525b 55%, #71717a 100%)',
    },
  },
  {
    id: 'soda',
    group: 'fun',
    emoji: '🥤',
    labelFr: 'Soda Pop',
    labelEn: 'Soda Pop',
    descriptionFr: 'Menthe pétillante & agrume',
    descriptionEn: 'Fizzy mint & citrus pop',
    light: {
      canvas: '#f4fcfb',
      rail: '#e6f7f5',
      surface: '#ffffff',
      elevated: '#e2f5f2',
      border: 'rgba(15, 118, 110, 0.14)',
      textPrimary: '#0f292a',
      textMuted: '#477073',
      accent: '#0f766e',
      accentStrong: '#115e59',
      gradient: 'linear-gradient(135deg, #06b6d4 0%, #10b981 52%, #f97316 100%)',
    },
    dark: {
      canvas: '#1e292a',
      rail: '#212e30',
      surface: '#233437',
      elevated: '#263c40',
      border: 'rgba(45, 212, 191, 0.18)',
      textPrimary: '#d7e5e3',
      textMuted: '#8eb4b1',
      accent: '#2dd4bf',
      accentStrong: '#0f766e',
      gradient: 'linear-gradient(135deg, #06b6d4 0%, #10b981 52%, #f97316 100%)',
    },
  },
  {
    id: 'unicorn',
    group: 'fun',
    emoji: '🦄',
    labelFr: 'Licorne',
    labelEn: 'Unicorn',
    descriptionFr: 'Pastel irisé & arc-en-ciel',
    descriptionEn: 'Iridescent pastel rainbow',
    light: {
      canvas: '#fcf8ff',
      rail: '#f4ecfe',
      surface: '#ffffff',
      elevated: '#f3e8ff',
      border: 'rgba(162, 28, 175, 0.14)',
      textPrimary: '#28153d',
      textMuted: '#715191',
      accent: '#a21caf',
      accentStrong: '#86198f',
      gradient: 'linear-gradient(135deg, #38bdf8 0%, #c084fc 48%, #f472b6 100%)',
    },
    dark: {
      canvas: '#282335',
      rail: '#2d283e',
      surface: '#332c47',
      elevated: '#3c3255',
      border: 'rgba(232, 121, 249, 0.2)',
      textPrimary: '#e7e0ed',
      textMuted: '#b9a3d1',
      accent: '#e879f9',
      accentStrong: '#a21caf',
      gradient: 'linear-gradient(135deg, #38bdf8 0%, #c084fc 48%, #f472b6 100%)',
    },
  },
  {
    id: 'matcha',
    group: 'fun',
    emoji: '🍵',
    labelFr: 'Matcha Latte',
    labelEn: 'Matcha Latte',
    descriptionFr: 'Thé matcha & fraise douce',
    descriptionEn: 'Creamy matcha & strawberry',
    light: {
      canvas: '#f8faf4',
      rail: '#eff4e7',
      surface: '#ffffff',
      elevated: '#ecf2e2',
      border: 'rgba(77, 124, 15, 0.14)',
      textPrimary: '#1f2915',
      textMuted: '#5e704a',
      accent: '#4d7c0f',
      accentStrong: '#3f6212',
      gradient: 'linear-gradient(135deg, #65a30d 0%, #84cc16 55%, #ec4899 100%)',
    },
    dark: {
      canvas: '#242921',
      rail: '#282e24',
      surface: '#2b3427',
      elevated: '#313b2b',
      border: 'rgba(163, 230, 53, 0.18)',
      textPrimary: '#dfe4da',
      textMuted: '#a1b390',
      accent: '#a3e635',
      accentStrong: '#4d7c0f',
      gradient: 'linear-gradient(135deg, #65a30d 0%, #84cc16 55%, #f472b6 100%)',
    },
  },
  {
    id: 'sunset',
    group: 'fun',
    emoji: '🌇',
    labelFr: 'Sunset Synth',
    labelEn: 'Sunset Synth',
    descriptionFr: 'Corail rétro & néon violet',
    descriptionEn: 'Synthwave coral & twilight',
    light: {
      canvas: '#fff8f5',
      rail: '#fdeee8',
      surface: '#ffffff',
      elevated: '#fce9e1',
      border: 'rgba(194, 65, 12, 0.14)',
      textPrimary: '#301712',
      textMuted: '#805147',
      accent: '#c2410c',
      accentStrong: '#9a3412',
      gradient: 'linear-gradient(135deg, #f97316 0%, #ec4899 52%, #8b5cf6 100%)',
    },
    dark: {
      canvas: '#2b232c',
      rail: '#322734',
      surface: '#382b3c',
      elevated: '#433147',
      border: 'rgba(251, 146, 60, 0.18)',
      textPrimary: '#ece0da',
      textMuted: '#c5a39c',
      accent: '#fb923c',
      accentStrong: '#c2410c',
      gradient: 'linear-gradient(135deg, #fb923c 0%, #ec4899 52%, #8b5cf6 100%)',
    },
  },
  {
    id: 'bubblegum',
    group: 'fun',
    emoji: '🫧',
    labelFr: 'Bubblegum',
    labelEn: 'Bubblegum',
    descriptionFr: 'Fraise pop & bleu bonbon',
    descriptionEn: 'Candy pink & electric sky',
    light: {
      canvas: '#fdf6fb',
      rail: '#f9eaf5',
      surface: '#ffffff',
      elevated: '#f7e5f2',
      border: 'rgba(200, 30, 107, 0.14)',
      textPrimary: '#2d1329',
      textMuted: '#7c4d75',
      accent: '#c81e6b',
      accentStrong: '#9f1252',
      gradient: 'linear-gradient(135deg, #ec4899 0%, #a855f7 50%, #38bdf8 100%)',
    },
    dark: {
      canvas: '#2a2331',
      rail: '#302739',
      surface: '#362c41',
      elevated: '#3f324e',
      border: 'rgba(255, 107, 181, 0.2)',
      textPrimary: '#ebdfe8',
      textMuted: '#c3a0bd',
      accent: '#ff6bb5',
      accentStrong: '#be185d',
      gradient: 'linear-gradient(135deg, #ec4899 0%, #a855f7 50%, #38bdf8 100%)',
    },
  },
  {
    id: 'cyber',
    group: 'fun',
    emoji: '⚡',
    labelFr: 'Cyber Lime',
    labelEn: 'Cyber Lime',
    descriptionFr: 'Néon arcade & acide',
    descriptionEn: 'Arcade neon lime & cyan',
    light: {
      canvas: '#f5fbf6',
      rail: '#e9f6ec',
      surface: '#ffffff',
      elevated: '#e5f4e8',
      border: 'rgba(21, 128, 61, 0.14)',
      textPrimary: '#102616',
      textMuted: '#4a6e54',
      accent: '#15803d',
      accentStrong: '#166534',
      gradient: 'linear-gradient(135deg, #16a34a 0%, #84cc16 52%, #06b6d4 100%)',
    },
    dark: {
      canvas: '#202623',
      rail: '#232c27',
      surface: '#26322c',
      elevated: '#293a32',
      border: 'rgba(132, 204, 22, 0.18)',
      textPrimary: '#d7e6dc',
      textMuted: '#8fb29c',
      accent: '#84cc16',
      accentStrong: '#15803d',
      gradient: 'linear-gradient(135deg, #22c55e 0%, #a3e635 52%, #06b6d4 100%)',
    },
  },
  // Iconic & Dev Themes (7)
  {
    id: 'catppuccin',
    group: 'dev',
    emoji: '🐱',
    labelFr: 'Catppuccin',
    labelEn: 'Catppuccin',
    descriptionFr: 'Latte & Mocha pastel',
    descriptionEn: 'Pastel Latte & Mocha',
    light: {
      canvas: '#eff1f5',
      rail: '#e6e9ef',
      surface: '#ffffff',
      elevated: '#dce0e8',
      border: 'rgba(114, 64, 217, 0.14)',
      textPrimary: '#33364c',
      textMuted: '#656a85',
      accent: '#7240d9',
      accentStrong: '#5c2fc2',
      gradient: 'linear-gradient(135deg, #8839ef 0%, #ea76cb 52%, #fe640b 100%)',
    },
    dark: {
      canvas: '#2a2a37',
      rail: '#252530',
      surface: '#323444',
      elevated: '#3a3b4a',
      border: 'rgba(203, 166, 247, 0.18)',
      textPrimary: '#ced6f0',
      textMuted: '#abb0c6',
      accent: '#cba6f7',
      accentStrong: '#7c4dff',
      gradient: 'linear-gradient(135deg, #cba6f7 0%, #f5c2e7 52%, #fab387 100%)',
    },
  },
  {
    id: 'nord',
    group: 'dev',
    emoji: '❄️',
    labelFr: 'Nord',
    labelEn: 'Nord',
    descriptionFr: 'Givre arctique & nuit polaire',
    descriptionEn: 'Arctic frost & polar night',
    light: {
      canvas: '#eceff4',
      rail: '#e5e9f0',
      surface: '#ffffff',
      elevated: '#d8dee9',
      border: 'rgba(59, 110, 165, 0.16)',
      textPrimary: '#2e3440',
      textMuted: '#546075',
      accent: '#3b6ea5',
      accentStrong: '#2e5987',
      gradient: 'linear-gradient(135deg, #5e81ac 0%, #81a1c1 52%, #88c0d0 100%)',
    },
    dark: {
      canvas: '#2b2f37',
      rail: '#2f343e',
      surface: '#343942',
      elevated: '#3a404d',
      border: 'rgba(136, 192, 208, 0.18)',
      textPrimary: '#e0e2e7',
      textMuted: '#abb7ca',
      accent: '#88c0d0',
      accentStrong: '#3b6ea5',
      gradient: 'linear-gradient(135deg, #5e81ac 0%, #81a1c1 52%, #8fbcbb 100%)',
    },
  },
  {
    id: 'dracula',
    group: 'dev',
    emoji: '🧛',
    labelFr: 'Dracula',
    labelEn: 'Dracula',
    descriptionFr: 'Vampire néon & nuit violette',
    descriptionEn: 'Classic vampire violet & cyan',
    light: {
      canvas: '#f8f8f2',
      rail: '#efefe6',
      surface: '#ffffff',
      elevated: '#eaeae0',
      border: 'rgba(124, 58, 237, 0.14)',
      textPrimary: '#282a36',
      textMuted: '#606582',
      accent: '#7c3aed',
      accentStrong: '#6428cc',
      gradient: 'linear-gradient(135deg, #9580ff 0%, #ff79c6 52%, #8be9fd 100%)',
    },
    dark: {
      canvas: '#2b2c34',
      rail: '#26272d',
      surface: '#343640',
      elevated: '#3a3d49',
      border: 'rgba(189, 147, 249, 0.2)',
      textPrimary: '#e2e2dd',
      textMuted: '#acb2d4',
      accent: '#be94f9',
      accentStrong: '#7c3aed',
      gradient: 'linear-gradient(135deg, #bd93f9 0%, #ff79c6 52%, #8be9fd 100%)',
    },
  },
  {
    id: 'tokyo',
    group: 'dev',
    emoji: '⛩️',
    labelFr: 'Tokyo Night',
    labelEn: 'Tokyo Night',
    descriptionFr: 'Néon Shibuya & indigo urbain',
    descriptionEn: 'Shibuya neon & urban indigo',
    light: {
      canvas: '#e1e2e7',
      rail: '#d0d5e3',
      surface: '#eceef4',
      elevated: '#cfd3e0',
      border: 'rgba(46, 85, 184, 0.18)',
      textPrimary: '#2a304d',
      textMuted: '#525a7d',
      accent: '#2e55b8',
      accentStrong: '#2c4fa8',
      gradient: 'linear-gradient(135deg, #3760bf 0%, #7847bd 52%, #d20065 100%)',
    },
    dark: {
      canvas: '#282932',
      rail: '#24242b',
      surface: '#303342',
      elevated: '#373a4a',
      border: 'rgba(122, 162, 247, 0.22)',
      textPrimary: '#c1caf0',
      textMuted: '#a5add5',
      accent: '#7ba3f7',
      accentStrong: '#3d59a1',
      gradient: 'linear-gradient(135deg, #7aa2f7 0%, #bb9af7 52%, #f7768e 100%)',
    },
  },
  {
    id: 'everforest',
    group: 'dev',
    emoji: '🌿',
    labelFr: 'Everforest',
    labelEn: 'Everforest',
    descriptionFr: 'Mousse douce & bois chaud',
    descriptionEn: 'Soft moss & warm timber',
    light: {
      canvas: '#fdf6e3',
      rail: '#f4edd7',
      surface: '#fffbef',
      elevated: '#efe7ce',
      border: 'rgba(79, 122, 40, 0.16)',
      textPrimary: '#2d353b',
      textMuted: '#63706c',
      accent: '#4f7a28',
      accentStrong: '#3f631f',
      gradient: 'linear-gradient(135deg, #8da101 0%, #35a77c 55%, #dfa000 100%)',
    },
    dark: {
      canvas: '#2a2f33',
      rail: '#262a2d',
      surface: '#333a3e',
      elevated: '#384145',
      border: 'rgba(167, 192, 128, 0.18)',
      textPrimary: '#d2c6ad',
      textMuted: '#bcb6a4',
      accent: '#a7c080',
      accentStrong: '#4f7a28',
      gradient: 'linear-gradient(135deg, #a7c080 0%, #83c092 55%, #dbbc7f 100%)',
    },
  },
  {
    id: 'gruvbox',
    group: 'dev',
    emoji: '🪵',
    labelFr: 'Gruvbox',
    labelEn: 'Gruvbox',
    descriptionFr: 'Rétro ambre & terre cuite',
    descriptionEn: 'Retro warm amber & terracotta',
    light: {
      canvas: '#fbf1c7',
      rail: '#f2e5bc',
      surface: '#fff8dc',
      elevated: '#ebdbb2',
      border: 'rgba(175, 58, 3, 0.16)',
      textPrimary: '#282828',
      textMuted: '#665c54',
      accent: '#af3a03',
      accentStrong: '#8f2e02',
      gradient: 'linear-gradient(135deg, #d65d0e 0%, #d79921 55%, #98971a 100%)',
    },
    dark: {
      canvas: '#292b2c',
      rail: '#303030',
      surface: '#353535',
      elevated: '#3f3b3a',
      border: 'rgba(250, 189, 47, 0.18)',
      textPrimary: '#e9dbb7',
      textMuted: '#bcaf9d',
      accent: '#fabd2f',
      accentStrong: '#b54708',
      gradient: 'linear-gradient(135deg, #fe8019 0%, #fabd2f 55%, #b8bb26 100%)',
    },
  },
  {
    id: 'rosepine',
    group: 'dev',
    emoji: '🌹',
    labelFr: 'Rosé Pine',
    labelEn: 'Rosé Pine',
    descriptionFr: 'Pin doré, aube & iris velours',
    descriptionEn: 'Dawn gold, muted rose & pine',
    light: {
      canvas: '#faf4ed',
      rail: '#f2e9e1',
      surface: '#fffaf3',
      elevated: '#ece2d8',
      border: 'rgba(168, 68, 96, 0.15)',
      textPrimary: '#40395c',
      textMuted: '#6b6487',
      accent: '#a84460',
      accentStrong: '#8f354f',
      gradient: 'linear-gradient(135deg, #d7827e 0%, #ea9d34 52%, #907aa9 100%)',
    },
    dark: {
      canvas: '#292732',
      rail: '#2e2c3a',
      surface: '#333042',
      elevated: '#3a374d',
      border: 'rgba(235, 188, 186, 0.18)',
      textPrimary: '#e0def2',
      textMuted: '#afaaca',
      accent: '#ebbcba',
      accentStrong: '#a84460',
      gradient: 'linear-gradient(135deg, #ebbcba 0%, #f6c177 52%, #c4a7e7 100%)',
    },
  },
  // Additional Fun & Pop Themes (+4)
  {
    id: 'aurora',
    group: 'fun',
    emoji: '🌌',
    labelFr: 'Aurore Boréale',
    labelEn: 'Aurora',
    descriptionFr: 'Voile boréal turquoise & violet',
    descriptionEn: 'Boreal teal & violet shimmer',
    light: {
      canvas: '#f3fafc',
      rail: '#e5f4f8',
      surface: '#ffffff',
      elevated: '#e0f2f7',
      border: 'rgba(14, 116, 144, 0.14)',
      textPrimary: '#102630',
      textMuted: '#486e80',
      accent: '#0e7490',
      accentStrong: '#155e75',
      gradient: 'linear-gradient(135deg, #10b981 0%, #06b6d4 50%, #8b5cf6 100%)',
    },
    dark: {
      canvas: '#1e272d',
      rail: '#212c34',
      surface: '#24313c',
      elevated: '#263947',
      border: 'rgba(34, 211, 238, 0.18)',
      textPrimary: '#d5e5e9',
      textMuted: '#88b1bd',
      accent: '#22d3ee',
      accentStrong: '#0e7490',
      gradient: 'linear-gradient(135deg, #34d399 0%, #22d3ee 50%, #a78bfa 100%)',
    },
  },
  {
    id: 'yuzu',
    group: 'fun',
    emoji: '🍋',
    labelFr: 'Yuzu Spritz',
    labelEn: 'Yuzu Spritz',
    descriptionFr: 'Agrume solaire & zeste citron',
    descriptionEn: 'Sunny yuzu zest & coral spritz',
    light: {
      canvas: '#fffdf2',
      rail: '#faf4dc',
      surface: '#ffffff',
      elevated: '#f7efd0',
      border: 'rgba(154, 103, 0, 0.15)',
      textPrimary: '#2e240c',
      textMuted: '#756335',
      accent: '#9a6700',
      accentStrong: '#7d5200',
      gradient: 'linear-gradient(135deg, #eab308 0%, #f59e0b 52%, #f97316 100%)',
    },
    dark: {
      canvas: '#29271f',
      rail: '#2f2c22',
      surface: '#353125',
      elevated: '#3d3728',
      border: 'rgba(250, 204, 21, 0.18)',
      textPrimary: '#e7e2cf',
      textMuted: '#b6ab86',
      accent: '#facc15',
      accentStrong: '#9a6700',
      gradient: 'linear-gradient(135deg, #facc15 0%, #fbbf24 52%, #fb923c 100%)',
    },
  },
  {
    id: 'nebula',
    group: 'fun',
    emoji: '🪐',
    labelFr: 'Nébuleuse',
    labelEn: 'Nebula',
    descriptionFr: 'Indigo cosmique & or stellaire',
    descriptionEn: 'Cosmic indigo & starlight gold',
    light: {
      canvas: '#f6f5fe',
      rail: '#eceaf9',
      surface: '#ffffff',
      elevated: '#e8e5f8',
      border: 'rgba(91, 66, 196, 0.15)',
      textPrimary: '#1a1438',
      textMuted: '#5b4e8f',
      accent: '#5b42c4',
      accentStrong: '#4731a3',
      gradient: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 52%, #f59e0b 100%)',
    },
    dark: {
      canvas: '#232231',
      rail: '#28273a',
      surface: '#2d2b45',
      elevated: '#343154',
      border: 'rgba(252, 211, 77, 0.18)',
      textPrimary: '#e2e1ef',
      textMuted: '#aaa3c9',
      accent: '#fcd34d',
      accentStrong: '#5b42c4',
      gradient: 'linear-gradient(135deg, #6366f1 0%, #a855f7 52%, #fcd34d 100%)',
    },
  },
  {
    id: 'berry',
    group: 'fun',
    emoji: '🍓',
    labelFr: 'Sorbet Myrtille',
    labelEn: 'Berry Sorbet',
    descriptionFr: 'Myrtille givrée & framboise',
    descriptionEn: 'Frosted blueberry & raspberry',
    light: {
      canvas: '#f7f5fd',
      rail: '#eeeaf9',
      surface: '#ffffff',
      elevated: '#ebe4f8',
      border: 'rgba(126, 34, 206, 0.14)',
      textPrimary: '#221438',
      textMuted: '#664c8c',
      accent: '#7e22ce',
      accentStrong: '#6b21a8',
      gradient: 'linear-gradient(135deg, #6366f1 0%, #9333ea 52%, #f43f5e 100%)',
    },
    dark: {
      canvas: '#282333',
      rail: '#2e273c',
      surface: '#342b46',
      elevated: '#3c3155',
      border: 'rgba(192, 132, 252, 0.19)',
      textPrimary: '#e5e0ed',
      textMuted: '#b5a3d3',
      accent: '#c185fc',
      accentStrong: '#7e22ce',
      gradient: 'linear-gradient(135deg, #818cf8 0%, #c084fc 52%, #fb7185 100%)',
    },
  },
];

export interface ReadingFontMeta {
  id: ReadingFontFamily;
  sample: string;
  cssFamily: string;
}

export const READING_FONTS: ReadingFontMeta[] = [
  {
    id: 'sans',
    sample: 'Aa',
    cssFamily: "var(--font-sans)",
  },
  {
    id: 'serif',
    sample: 'Aa',
    cssFamily: "var(--font-serif)",
  },
  {
    id: 'mono',
    sample: 'Aa',
    cssFamily: "var(--font-mono)",
  },
];

export interface AppearanceSettings {
  theme: ThemeMode;
  preset: ThemePresetId;
  readingFont: ReadingFontFamily;
  readingFontSize: number;
}

export function normalizeThemeMode(raw?: string | null): ThemeMode {
  if (raw === 'light' || raw === 'dark') return raw;
  return 'system';
}

export function normalizeThemePresetId(raw?: string | null): ThemePresetId {
  switch (raw) {
    case 'nooki':
    case 'sanctuary':
    case 'twilight':
    case 'ocean':
    case 'paper':
    case 'sakura':
    case 'graphite':
    case 'soda':
    case 'unicorn':
    case 'matcha':
    case 'sunset':
    case 'bubblegum':
    case 'cyber':
    case 'catppuccin':
    case 'nord':
    case 'dracula':
    case 'tokyo':
    case 'everforest':
    case 'gruvbox':
    case 'rosepine':
    case 'aurora':
    case 'yuzu':
    case 'nebula':
    case 'berry':
      return raw;
    default:
      return DEFAULT_THEME_PRESET;
  }
}

export function normalizeReadingFont(raw?: string | null): ReadingFontFamily {
  if (raw === 'serif' || raw === 'mono') return raw;
  return DEFAULT_READING_FONT;
}

export function clampReadingFontSize(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_READING_FONT_SIZE;
  }
  return Math.min(MAX_READING_FONT_SIZE, Math.max(MIN_READING_FONT_SIZE, Math.round(raw)));
}

export function getThemePresetMeta(preset?: ThemePresetId | string | null): ThemePresetMeta {
  const id = normalizeThemePresetId(preset);
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

export function getThemePresetLabel(meta: ThemePresetMeta, locale: Locale): string {
  return locale === 'en' ? meta.labelEn : meta.labelFr;
}

export function getThemePresetDescription(meta: ThemePresetMeta, locale: Locale): string {
  return locale === 'en' ? meta.descriptionEn : meta.descriptionFr;
}

export function getMermaidThemeVariables(
  preset: ThemePresetId,
  isDark: boolean
): Record<string, string | boolean> {
  const meta = getThemePresetMeta(preset);
  const s = isDark ? meta.dark : meta.light;
  return {
    darkMode: isDark,
    background: s.surface,
    primaryColor: s.elevated,
    primaryTextColor: s.textPrimary,
    primaryBorderColor: s.accent,
    secondaryColor: s.rail,
    secondaryTextColor: s.textPrimary,
    secondaryBorderColor: s.border,
    tertiaryColor: s.canvas,
    tertiaryTextColor: s.textPrimary,
    lineColor: s.accent,
    textColor: s.textPrimary,
    mainBkg: s.elevated,
    nodeBorder: s.accent,
    clusterBkg: s.rail,
    clusterBorder: s.border,
    edgeLabelBackground: s.surface,
    titleColor: s.textPrimary,
    actorBkg: s.elevated,
    actorBorder: s.accent,
    actorTextColor: s.textPrimary,
    signalColor: s.textPrimary,
    signalTextColor: s.textPrimary,
  };
}

export function applyAppearanceToDocument(opts: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const theme = normalizeThemeMode(opts.theme);
  const preset = normalizeThemePresetId(opts.preset);
  const readingFont = normalizeReadingFont(opts.readingFont);
  const readingFontSize = clampReadingFontSize(opts.readingFontSize);

  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  meta.content = theme === 'system' ? 'light dark' : theme;

  document.documentElement.dataset.theme = preset;
  document.documentElement.dataset.readingFont = readingFont;
  document.documentElement.style.setProperty('--reading-font-size', `${readingFontSize}px`);
}

export function saveBootAppearanceCache(opts: AppearanceSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: AppearanceSettings = {
      theme: normalizeThemeMode(opts.theme),
      preset: normalizeThemePresetId(opts.preset),
      readingFont: normalizeReadingFont(opts.readingFont),
      readingFontSize: clampReadingFontSize(opts.readingFontSize),
    };
    localStorage.setItem(APPEARANCE_BOOT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors (private mode / restricted environments)
  }
}

export function applyBootAppearanceCache(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(APPEARANCE_BOOT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    applyAppearanceToDocument({
      theme: normalizeThemeMode(parsed.theme),
      preset: normalizeThemePresetId(parsed.preset),
      readingFont: normalizeReadingFont(parsed.readingFont),
      readingFontSize: clampReadingFontSize(parsed.readingFontSize),
    });
  } catch {
    // Ignore malformed cache or unavailable storage
  }
}
