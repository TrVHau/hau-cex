import { authEn, authVi } from './i18n/auth';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

export interface PasswordChecks {
  minLength: boolean;
  hasLower: boolean;
  hasUpper: boolean;
  hasDigit: boolean;
  hasSpecial: boolean;
  noSpaces: boolean;
}

export function getPasswordChecks(password: string): PasswordChecks {
  return {
    minLength: password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasDigit: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9\s]/.test(password),
    noSpaces: password.length > 0 && !/\s/.test(password),
  };
}

export type PasswordErrorKey =
  | 'auth.pwdErrLength'
  | 'auth.pwdErrSpaces'
  | 'auth.pwdErrComplexity';

export function getPasswordErrorKey(password: string): PasswordErrorKey | null {
  const c = getPasswordChecks(password);
  if (!c.minLength) return 'auth.pwdErrLength';
  if (!c.noSpaces) return 'auth.pwdErrSpaces';
  if (!c.hasUpper || !c.hasLower || !c.hasDigit || !c.hasSpecial) {
    return 'auth.pwdErrComplexity';
  }
  return null;
}

export function validateStrongPassword(
  password: string,
  tFn?: (key: PasswordErrorKey) => string,
): string | null {
  const key = getPasswordErrorKey(password);
  if (!key) return null;
  if (tFn) return tFn(key);
  const lang =
    typeof localStorage !== 'undefined' && localStorage.getItem('hau_cex_lang') === 'en'
      ? 'en'
      : 'vi';
  return lang === 'en' ? authEn[key] : authVi[key];
}
