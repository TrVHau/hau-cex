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

const DEFAULT_PWD_ERRORS: Record<'en' | 'vi', Record<PasswordErrorKey, string>> = {
  en: {
    'auth.pwdErrLength': 'Password must be 8 to 100 characters.',
    'auth.pwdErrSpaces': 'Password must not contain whitespace.',
    'auth.pwdErrComplexity': 'Password must include uppercase, lowercase, number, and special character.',
  },
  vi: {
    'auth.pwdErrLength': 'Mật khẩu phải từ 8 đến 100 ký tự.',
    'auth.pwdErrSpaces': 'Mật khẩu không được chứa khoảng trắng.',
    'auth.pwdErrComplexity': 'Mật khẩu phải bao gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.',
  },
};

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
  return DEFAULT_PWD_ERRORS[lang][key];
}
