const DEFAULT_API_ORIGIN = 'http://localhost:3000';

const rawApiUrl =
  (import.meta.env.VITE_API_URL as string | undefined)?.trim() || DEFAULT_API_ORIGIN;

const fallbackOrigin =
  typeof window !== 'undefined' ? window.location.origin : DEFAULT_API_ORIGIN;

const parsedApiUrl = new URL(rawApiUrl, fallbackOrigin);
const normalizedBasePath = parsedApiUrl.pathname
  .replace(/\/api\/v1\/?$/, '')
  .replace(/\/+$/, '');

export const API_ORIGIN = `${parsedApiUrl.origin}${normalizedBasePath}`;
export const API_BASE_URL = `${API_ORIGIN}/api/v1`;
export const API_DOCS_URL = `${API_ORIGIN}/api/docs`;
export const WS_URL = API_ORIGIN;
