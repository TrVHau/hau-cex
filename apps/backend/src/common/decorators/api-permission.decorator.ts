import { SetMetadata } from '@nestjs/common';
import { ApiKeyPermission } from '../../generated/prisma';

export const API_PERMISSION_KEY = 'api_permission';

export const RequireApiPermission = (permission: ApiKeyPermission) =>
  SetMetadata(API_PERMISSION_KEY, permission);
