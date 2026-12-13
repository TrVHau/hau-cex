import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ApiKeyPermission } from '../../../generated/prisma';
import {
  CurrentUser,
  RateLimit,
  RequireApiPermission,
  ValidationException,
  type AuthenticatedUser,
} from '../../../common';
import { JwtOrApiKeyGuard } from '../../auth/guards/jwt-or-api-key.guard';
import { ActiveOrderQueryDto, OrderListQueryDto } from '../dto/order-query.dto';
import { AmendOrderDto } from '../dto/amend-order.dto';
import { CreateOcoOrderDto } from '../dto/create-oco-order.dto';
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrderAmendService } from '../services/order-amend.service';
import { OrderCancelService } from '../services/order-cancel.service';
import { OrderOcoService } from '../services/order-oco.service';
import { OrderPlacementService } from '../services/order-placement.service';
import { OrderQueryService } from '../services/order-query.service';

function requireIdempotencyKey(key: string): string {
  if (!key?.trim()) {
    throw new ValidationException('Idempotency-Key header is required');
  }
  return key;
}

@ApiTags('Orders')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@Controller('orders')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class OrdersController {
  constructor(
    private readonly orderPlacementService: OrderPlacementService,
    private readonly orderOcoService: OrderOcoService,
    private readonly orderCancelService: OrderCancelService,
    private readonly orderAmendService: OrderAmendService,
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
    return this.orderPlacementService.placeOrder(
      user.userId,
      requireIdempotencyKey(key),
      dto,
    );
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
    return this.orderOcoService.placeOcoOrder(
      user.userId,
      requireIdempotencyKey(key),
      dto,
    );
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
    @Query() query: OrderListQueryDto,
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
    return this.orderCancelService.cancelAllOrders(user.userId, query.symbol);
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
    return this.orderAmendService.amendOrder(user.userId, orderId, dto);
  }

  @Delete(':orderId')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  cancelOrderWithDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.orderCancelService.cancelOrder(user.userId, orderId);
  }

  @Post(':orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @RateLimit({ limit: 120, windowSeconds: 10, keyBy: 'user' })
  cancelOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.orderCancelService.cancelOrder(user.userId, orderId);
  }
}
