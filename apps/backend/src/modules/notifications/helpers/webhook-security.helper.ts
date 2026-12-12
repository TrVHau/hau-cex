import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ValidationException } from '../../../common';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLoopbackHost(lower.slice(7));
    }
  }

  return false;
}

export function assertSafeWebhookUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationException('Webhook URL is invalid');
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new ValidationException(
      'Webhook URL must use http or https protocol',
    );
  }
  if (parsed.username || parsed.password) {
    throw new ValidationException(
      'Webhook URL must not contain embedded credentials',
    );
  }

  const allowPrivate =
    process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] === 'true' ||
    process.env['NODE_ENV'] === 'test';
  if (!allowPrivate && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new ValidationException(
      'Webhook URL cannot target private or loopback network hosts',
    );
  }

  return parsed;
}

export async function assertResolvedWebhookSafe(
  rawUrl: string,
  lookupHost: (
    hostname: string,
    options: { all: true },
  ) => Promise<Array<{ address: string }>> = lookup,
): Promise<URL> {
  const parsed = assertSafeWebhookUrl(rawUrl);
  const allowPrivate =
    process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] === 'true' ||
    process.env['NODE_ENV'] === 'test';
  if (allowPrivate || isIP(parsed.hostname) !== 0) {
    return parsed;
  }

  let resolved: Array<{ address: string }>;
  try {
    resolved = await lookupHost(parsed.hostname, { all: true });
  } catch {
    throw new ValidationException('Webhook hostname could not be resolved');
  }

  if (resolved.some((entry) => isPrivateOrLoopbackHost(entry.address))) {
    throw new ValidationException(
      'Webhook URL resolves to a restricted private or loopback IP address',
    );
  }
  return parsed;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`;
}

export function signWebhookPayload(
  secret: string,
  timestampMs: string,
  bodyJson: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampMs}.${bodyJson}`)
    .digest('hex');
}
