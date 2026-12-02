const AUTH_REFRESH_BYPASS_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
];

export function shouldBypassProactiveRefresh(url: string | undefined): boolean {
  if (!url) return false;
  return AUTH_REFRESH_BYPASS_PATHS.some((path) => url.includes(path));
}

export function parseJwtExpiryMs(token: string | null | undefined): number | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const decoded = atob(padded);
    const payload = JSON.parse(decoded) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export function isTokenExpiringSoon(
  token: string | null | undefined,
  skewMs = 30_000,
  nowMs = Date.now(),
): boolean {
  const expMs = parseJwtExpiryMs(token);
  if (expMs === null) return false;
  return expMs - nowMs <= skewMs;
}

export function createSingleFlightRefresh(refreshFn: () => Promise<string>): () => Promise<string> {
  let activePromise: Promise<string> | null = null;

  return () => {
    if (!activePromise) {
      activePromise = refreshFn().finally(() => {
        activePromise = null;
      });
    }
    return activePromise;
  };
}
