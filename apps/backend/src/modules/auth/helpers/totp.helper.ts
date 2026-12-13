import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { TOTP_CODE_REGEX } from '../../../common';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_CIPHER_PREFIX = 'enc:v1:';

function deriveAesKey(keyMaterial: string): Buffer {
  return createHash('sha256').update(`hau-cex-totp-v1:${keyMaterial}`).digest();
}

/** Mã hóa TOTP secret bằng AES-256-GCM trước khi lưu DB */
export function encryptTotpSecret(
  plainSecret: string,
  keyMaterial: string,
): string {
  const key = deriveAesKey(keyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainSecret, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${TOTP_CIPHER_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Giải mã TOTP secret (hỗ trợ cả secret plaintext cũ trước P1-4) */
export function decryptTotpSecret(
  storedSecret: string,
  keyMaterial: string,
): string {
  if (!storedSecret.startsWith(TOTP_CIPHER_PREFIX)) {
    return storedSecret;
  }
  const rest = storedSecret.slice(TOTP_CIPHER_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted TOTP secret');
  }
  const [ivHex, tagHex, cipherHex] = parts;
  const key = deriveAesKey(keyMaterial);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/** Sinh secret ngẫu nhiên 20 bytes được encode chuẩn Base32 (RFC 4648) */
export function generateBase32Secret(byteLength = 20): string {
  const bytes = randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/** Decode chuỗi Base32 thành Buffer */
export function decodeBase32(input: string): Buffer {
  const normalized = input.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const char of normalized) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error('Invalid Base32 secret character');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

/** Sinh mã OTP 6 chữ số theo RFC 6238 (SHA-1, bước 30s) cho counter cụ thể */
function generateTotpAtCounter(secret: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac('sha1', secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binaryCode =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  const otp = binaryCode % 1_000_000;
  return otp.toString().padStart(6, '0');
}

export function computeTotpForStep(base32Secret: string, step: number): string {
  return generateTotpAtCounter(decodeBase32(base32Secret), step);
}

export function generateTotpCode(base32Secret: string, stepOffset = 0): string {
  const step = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  return computeTotpForStep(base32Secret, step);
}

export function verifyTotpCodeWithStep(
  base32Secret: string,
  code: string,
  windowSteps = 1,
): { valid: boolean; matchedStep: number | null } {
  const trimmed = code.trim();
  if (!TOTP_CODE_REGEX.test(trimmed))
    return { valid: false, matchedStep: null };

  let secretBuf: Buffer;
  try {
    secretBuf = decodeBase32(base32Secret);
  } catch {
    return { valid: false, matchedStep: null };
  }

  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const targetBuf = Buffer.from(trimmed, 'utf8');

  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const step = currentStep + offset;
    const candidate = generateTotpAtCounter(secretBuf, step);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      candidateBuf.length === targetBuf.length &&
      timingSafeEqual(candidateBuf, targetBuf)
    ) {
      return { valid: true, matchedStep: step };
    }
  }

  return { valid: false, matchedStep: null };
}

/** Tạo otpauth:// URI tương thích Google Authenticator / Authy */
export function buildOtpAuthUri(
  secret: string,
  accountEmail: string,
  issuer = 'HAU-CEX',
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
