import { UserRole } from '../../generated/prisma';

type BaseJwtPayload = {
  sub: string;
  email: string;
  role: UserRole;
  sessionId: string;
};

export type JwtAccessPayload = BaseJwtPayload & { type: 'access' };
export type JwtRefreshPayload = BaseJwtPayload & { type: 'refresh' };

export interface UserInfo {
  id: string;
  email: string;
  role: UserRole;
  fullName: string | null;
  twoFactorEnabled?: boolean;
}

export interface GeneratedTokens {
  accessToken: string;
  refreshToken: string;
  refreshTokenHash: string;
  sessionId: string;
  expiresAt: Date;
}

export interface TokensResponse {
  accessToken: string;
  refreshToken: string;
  user: UserInfo;
}
