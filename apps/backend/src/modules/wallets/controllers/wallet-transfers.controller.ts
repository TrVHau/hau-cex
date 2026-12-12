import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { CreateTransferDto } from '../dto/create-transfer.dto';
import { WalletTransfersService } from '../services/wallet-transfers.service';

@ApiTags('Wallet Transfers')
@ApiBearerAuth('bearer')
@Controller('wallets/transfers')
@UseGuards(JwtAuthGuard)
export class WalletTransfersController {
  constructor(private readonly transfersService: WalletTransfersService) {}

  @Get()
  @ApiOperation({ summary: 'List user internal transfer history' })
  getTransfers(@CurrentUser() user: AuthenticatedUser) {
    return this.transfersService.getTransfers(user.userId);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @RateLimit({ limit: 10, windowSeconds: 60, keyBy: 'user' })
  @ApiOperation({
    summary: 'Transfer funds internally to another user by email',
  })
  transferInternal(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTransferDto,
  ) {
    return this.transfersService.transferInternal(user.userId, dto);
  }
}
