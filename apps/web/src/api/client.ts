import axios, {
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { authStore } from '../store/authStore';
import { syncSocketAuth } from '../hooks/useWebSocket';

const rawUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';
export const API_BASE_URL = rawUrl.endsWith('/api/v1') ? rawUrl : `${rawUrl}/api/v1`;

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// ─── Request interceptor: attach Bearer token ──────────────────────────────
apiClient.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = authStore.getAccessToken();
  if (token && config.headers) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// ─── Response interceptor: unwrap { data, requestId } ─────────────────────
let isRefreshing = false;
let pendingQueue: Array<{
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}> = [];

function flushQueue(error: unknown, token: string | null = null) {
  pendingQueue.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
    } else {
      resolve(token);
    }
  });
  pendingQueue = [];
}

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
      const refreshToken = authStore.getRefreshToken();
      if (!refreshToken) {
        authStore.clear();
        if (window.location.pathname !== '/login' && window.location.pathname !== '/register') {
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          pendingQueue.push({ resolve, reject });
        }).then((token) => {
          if (originalRequest.headers) {
            originalRequest.headers['Authorization'] = `Bearer ${token as string}`;
          }
          return apiClient(originalRequest);
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const res = await axios.post<{ data: { accessToken: string; refreshToken: string } }>(
          `${API_BASE_URL}/auth/refresh`,
          { refreshToken },
        );
        const { accessToken, refreshToken: newRefreshToken } = res.data.data;
        authStore.setTokens(accessToken, newRefreshToken);
        syncSocketAuth(accessToken);
        flushQueue(null, accessToken);

        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${accessToken}`;
        }
        return apiClient(originalRequest);
      } catch (refreshError) {
        flushQueue(refreshError);
        authStore.clear();
        window.location.href = '/login';
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;
