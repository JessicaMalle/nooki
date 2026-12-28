import type { ITheme } from '@xterm/xterm';
import type { TerminalThemeMode, ThemeMode } from '@/types';

export const NOOKI_TERMINAL_DARK_THEME: ITheme = {
  background: '#110d18',
  foreground: '#f4f0fa',
  cursor: '#a78bfa',
  cursorAccent: '#110d18',
  selectionBackground: 'rgba(167, 139, 250, 0.28)',
  selectionForeground: '#f4f0fa',
  selectionInactiveBackground: 'rgba(167, 139, 250, 0.16)',
  black: '#1f172e',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#2dd4bf',
  white: '#e9e4f5',
  brightBlack: '#76698e',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#e879f9',
  brightCyan: '#5eead4',
  brightWhite: '#ffffff',
};

export const NOOKI_TERMINAL_LIGHT_THEME: ITheme = {
  background: '#faf9fc',
  foreground: '#1f172e',
  cursor: '#7c3aed',
  cursorAccent: '#faf9fc',
  selectionBackground: 'rgba(124, 58, 237, 0.2)',
  selectionForeground: '#1f172e',
  selectionInactiveBackground: 'rgba(124, 58, 237, 0.12)',
  black: '#1f172e',
  red: '#b91c1c',
  green: '#15803d',
  yellow: '#b45309',
  blue: '#1d4ed8',
  magenta: '#7c3aed',
  cyan: '#0f766e',
  white: '#e9e4f5',
  brightBlack: '#6b5e82',
  brightRed: '#dc2626',
  brightGreen: '#16a34a',
  brightYellow: '#d97706',
  brightBlue: '#2563eb',
  brightMagenta: '#9333ea',
  brightCyan: '#0d9488',
  brightWhite: '#ffffff',
};

export function resolveTerminalIsDark(
  appTheme: ThemeMode,
  terminalThemeMode: TerminalThemeMode,
  systemPrefersDark: boolean
): boolean {
  if (terminalThemeMode === 'dark') return true;
  if (terminalThemeMode === 'light') return false;
  if (appTheme === 'dark') return true;
  if (appTheme === 'light') return false;
  return systemPrefersDark;
}

export function getTerminalXtermTheme(isDark: boolean): ITheme {
  return isDark ? NOOKI_TERMINAL_DARK_THEME : NOOKI_TERMINAL_LIGHT_THEME;
}

/**
 * Returns true if pasted text contains any line break (`\n` or `\r`), which could
 * immediately execute commands inside an interactive shell (anti-pastejacking guard).
 */
export function isMultilinePaste(text: string): boolean {
  return /[\r\n]/.test(text);
}

/**
 * Strips trailing carriage returns / newlines so a pasted command can be inspected
 * in the shell prompt before pressing Enter.
 */
export function stripTrailingNewlines(text: string): string {
  return text.replace(/[\r\n]+$/, '');
}

/**
 * Counts visible lines in a paste payload for the preview confirmation modal.
 */
export function countPasteLines(text: string): number {
  if (!text) return 0;
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').length;
}

/**
 * Restricts clickable terminal links strictly to http:// and https:// URLs.
 */
export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /[\s\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
