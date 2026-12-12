import type { ApiResponseDto } from '../../packages/shared-types/src/index.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function unwrapApiResponse<T>(body: ApiResponseDto<T> | T): T {
  if (body && typeof body === 'object' && 'data' in body && body.data !== undefined) {
    return body.data;
  }
  return body as T;
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    role: string;
  };
}

export async function loginAccount(
  baseUrl: string,
  email: string,
  password: string,
): Promise<LoginResult> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    throw new HttpError(
      res.status,
      `Login failed for ${email} (${res.status}): ${await res.text()}`,
    );
  }

  const json = (await res.json()) as ApiResponseDto<LoginResult> | LoginResult;
  const data = unwrapApiResponse(json);
  if (!data?.accessToken) {
    throw new HttpError(res.status, `Missing accessToken in login response for ${email}`);
  }
  return data;
}

export async function cancelAllOrdersForSymbol(
  baseUrl: string,
  token: string,
  symbol?: string,
): Promise<number> {
  const query = symbol ? `?symbol=${encodeURIComponent(symbol)}` : '';
  const res = await fetch(`${baseUrl}/orders${query}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 404) {
    return 0;
  }
  if (!res.ok) {
    throw new HttpError(
      res.status,
      `CancelAll failed (${res.status}): ${await res.text()}`,
    );
  }

  const json = (await res.json()) as
    | ApiResponseDto<{ cancelledCount?: number }>
    | { cancelledCount?: number };
  return unwrapApiResponse(json)?.cancelledCount ?? 0;
}
