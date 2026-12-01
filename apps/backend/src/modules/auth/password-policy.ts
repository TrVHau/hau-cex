export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

export const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{8,100}$/;

export const STRONG_PASSWORD_MESSAGE =
  'Password must be 8-100 characters with no spaces and include uppercase, lowercase, number, and special character';
