import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  authApi,
  type ChangePasswordRequest,
  type LoginRequest,
  type RegisterRequest,
  type UpdateProfileRequest,
} from '../api/auth';
import { authStore, useIsLoggedIn } from '../store/authStore';
import type { ApiKeyPermission, StoredUser, UserPreferences, UserRole } from '../types';
import { invalidateQueryKeys, useInvalidatingMutation } from './useApi';
import { resetSocketConnection, syncSocketAuth } from './useWebSocket';

function toStoredUser(rawUser: unknown): StoredUser {
  const u = rawUser as { id?: string; userId?: string; email: string; role: UserRole; fullName?: string | null; twoFactorEnabled?: boolean };
  return { userId: u.userId || u.id || '', id: u.id, email: u.email, role: u.role, fullName: u.fullName, twoFactorEnabled: u.twoFactorEnabled };
}

function useAuthSessionMutation<TReq>(fn: (data: TReq) => Promise<{ accessToken: string; refreshToken: string; user: unknown }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      authStore.setTokens(result.accessToken, result.refreshToken);
      authStore.setUser(toStoredUser(result.user));
      syncSocketAuth(result.accessToken);
      invalidateQueryKeys(qc, ['me'], ['wallets'], ['orders'], ['notifications'], ['preferences']);
    },
  });
}

export const useLogin = () => useAuthSessionMutation((data: LoginRequest) => authApi.login(data));
export const useRegister = () => useAuthSessionMutation((data: RegisterRequest) => authApi.register(data));

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSettled: () => {
      authStore.clear();
      resetSocketConnection();
      qc.clear();
      window.location.href = '/login';
    },
  });
}

export function useCurrentUser() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['me'],
    enabled: isLoggedIn,
    staleTime: 30_000,
    queryFn: async () => {
      if (!authStore.isLoggedIn()) return null;
      try {
        const profile = await authApi.getMe();
        authStore.setUser(profile);
        return profile;
      } catch {
        return authStore.getUser();
      }
    },
  });
}

export const useChangePassword = () =>
  useMutation({ mutationFn: (data: ChangePasswordRequest) => authApi.changePassword(data) });

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateProfileRequest) => authApi.updateProfile(data),
    onSuccess: (updated) => {
      authStore.setUser(updated);
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

export function useSessions() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['sessions'], queryFn: () => authApi.getSessions(), enabled: isLoggedIn, refetchInterval: 15_000 });
}

export const useRevokeSession = () =>
  useInvalidatingMutation((sessionId: string) => authApi.revokeSession(sessionId), ['sessions']);

export const useRevokeAllOtherSessions = () =>
  useInvalidatingMutation(() => authApi.revokeAllOtherSessions(), ['sessions']);

// ─── 2FA ───────────────────────────────────────────────────────────────────
export const useSetup2fa = () => useMutation({ mutationFn: () => authApi.setup2fa() });

export const useVerify2fa = () =>
  useInvalidatingMutation((code: string) => authApi.verify2fa(code), ['me'], ['notifications']);

export const useDisable2fa = () =>
  useInvalidatingMutation(
    (payload: { password: string; code: string }) => authApi.disable2fa(payload),
    ['me'],
    ['notifications'],
    ['sessions'],
  );

// ─── Preferences, Notifications & API Keys ─────────────────────────────────
export function usePreferences() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['preferences'], queryFn: () => authApi.getPreferences(), enabled: isLoggedIn });
}

export function useUpdatePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<UserPreferences>) => authApi.updatePreferences(data),
    onSuccess: (updated) => qc.setQueryData(['preferences'], updated),
  });
}

export function useNotifications() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['notifications'], queryFn: () => authApi.getNotifications(), enabled: isLoggedIn, refetchInterval: 15_000 });
}

export const useMarkNotificationRead = () =>
  useInvalidatingMutation((id: string) => authApi.markNotificationRead(id), ['notifications']);

export const useMarkAllNotificationsRead = () =>
  useInvalidatingMutation(() => authApi.markAllNotificationsRead(), ['notifications']);

export function useApiKeys() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['api-keys'], queryFn: () => authApi.getApiKeys(), enabled: isLoggedIn });
}

export const useCreateApiKey = () =>
  useInvalidatingMutation(
    (data: { label: string; permissions?: ApiKeyPermission }) => authApi.createApiKey(data),
    ['api-keys'],
    ['notifications'],
  );

export const useRevokeApiKey = () =>
  useInvalidatingMutation((id: string) => authApi.revokeApiKey(id), ['api-keys'], ['notifications']);
