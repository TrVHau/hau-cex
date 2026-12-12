import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  RateLimit,
  type AuthenticatedUser,
} from '../../../common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CreateWithdrawalDto } from '../dto/create-withdrawal.dto';
import { WalletWithdrawalsService } from '../services/wallet-withdrawals.service';

@ApiTags('Withdrawals')
@ApiBearerAuth('bearer')
@Controller('wallets/withdrawals')
@UseGuards(JwtAuthGuard)
export class WalletWithdrawalsController {
  constructor(private readonly withdrawalsService: WalletWithdrawalsService) {}

  @Get()
  @ApiOperation({ summary: 'List user withdrawal requests' })
  getWithdrawals(@CurrentUser() user: AuthenticatedUser) {
    return this.withdrawalsService.getWithdrawals(user.userId);
  }

  @Post()
  @RateLimit({ limit: 10, windowSeconds: 60, keyBy: 'user' })
  @ApiOperation({ summary: 'Submit on-chain withdrawal request' })
  requestWithdrawal(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWithdrawalDto,
  ) {
    return this.withdrawalsService.requestWithdrawal(user.userId, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel pending withdrawal request' })
  cancelWithdrawal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.withdrawalsService.cancelWithdrawal(user.userId, id);
  }
}
