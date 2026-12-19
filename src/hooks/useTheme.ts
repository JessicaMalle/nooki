import { useEffect } from 'react';
import type { ThemeMode } from '@/types';

export function useTheme(theme: ThemeMode) {
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'color-scheme';
      document.head.appendChild(meta);
    }
    meta.content = theme === 'system' ? 'light dark' : theme;
  }, [theme]);
}
