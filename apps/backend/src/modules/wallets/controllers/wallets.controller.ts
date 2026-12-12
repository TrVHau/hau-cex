import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ApiKeyPermission } from '../../../generated/prisma';
import {
  CurrentUser,
  RequireApiPermission,
  type AuthenticatedUser,
} from '../../../common';
import { JwtOrApiKeyGuard } from '../../auth/guards/jwt-or-api-key.guard';
import { WalletResponseDto } from '../dto/wallet-response.dto';
import { WalletsService } from '../services/wallets.service';

@ApiTags('Wallets')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@Controller('wallets')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Get()
  @ApiOperation({ summary: 'List authenticated user wallet balances' })
  getWallets(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WalletResponseDto[]> {
    return this.walletsService.getMyWallets(user.userId);
  }
}
