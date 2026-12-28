import { useEffect } from 'react';
import {
  applyAppearanceToDocument,
  clampReadingFontSize,
  normalizeReadingFont,
  normalizeThemeMode,
  normalizeThemePresetId,
  saveBootAppearanceCache,
} from '@/lib/themes';
import type { ReadingFontFamily, ThemeMode, ThemePresetId } from '@/types';

export interface UseThemeOptions {
  theme: ThemeMode;
  preset?: ThemePresetId;
  readingFont?: ReadingFontFamily;
  readingFontSize?: number;
  persistBootCache?: boolean;
}

export function useTheme(input: ThemeMode | UseThemeOptions) {
  const isObject = typeof input === 'object' && input !== null;
  const theme = normalizeThemeMode(isObject ? input.theme : input);
  const preset = normalizeThemePresetId(isObject ? input.preset : undefined);
  const readingFont = normalizeReadingFont(isObject ? input.readingFont : undefined);
  const readingFontSize = clampReadingFontSize(isObject ? input.readingFontSize : undefined);
  const persistBootCache = isObject ? input.persistBootCache !== false : true;

  useEffect(() => {
    const opts = { theme, preset, readingFont, readingFontSize };
    applyAppearanceToDocument(opts);
    if (persistBootCache) {
      saveBootAppearanceCache(opts);
    }
  }, [theme, preset, readingFont, readingFontSize, persistBootCache]);
}
