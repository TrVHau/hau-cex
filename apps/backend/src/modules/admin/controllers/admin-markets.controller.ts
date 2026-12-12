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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../../common';
import { UserRole } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AdminMarketsService } from '../services/admin-markets.service';
import { CreateMarketDto, UpdateMarketDto } from '../dto/admin-market.dto';
import { SuspendMarketDto } from '../dto/suspend-market.dto';

@ApiTags('Admin Markets')
@ApiBearerAuth('bearer')
@Controller('admin/markets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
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
    @Body() dto?: SuspendMarketDto,
  ) {
    return this.adminMarketsService.suspendMarket(
      marketId,
      dto?.reason,
      user.userId,
    );
  }
}
