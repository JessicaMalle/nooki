import { describe, expect, it } from 'vitest';
import {
  countPasteLines,
  isMultilinePaste,
  isSafeHttpUrl,
  resolveTerminalIsDark,
  stripTrailingNewlines,
} from '@/components/terminal/terminalTheme';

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
});
