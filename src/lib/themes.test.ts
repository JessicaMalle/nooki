// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import {
  APPEARANCE_BOOT_STORAGE_KEY,
  DEFAULT_READING_FONT_SIZE,
  MAX_READING_FONT_SIZE,
  MIN_READING_FONT_SIZE,
  THEME_PRESETS,
  applyAppearanceToDocument,
  applyBootAppearanceCache,
  clampReadingFontSize,
  getMermaidThemeVariables,
  normalizeReadingFont,
  normalizeThemeMode,
  normalizeThemePresetId,
  saveBootAppearanceCache,
} from '@/lib/themes';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-reading-font');
  document.documentElement.style.removeProperty('--reading-font-size');
  document.head.querySelector('meta[name="color-scheme"]')?.remove();
});

describe('themes registry and appearance helpers', () => {
  it('normalizes valid and unknown theme mode, preset, and reading font values', () => {
    expect(normalizeThemeMode('dark')).toBe('dark');
    expect(normalizeThemeMode('light')).toBe('light');
    expect(normalizeThemeMode('system')).toBe('system');
    expect(normalizeThemeMode('unknown')).toBe('system');

    for (const preset of THEME_PRESETS) {
      expect(normalizeThemePresetId(preset.id)).toBe(preset.id);
    }
    expect(normalizeThemePresetId('nonexistent')).toBe('nooki');
    expect(normalizeThemePresetId(null)).toBe('nooki');

    expect(normalizeReadingFont('sans')).toBe('sans');
    expect(normalizeReadingFont('serif')).toBe('serif');
    expect(normalizeReadingFont('mono')).toBe('mono');
    expect(normalizeReadingFont('comic')).toBe('sans');
  });

  it('clamps reading font size within allowed bounds', () => {
    expect(clampReadingFontSize(undefined)).toBe(DEFAULT_READING_FONT_SIZE);
    expect(clampReadingFontSize(Number.NaN)).toBe(DEFAULT_READING_FONT_SIZE);
    expect(clampReadingFontSize(8)).toBe(MIN_READING_FONT_SIZE);
    expect(clampReadingFontSize(28)).toBe(MAX_READING_FONT_SIZE);
    expect(clampReadingFontSize(16.6)).toBe(17);
  });

  it('provides complete swatches and Mermaid variables for all 24 curated presets', () => {
    expect(THEME_PRESETS).toHaveLength(24);
    const ids = new Set(THEME_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(24);
    expect(THEME_PRESETS.filter((p) => p.group === 'classic')).toHaveLength(7);
    expect(THEME_PRESETS.filter((p) => p.group === 'dev')).toHaveLength(7);
    expect(THEME_PRESETS.filter((p) => p.group === 'fun')).toHaveLength(10);

    for (const preset of THEME_PRESETS) {
      for (const variant of [preset.light, preset.dark]) {
        expect(variant.canvas).toMatch(/^#/);
        expect(variant.rail).toMatch(/^#/);
        expect(variant.surface).toMatch(/^#/);
        expect(variant.textPrimary).toMatch(/^#/);
        expect(variant.accent).toMatch(/^#/);
        expect(variant.accentStrong).toMatch(/^#/);
      }

      const darkVars = getMermaidThemeVariables(preset.id, true);
      const lightVars = getMermaidThemeVariables(preset.id, false);
      expect(darkVars.darkMode).toBe(true);
      expect(lightVars.darkMode).toBe(false);
      expect(darkVars.background).toBe(preset.dark.surface);
      expect(lightVars.background).toBe(preset.light.surface);
      expect(darkVars.primaryBorderColor).toBe(preset.dark.accent);
      expect(lightVars.primaryBorderColor).toBe(preset.light.accent);
    }
  });

  it('applies appearance attributes to document and round-trips boot cache', () => {
    applyAppearanceToDocument({
      theme: 'dark',
      preset: 'sanctuary',
      readingFont: 'serif',
      readingFontSize: 18,
    });

    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    expect(meta?.content).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('sanctuary');
    expect(document.documentElement.dataset.readingFont).toBe('serif');
    expect(document.documentElement.style.getPropertyValue('--reading-font-size')).toBe('18px');

    saveBootAppearanceCache({
      theme: 'light',
      preset: 'paper',
      readingFont: 'mono',
      readingFontSize: 14,
    });
    expect(localStorage.getItem(APPEARANCE_BOOT_STORAGE_KEY)).toBeTruthy();

    applyBootAppearanceCache();
    expect(meta?.content).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.dataset.readingFont).toBe('mono');
    expect(document.documentElement.style.getPropertyValue('--reading-font-size')).toBe('14px');
  });
});
