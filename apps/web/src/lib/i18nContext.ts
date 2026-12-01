import { createContext, useContext } from 'react';
import { adminEn, adminVi } from './i18n/admin';
import { authEn, authVi } from './i18n/auth';
import { commonEn, commonVi } from './i18n/common';
import { profileEn, profileVi } from './i18n/profile';
import { tradingEn, tradingVi } from './i18n/trading';
import { walletEn, walletVi } from './i18n/wallet';

export type SupportedLanguage = 'en' | 'vi';
export type TranslationVars = Record<string, string | number>;

const enDictionary = {
  ...commonEn,
  ...authEn,
  ...tradingEn,
  ...walletEn,
  ...profileEn,
  ...adminEn,
} as const;

const viDictionary: Record<keyof typeof enDictionary, string> = {
  ...commonVi,
  ...authVi,
  ...tradingVi,
  ...walletVi,
  ...profileVi,
  ...adminVi,
};

export const DICTIONARY = {
  en: enDictionary,
  vi: viDictionary,
} as const;

export type TranslationKey = keyof typeof enDictionary;

export function translate(
  language: SupportedLanguage,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const template = DICTIONARY[language][key] ?? DICTIONARY.en[key];
  if (!vars) {
    return template;
  }
  return Object.entries(vars).reduce(
    (acc, [varKey, val]) => acc.replaceAll(`{{${varKey}}}`, String(val)),
    template,
  );
}

export interface I18nContextValue {
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage, options?: { persist?: boolean }) => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
}

export const I18nContext = createContext<I18nContextValue>({
  language: 'en',
  setLanguage: () => undefined,
  t: (key, vars) => translate('en', key, vars),
});

export function useI18n() {
  return useContext(I18nContext);
}
