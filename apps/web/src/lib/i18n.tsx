import type { ReactNode } from 'react';
import { usePreferences } from '../hooks/useAuth';
import {
  DICTIONARY,
  I18nContext,
  type SupportedLanguage,
  type TranslationKey,
} from './i18nContext';

export function I18nProvider({ children }: { children: ReactNode }) {
  const { data: preferences } = usePreferences();
  const language: SupportedLanguage = preferences?.language === 'vi' ? 'vi' : 'en';
  const t = (key: TranslationKey): string => DICTIONARY[language][key] ?? DICTIONARY.en[key];

  return <I18nContext.Provider value={{ language, t }}>{children}</I18nContext.Provider>;
}
