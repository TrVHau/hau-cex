import type {
  ApiKeyPermission as SharedApiKeyPermission,
  UserRole,
  UserStatus,
} from '@hau-cex/shared-types';

export type { UserRole, UserStatus };

export interface UserProfile {
  id: string;
  userId: string;
  email: string;
  fullName?: string | null;
  role: UserRole;
  status: UserStatus;
  twoFactorEnabled?: boolean;
  createdAt: string;
  lastLoginAt?: string | null;
}

export type StoredUser = Omit<UserProfile, 'id' | 'status' | 'createdAt'> & {
  id?: string;
  userId: string;
  status?: UserStatus;
  createdAt?: string;
};

export interface UserSession {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface UserPreferences {
  notifLogin: boolean;
  notifOrders: boolean;
  notifSecurity: boolean;
  notifNewsletter: boolean;
  baseCurrency: 'USDT' | 'USD' | 'VND';
  language: 'en' | 'vi';
  confirmOrder: boolean;
  updatedAt?: string;
}

export type ApiKeyPermission = SharedApiKeyPermission;

export interface ApiKeyItem {
  id: string;
  label: string;
  keyPrefix: string;
  permissions: ApiKeyPermission;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeyItem {
  secretKey: string;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUrl: string;
}
