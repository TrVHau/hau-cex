import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../../common';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminMarketsService } from '../services/admin-markets.service';
import { CreateMarketDto, UpdateMarketDto } from '../dto/admin-market.dto';
import { OptionalReasonDto } from '../dto/process-withdrawal.dto';

@ApiTags('Admin Markets')
@AdminAuth()
@Controller('admin/markets')
export class AdminMarketsController {
  constructor(private readonly adminMarketsService: AdminMarketsService) {}

  @Get()
  listMarkets() {
    return this.adminMarketsService.listMarkets();
  }

  @Post()
  createMarket(
    @Body() dto: CreateMarketDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminMarketsService.createMarket(dto, user.userId);
  }

  @Patch(':marketId')
  updateMarket(
    @Param('marketId', ParseUUIDPipe) marketId: string,
    @Body() dto: UpdateMarketDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminMarketsService.updateMarket(marketId, dto, user.userId);
  }

  @Post(':marketId/open')
  @HttpCode(HttpStatus.OK)
  openMarket(
    @Param('marketId', ParseUUIDPipe) marketId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminMarketsService.openMarket(marketId, user.userId);
  }

  @Post(':marketId/suspend')
  @HttpCode(HttpStatus.OK)
  suspendMarket(
    @Param('marketId', ParseUUIDPipe) marketId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: OptionalReasonDto,
  ) {
    return this.adminMarketsService.suspendMarket(
      marketId,
      dto?.reason,
      user.userId,
    );
  }
}
