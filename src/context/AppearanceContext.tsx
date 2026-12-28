import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTheme } from '@/hooks/useTheme';
import {
  DEFAULT_READING_FONT,
  DEFAULT_READING_FONT_SIZE,
  DEFAULT_THEME_PRESET,
  clampReadingFontSize,
  normalizeReadingFont,
  normalizeThemeMode,
  normalizeThemePresetId,
  type AppearanceSettings,
} from '@/lib/themes';
import type { ReadingFontFamily, ThemeMode, ThemePresetId } from '@/types';

interface AppearanceContextValue {
  theme: ThemeMode;
  preset: ThemePresetId;
  readingFont: ReadingFontFamily;
  readingFontSize: number;
  effectiveTheme: ThemeMode;
  effectivePreset: ThemePresetId;
  effectiveReadingFont: ReadingFontFamily;
  effectiveReadingFontSize: number;
  systemDark: boolean;
  isDark: boolean;
  setPreview: (next: Partial<AppearanceSettings> | null) => void;
}

function detectSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  theme: 'system',
  preset: DEFAULT_THEME_PRESET,
  readingFont: DEFAULT_READING_FONT,
  readingFontSize: DEFAULT_READING_FONT_SIZE,
  effectiveTheme: 'system',
  effectivePreset: DEFAULT_THEME_PRESET,
  effectiveReadingFont: DEFAULT_READING_FONT,
  effectiveReadingFontSize: DEFAULT_READING_FONT_SIZE,
  systemDark: true,
  isDark: true,
  setPreview: () => {},
});

interface AppearanceProviderProps {
  theme: ThemeMode;
  preset?: ThemePresetId;
  readingFont?: ReadingFontFamily;
  readingFontSize?: number;
  children: ReactNode;
}

export function AppearanceProvider({
  theme: rawTheme,
  preset: rawPreset,
  readingFont: rawReadingFont,
  readingFontSize: rawReadingFontSize,
  children,
}: AppearanceProviderProps) {
  const theme = normalizeThemeMode(rawTheme);
  const preset = normalizeThemePresetId(rawPreset);
  const readingFont = normalizeReadingFont(rawReadingFont);
  const readingFontSize = clampReadingFontSize(rawReadingFontSize);

  const [preview, setPreview] = useState<Partial<AppearanceSettings> | null>(null);
  const [systemDark, setSystemDark] = useState<boolean>(detectSystemDark);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const effectiveTheme = normalizeThemeMode(preview?.theme ?? theme);
  const effectivePreset = normalizeThemePresetId(preview?.preset ?? preset);
  const effectiveReadingFont = normalizeReadingFont(preview?.readingFont ?? readingFont);
  const effectiveReadingFontSize = clampReadingFontSize(
    preview?.readingFontSize ?? readingFontSize
  );
  const isDark =
    effectiveTheme === 'dark' ? true : effectiveTheme === 'light' ? false : systemDark;

  useTheme({
    theme: effectiveTheme,
    preset: effectivePreset,
    readingFont: effectiveReadingFont,
    readingFontSize: effectiveReadingFontSize,
    persistBootCache: preview === null,
  });

  const value = useMemo<AppearanceContextValue>(
    () => ({
      theme,
      preset,
      readingFont,
      readingFontSize,
      effectiveTheme,
      effectivePreset,
      effectiveReadingFont,
      effectiveReadingFontSize,
      systemDark,
      isDark,
      setPreview,
    }),
    [
      theme,
      preset,
      readingFont,
      readingFontSize,
      effectiveTheme,
      effectivePreset,
      effectiveReadingFont,
      effectiveReadingFontSize,
      systemDark,
      isDark,
    ]
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}
