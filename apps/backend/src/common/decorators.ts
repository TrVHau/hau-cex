import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { ApiKeyPermission, UserRole } from '../generated/prisma';
import { ROLES_KEY } from './constants';
import { AuthenticatedUser } from './types';

export const API_PERMISSION_KEY = 'api_permission';
export const RATE_LIMIT_KEY = 'rate_limit_options';
export const SKIP_RATE_LIMIT_KEY = 'skip_rate_limit';

export interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
  keyBy?: 'ip' | 'user';
}

export const RequireApiPermission = (permission: ApiKeyPermission) =>
  SetMetadata(API_PERMISSION_KEY, permission);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx
      .switchToHttp()
      .getRequest<{ user: AuthenticatedUser }>();
    return request.user;
  },
);

export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_KEY, options);

export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
