import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiKeyPermission } from '../../generated/prisma';
import { WalletResponseDto } from './dto/wallet-response.dto';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import {
  CurrentUser,
  RequireApiPermission,
  type AuthenticatedUser,
} from '../../common';
import { WalletsService } from './wallets.service';

@Controller('wallets')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Get()
  getWallets(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WalletResponseDto[]> {
    return this.walletsService.getMyWallets(user.userId);
  }
}
