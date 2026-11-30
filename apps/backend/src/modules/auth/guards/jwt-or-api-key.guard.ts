import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { ApiKeyPermission } from '../../../generated/prisma';
import { API_PERMISSION_KEY, type AuthenticatedUser } from '../../../common';
import { AuthApiKeysService } from '../auth-api-keys.service';

@Injectable()
export class JwtOrApiKeyGuard extends AuthGuard('jwt-access') {
  constructor(
    private readonly reflector: Reflector,
    private readonly authApiKeysService: AuthApiKeysService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const authHeader = req.headers['authorization'];
    const apiKeyHeader = req.headers['x-api-key'];

    if (
      typeof authHeader === 'string' &&
      authHeader.toLowerCase().startsWith('bearer ')
    ) {
      return (await super.canActivate(context)) as boolean;
    }

    if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
      const auth =
        await this.authApiKeysService.authenticateRawKey(apiKeyHeader);
      if (!auth) {
        throw new UnauthorizedException('Invalid or revoked API key');
      }

      const requiredPermission =
        this.reflector.getAllAndOverride<ApiKeyPermission>(API_PERMISSION_KEY, [
          context.getHandler(),
          context.getClass(),
        ]) ?? ApiKeyPermission.READ;

      if (
        requiredPermission === ApiKeyPermission.TRADE &&
        auth.permissions !== ApiKeyPermission.TRADE
      ) {
        throw new ForbiddenException('API key does not have TRADE permission');
      }

      (req as Request & { user?: AuthenticatedUser }).user = auth.user;
      return true;
    }

    return (await super.canActivate(context)) as boolean;
  }
}
