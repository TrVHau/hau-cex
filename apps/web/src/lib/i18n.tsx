import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePreferences, useUpdatePreferences } from '../hooks/useAuth';
import { authStore } from '../store/authStore';
import type { UserPreferences } from '../types';
import {
  I18nContext,
  translate,
  type SupportedLanguage,
  type TranslationKey,
  type TranslationVars,
} from './i18nContext';

const LANG_STORAGE_KEY = 'hau_cex_lang';

function readInitialLanguage(): SupportedLanguage {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'vi' || saved === 'en') {
      return saved;
    }
  } catch {
    // ignore storage failures
  }
  return 'en';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { data: preferences } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const [localLanguage, setLocalLanguage] = useState<SupportedLanguage>(
    readInitialLanguage,
  );

  const prefLanguage =
    preferences?.language === 'vi' || preferences?.language === 'en'
      ? preferences.language
      : null;
  const language = prefLanguage ?? localLanguage;

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, language);
    } catch {
      // ignore storage failures
    }
  }, [language]);

  const setLanguage = useCallback(
    (nextLang: SupportedLanguage, options?: { persist?: boolean }) => {
      setLocalLanguage(nextLang);
      try {
        localStorage.setItem(LANG_STORAGE_KEY, nextLang);
      } catch {
        // ignore
      }
      queryClient.setQueryData<UserPreferences | undefined>(['preferences'], (prev) =>
        prev ? { ...prev, language: nextLang } : prev,
      );
      if (options?.persist !== false && authStore.isLoggedIn()) {
        updatePreferences.mutate({ language: nextLang });
      }
    },
    [queryClient, updatePreferences],
  );

  const t = useCallback(
    (key: TranslationKey, vars?: TranslationVars): string =>
      translate(language, key, vars),
    [language],
  );

  return (
    <I18nContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </I18nContext.Provider>
  );
}
