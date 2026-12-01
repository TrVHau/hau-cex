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

export function validateStrongPassword(password: string): string | null {
  const c = getPasswordChecks(password);
  if (!c.minLength) {
    return 'Mật khẩu phải từ 8 đến 100 ký tự.';
  }
  if (!c.noSpaces) {
    return 'Mật khẩu không được chứa khoảng trắng.';
  }
  if (!c.hasUpper || !c.hasLower || !c.hasDigit || !c.hasSpecial) {
    return 'Mật khẩu phải bao gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.';
  }
  return null;
}
