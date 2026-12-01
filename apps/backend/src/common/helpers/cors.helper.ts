const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function parseAllowedOrigins(
  raw = process.env['CORS_ORIGINS'],
): string[] | '*' {
  if (!raw || !raw.trim()) {
    return DEFAULT_ALLOWED_ORIGINS;
  }
  const trimmed = raw.trim();
  if (trimmed === '*') {
    return '*';
  }
  const list = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_ALLOWED_ORIGINS;
}

export function isOriginAllowed(origin: string | undefined): boolean {
  // Non-browser / same-origin / curl / server-to-server requests omit Origin header
  if (!origin) return true;
  const allowed = parseAllowedOrigins();
  if (allowed === '*') return true;
  return allowed.includes(origin);
}

export function corsOriginValidator(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  if (isOriginAllowed(origin)) {
    callback(null, true);
    return;
  }
  callback(new Error(`Origin ${origin} not allowed by CORS`), false);
}
