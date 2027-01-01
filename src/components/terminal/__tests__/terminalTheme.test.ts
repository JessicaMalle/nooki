import { describe, expect, it } from 'vitest';
import {
  NOOKI_TERMINAL_DARK_THEME,
  NOOKI_TERMINAL_LIGHT_THEME,
  countPasteLines,
  escapePosixShellPath,
  getTerminalXtermTheme,
  isMultilinePaste,
  isSafeHttpUrl,
  resolveTerminalIsDark,
  stripTrailingNewlines,
} from '@/components/terminal/terminalTheme';
import { THEME_PRESETS } from '@/lib/themes';

describe('terminalTheme and safety helpers', () => {
  it('detects multiline and trailing-newline pastes', () => {
    expect(isMultilinePaste('npm run dev')).toBe(false);
    expect(isMultilinePaste('npm run dev\n')).toBe(true);
    expect(isMultilinePaste('line1\r\nline2')).toBe(true);
    expect(isMultilinePaste('echo hi\r')).toBe(true);
  });

  it('strips trailing newlines without modifying internal content', () => {
    expect(stripTrailingNewlines('cargo test\n')).toBe('cargo test');
    expect(stripTrailingNewlines('cargo test\r\n\n')).toBe('cargo test');
    expect(stripTrailingNewlines('a\nb\n')).toBe('a\nb');
  });

  it('counts paste lines across CRLF and LF', () => {
    expect(countPasteLines('')).toBe(0);
    expect(countPasteLines('single')).toBe(1);
    expect(countPasteLines('a\r\nb\nc')).toBe(3);
  });

  it('allows strictly http and https URLs', () => {
    expect(isSafeHttpUrl('https://localhost:5173/docs')).toBe(true);
    expect(isSafeHttpUrl('http://127.0.0.1:1424')).toBe(true);
    expect(isSafeHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('ssh://example.com')).toBe(false);
    expect(isSafeHttpUrl('https://example.com\ncurl evil')).toBe(false);
  });

  it('resolves terminal theme mode against app and system theme', () => {
    expect(resolveTerminalIsDark('light', 'dark', false)).toBe(true);
    expect(resolveTerminalIsDark('dark', 'light', true)).toBe(false);
    expect(resolveTerminalIsDark('dark', 'auto', false)).toBe(true);
    expect(resolveTerminalIsDark('light', 'auto', true)).toBe(false);
    expect(resolveTerminalIsDark('system', 'auto', true)).toBe(true);
    expect(resolveTerminalIsDark('system', 'auto', false)).toBe(false);
  });

  it('returns distinct harmonized dark and light xterm themes for all 24 presets', () => {
    expect(getTerminalXtermTheme(true)).toBe(NOOKI_TERMINAL_DARK_THEME);
    expect(getTerminalXtermTheme(false)).toBe(NOOKI_TERMINAL_LIGHT_THEME);

    const darkBgs = new Set<string>();
    const lightBgs = new Set<string>();
    for (const preset of THEME_PRESETS) {
      const dark = getTerminalXtermTheme(true, preset.id);
      const light = getTerminalXtermTheme(false, preset.id);
      expect(dark.background).toBe(preset.dark.canvas);
      expect(light.background).toBe(preset.light.canvas);
      expect(dark.cursor).toBe(preset.dark.accent);
      expect(light.cursor).toBe(preset.light.accent);
      darkBgs.add(dark.background!);
      lightBgs.add(light.background!);
    }
    expect(darkBgs.size).toBe(THEME_PRESETS.length);
    expect(lightBgs.size).toBe(THEME_PRESETS.length);
  });

  it('escapes dropped POSIX file paths safely without executing newlines', () => {
    expect(escapePosixShellPath('/Users/j/Projects/app/README.md')).toBe(
      '/Users/j/Projects/app/README.md'
    );
    expect(escapePosixShellPath("/Users/j/My Files/l'écran 1.png\nrm -rf /")).toBe(
      "'/Users/j/My Files/l'\\''écran 1.pngrm -rf /'"
    );
  });
});
