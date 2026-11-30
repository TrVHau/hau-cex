import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiKeyPermission } from '../../generated/prisma';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import { WalletsService } from './wallets.service';
import {
  CurrentUser,
  RequireApiPermission,
  type AuthenticatedUser,
} from '../../common';
import { LedgerPageDto } from './dto/ledger-page.dto';
import { LedgerQueryDto } from './dto/ledger-query.dto';

@Controller('ledger')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class LedgerController {
  constructor(private readonly walletsService: WalletsService) {}

  @Get()
  getMyLedger(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LedgerQueryDto,
  ): Promise<LedgerPageDto> {
    return this.walletsService.getMyLedger(user.userId, query);
  }
}
