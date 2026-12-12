import { Controller, Get, Query, UseGuards } from '@nestjs/common';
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
import { LedgerPageDto } from '../dto/ledger-page.dto';
import { LedgerQueryDto } from '../dto/ledger-query.dto';
import { WalletsService } from '../services/wallets.service';

@ApiTags('Ledger')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@Controller('ledger')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class LedgerController {
  constructor(private readonly walletsService: WalletsService) {}

  @Get()
  @ApiOperation({ summary: 'Paginated append-only balance ledger entries' })
  getMyLedger(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LedgerQueryDto,
  ): Promise<LedgerPageDto> {
    return this.walletsService.getMyLedger(user.userId, query);
  }
}
