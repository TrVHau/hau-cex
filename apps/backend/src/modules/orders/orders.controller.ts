import {
  Controller,
  Get,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Headers,
  Body,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ApiKeyPermission } from '../../generated/prisma';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import {
  CurrentUser,
  RateLimit,
  RequireApiPermission,
  ValidationException,
  type AuthenticatedUser,
} from '../../common';
import { ActiveOrderQueryDto } from './dto/active-order-query.dto';
import { OrderListQueryDto } from './dto/order-list-query.dto';
import { UserTradesQueryDto } from './dto/user-trades-query.dto';
import { OrderQueryService } from './order-query.service';
import { OrdersService } from './orders.service';
import { AmendOrderDto } from './dto/amend-order.dto';
import { CreateOcoOrderDto } from './dto/create-oco-order.dto';
import { CreateOrderDto } from './dto/create-order.dto';
@ApiTags('Orders')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@Controller('orders')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderQueryService: OrderQueryService,
  ) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique UUID/key preventing duplicate order placement',
  })
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  async placeOrder(
    @Headers('idempotency-key') key: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ) {
    if (!key?.trim()) {
      throw new ValidationException('Idempotency-Key header is required');
    }
    return this.ordersService.placeOrder(user.userId, key, dto);
  }

  @Post('oco')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique UUID/key preventing duplicate OCO order placement',
  })
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  async placeOcoOrder(
    @Headers('idempotency-key') key: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOcoOrderDto,
  ) {
    if (!key?.trim()) {
      throw new ValidationException('Idempotency-Key header is required');
    }
    return this.ordersService.placeOcoOrder(user.userId, key, dto);
  }

  @Get('active')
  getActiveOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ActiveOrderQueryDto,
  ) {
    return this.orderQueryService.getActiveOrders(user.userId, query.symbol);
  }

  @Get('trades/me')
  getUserTrades(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: UserTradesQueryDto,
  ) {
    return this.orderQueryService.getUserTrades(user.userId, query);
  }

  @Get()
  getOrderHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: OrderListQueryDto,
  ) {
    return this.orderQueryService.getOrderHistory(user.userId, query);
  }

  @Delete()
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 30, windowSeconds: 10, keyBy: 'user' })
  cancelAllOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ActiveOrderQueryDto,
  ) {
    return this.ordersService.cancelAllOrders(user.userId, query.symbol);
  }

  @Get(':orderId')
  getOrderById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.orderQueryService.getOrderById(user.userId, orderId);
  }

  @Get(':orderId/trades')
  getOrderTrades(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.orderQueryService.getOrderTrades(user.userId, orderId);
  }

  @Patch(':orderId')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  amendOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: AmendOrderDto,
  ) {
    return this.ordersService.amendOrder(user.userId, orderId, dto);
  }

  @Delete(':orderId')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  cancelOrderWithDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.cancelOrder(user.userId, orderId);
  }

  @Post(':orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  cancelOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.cancelOrder(user.userId, orderId);
  }
}
