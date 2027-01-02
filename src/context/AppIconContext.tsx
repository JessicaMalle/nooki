import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { normalizeAppIconId, resolveAppIconSrc } from '@/lib/appIcons';
import { api } from '@/lib/tauri';
import type { AppIconId, ThemeMode } from '@/types';

interface AppIconContextValue {
  iconId: AppIconId;
  effectiveIconId: AppIconId;
  resolvedSrc: string;
  isDark: boolean;
  setPreviewIconId: (next: AppIconId | null) => void;
}

const AppIconContext = createContext<AppIconContextValue>({
  iconId: 'dynamic',
  effectiveIconId: 'dynamic',
  resolvedSrc: '/app-icons/default-dark.png',
  isDark: true,
  setPreviewIconId: () => {},
});

function detectSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

interface AppIconProviderProps {
  iconId?: AppIconId;
  theme: ThemeMode;
  syncDock?: boolean;
  children: ReactNode;
}

export function AppIconProvider({
  iconId: rawIconId,
  theme,
  syncDock = true,
  children,
}: AppIconProviderProps) {
  const iconId = normalizeAppIconId(rawIconId);
  const [previewIconId, setPreviewIconId] = useState<AppIconId | null>(null);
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

  const isDark = theme === 'dark' ? true : theme === 'light' ? false : systemDark;
  const isPreview = previewIconId !== null;
  const effectiveIconId = previewIconId ?? iconId;
  const resolvedSrc = resolveAppIconSrc(effectiveIconId, isDark);

  useEffect(() => {
    if (!syncDock) return;
    void api.setAppIconPreview(effectiveIconId, isDark, !isPreview).catch(() => {
      // Ignore in non-Tauri test/browser environments
    });
  }, [effectiveIconId, isDark, isPreview, syncDock]);

  const value = useMemo<AppIconContextValue>(
    () => ({
      iconId,
      effectiveIconId,
      resolvedSrc,
      isDark,
      setPreviewIconId,
    }),
    [iconId, effectiveIconId, resolvedSrc, isDark]
  );

  return <AppIconContext.Provider value={value}>{children}</AppIconContext.Provider>;
}

export function useAppIcon(): AppIconContextValue {
  return useContext(AppIconContext);
}

export function NookiIcon({
  alt = 'Nooki',
  className,
}: {
  alt?: string;
  className?: string;
}) {
  const { resolvedSrc } = useAppIcon();
  return <img src={resolvedSrc} alt={alt} className={className} />;
}
