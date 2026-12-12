import { Injectable } from '@nestjs/common';
import { AmendOrderDto } from '../dto/amend-order.dto';
import { CreateOcoOrderDto } from '../dto/create-oco-order.dto';
import { CreateOrderDto } from '../dto/create-order.dto';
import type { CancelAllOrdersResult, PlaceOrderResult } from '../types';
import { OrderAmendService } from './order-amend.service';
import { OrderCancelService } from './order-cancel.service';
import { OrderOcoService } from './order-oco.service';
import { OrderPlacementService } from './order-placement.service';

@Injectable()
export class OrdersService {
  constructor(
    private readonly orderPlacementService: OrderPlacementService,
    private readonly orderOcoService: OrderOcoService,
    private readonly orderCancelService: OrderCancelService,
    private readonly orderAmendService: OrderAmendService,
  ) {}

  placeOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOrderDto,
  ): Promise<PlaceOrderResult> {
    return this.orderPlacementService.placeOrder(userId, idempotencyKey, dto);
  }

  placeOcoOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOcoOrderDto,
  ) {
    return this.orderOcoService.placeOcoOrder(userId, idempotencyKey, dto);
  }

  cancelOrder(userId: string, orderId: string) {
    return this.orderCancelService.cancelOrder(userId, orderId);
  }

  cancelAllOrders(
    userId: string,
    symbol?: string,
  ): Promise<CancelAllOrdersResult> {
    return this.orderCancelService.cancelAllOrders(userId, symbol);
  }

  amendOrder(userId: string, orderId: string, dto: AmendOrderDto) {
    return this.orderAmendService.amendOrder(userId, orderId, dto);
  }
}
