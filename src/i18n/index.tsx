import React, { createContext, useContext } from 'react';
import type { Locale } from '@/types';
import { en } from './en';
import { fr, type Translations } from './fr';

interface I18nContextValue {
  locale: Locale;
  t: Translations;
}

const I18nContext = createContext<I18nContextValue>({ locale: 'fr', t: fr });

export function I18nProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  const t: Translations = locale === 'en' ? en : fr;
  return <I18nContext.Provider value={{ locale, t }}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
