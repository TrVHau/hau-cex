import axios, {
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { authStore } from '../store/authStore';
import { resetSocketConnection, syncSocketAuth } from '../hooks/useWebSocket';
import {
  createSingleFlightRefresh,
  isTokenExpiringSoon,
  shouldBypassProactiveRefresh,
} from '../lib/authToken';

const rawUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';
export const API_BASE_URL = rawUrl.endsWith('/api/v1') ? rawUrl : `${rawUrl}/api/v1`;

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const refreshAccessTokenSingleFlight = createSingleFlightRefresh(async () => {
  const refreshToken = authStore.getRefreshToken();
  if (!refreshToken) {
    throw new Error('NO_REFRESH_TOKEN');
  }
  const res = await axios.post<{ data: { accessToken: string; refreshToken: string } }>(
    `${API_BASE_URL}/auth/refresh`,
    { refreshToken },
  );
  const { accessToken, refreshToken: newRefreshToken } = res.data.data;
  authStore.setTokens(accessToken, newRefreshToken);
  syncSocketAuth(accessToken);
  return accessToken;
});

function clearSessionAndRedirectToLogin(): void {
  authStore.clear();
  resetSocketConnection();
  if (window.location.pathname !== '/login' && window.location.pathname !== '/register') {
    window.location.href = '/login';
  }
}

// ─── Request interceptor: proactively refresh expiring JWT & attach Bearer token ──
apiClient.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  let token = authStore.getAccessToken();
  const reqUrl = config.url ?? '';

  if (
    token &&
    config.headers &&
    !shouldBypassProactiveRefresh(reqUrl) &&
    isTokenExpiringSoon(token, 30_000) &&
    authStore.getRefreshToken()
  ) {
    try {
      token = await refreshAccessTokenSingleFlight();
    } catch (refreshError) {
      const status = axios.isAxiosError(refreshError) ? refreshError.response?.status : undefined;
      if (status === 401 || status === 403 || (refreshError as Error)?.message === 'NO_REFRESH_TOKEN') {
        clearSessionAndRedirectToLogin();
        return Promise.reject(refreshError);
      }
      token = authStore.getAccessToken();
    }
  }

  if (token && config.headers) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// ─── Response interceptor: unwrap { data, requestId } & handle fallback 401 ───
apiClient.interceptors.response.use(
  // Unwrap response wrapper { data, requestId } → trả về data trực tiếp
  (response: AxiosResponse) => {
    if (
      response.data &&
      typeof response.data === 'object' &&
      'data' in response.data &&
      'requestId' in response.data
    ) {
      response.data = response.data.data;
    }
    return response;
  },
  async (error: unknown) => {
    if (!axios.isAxiosError(error)) return Promise.reject(error);

    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    const reqUrl = originalRequest?.url ?? '';
    const responseErrorCode =
      (error.response?.data as { error?: { code?: string }; code?: string } | undefined)
        ?.error?.code ??
      (error.response?.data as { code?: string } | undefined)?.code;
    const is2faValidationError =
      responseErrorCode === 'INVALID_2FA_CODE' ||
      responseErrorCode === 'TWO_FACTOR_REQUIRED';
    const skipAutoRedirect =
      is2faValidationError ||
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/2fa/') ||
      reqUrl.includes('/auth/change-password');

    if (error.response?.status === 401 && !originalRequest._retry && !skipAutoRedirect) {
      if (!authStore.getRefreshToken()) {
        clearSessionAndRedirectToLogin();
        return Promise.reject(error);
      }

      originalRequest._retry = true;

      const sentAuth = originalRequest.headers?.['Authorization'];
      const sentToken =
        typeof sentAuth === 'string' && sentAuth.startsWith('Bearer ') ? sentAuth.slice(7) : null;
      const currentToken = authStore.getAccessToken();
      if (
        currentToken &&
        sentToken &&
        currentToken !== sentToken &&
        !isTokenExpiringSoon(currentToken, 5_000)
      ) {
        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${currentToken}`;
        }
        return apiClient(originalRequest);
      }

      try {
        const accessToken = await refreshAccessTokenSingleFlight();
        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${accessToken}`;
        }
        return apiClient(originalRequest);
      } catch (refreshError) {
        clearSessionAndRedirectToLogin();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;
