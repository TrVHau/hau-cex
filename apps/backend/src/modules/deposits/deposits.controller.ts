import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../../common';
import { DepositsService } from './deposits.service';
import { CreateDepositIntentDto } from './dto/create-deposit-intent.dto';

@ApiTags('Deposits')
@ApiBearerAuth('bearer')
@Controller('deposits')
@UseGuards(JwtAuthGuard)
export class DepositsController {
  constructor(private readonly depositsService: DepositsService) {}

  @Get('config')
  @ApiOperation({ summary: 'Get on-chain vault/faucet/token deposit config' })
  @ApiQuery({ name: 'asset', required: true, example: 'USDT' })
  getConfig(@Query('asset') asset?: string) {
    if (!asset?.trim()) {
      throw new BadRequestException('Query parameter "asset" is required');
    }
    return this.depositsService.getDepositConfig(asset);
  }

  @Post('intents')
  @ApiOperation({ summary: 'Create one-time on-chain deposit intent' })
  createIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDepositIntentDto,
  ) {
    return this.depositsService.createIntent(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List user on-chain deposits' })
  @ApiQuery({ name: 'asset', required: false, example: 'USDT' })
  getMyDeposits(
    @CurrentUser() user: AuthenticatedUser,
    @Query('asset') asset?: string,
  ) {
    return this.depositsService.getMyDeposits(user.userId, asset);
  }

  @Get(':depositId')
  getDeposit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('depositId', ParseUUIDPipe) depositId: string,
  ) {
    return this.depositsService.getDepositById(user.userId, depositId);
  }
}
