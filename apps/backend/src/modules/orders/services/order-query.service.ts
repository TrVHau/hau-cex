import { Injectable } from '@nestjs/common';
import { OrderStatus, Prisma } from '../../../generated/prisma';
import {
  buildCursorWhere,
  buildPaginatedResult,
  OrderNotFoundException,
  PaginatedResponseDto,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { OrderListQueryDto } from '../dto/order-list-query.dto';
import {
  OrderListResponseDto,
  OrderResponseDto,
} from '../dto/order-response.dto';
import { toOrderResponseDto, toOrderTradeItem } from '../helpers';
import { OrderTradeItem } from '../types';

@Injectable()
export class OrderQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns currently active (open, pending, triggering, cancel-pending) orders for a user. */
  async getActiveOrders(
    userId: string,
    symbol?: string,
  ): Promise<OrderResponseDto[]> {
    const normalizedSymbol = symbol?.trim().toUpperCase();
    const orders = await this.prisma.order.findMany({
      where: {
        userId,
        status: {
          in: [
            OrderStatus.PENDING,
            OrderStatus.TRIGGER_PENDING,
            OrderStatus.OPEN,
            OrderStatus.PARTIALLY_FILLED,
            OrderStatus.CANCEL_PENDING,
          ],
        },
        ...(normalizedSymbol && { tradingPair: { symbol: normalizedSymbol } }),
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        tradingPair: { select: { symbol: true } },
      },
    });

    return orders.map((order) => toOrderResponseDto(order));
  }

  /** Returns cursor-paginated order history for a user. */
  async getOrderHistory(
    userId: string,
    query: OrderListQueryDto,
  ): Promise<OrderListResponseDto> {
    const { symbol, limit = 20, cursor } = query;
    const normalizedSymbol = symbol?.trim().toUpperCase();
    const cursorFilter = buildCursorWhere(cursor);

    const where: Prisma.OrderWhereInput = {
      userId,
      ...(normalizedSymbol && { tradingPair: { symbol: normalizedSymbol } }),
      ...(cursorFilter && { OR: cursorFilter.OR }),
    };

    const rows = await this.prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        tradingPair: { select: { symbol: true } },
      },
    });

    return buildPaginatedResult(rows, limit, (row) => toOrderResponseDto(row));
  }

  /** Returns details for a single user order by ID. */
  async getOrderById(
    userId: string,
    orderId: string,
  ): Promise<OrderResponseDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId, userId },
      include: {
        tradingPair: { select: { symbol: true } },
      },
    });

    if (!order) {
      throw new OrderNotFoundException();
    }

    return toOrderResponseDto(order);
  }

  /** Returns settled trade fills associated with a specific order. */
  async getOrderTrades(
    userId: string,
    orderId: string,
  ): Promise<OrderTradeItem[]> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId, userId },
      select: { id: true },
    });

    if (!order) {
      throw new OrderNotFoundException();
    }

    const trades = await this.prisma.trade.findMany({
      where: {
        OR: [{ buyOrderId: orderId }, { sellOrderId: orderId }],
        settledAt: { not: null },
      },
      orderBy: { matchedAt: 'desc' },
      select: {
        id: true,
        executionPrice: true,
        executedQuantity: true,
        quoteAmount: true,
        buyerFeeAmount: true,
        sellerFeeAmount: true,
        takerSide: true,
        matchedAt: true,
        buyOrderId: true,
        sellOrderId: true,
      },
    });

    return trades.map((t) =>
      toOrderTradeItem(t, t.buyOrderId === orderId, orderId),
    );
  }

  /** Returns cursor-paginated settled trades belonging to the authenticated user. */
  async getUserTrades(
    userId: string,
    query: OrderListQueryDto,
  ): Promise<PaginatedResponseDto<OrderTradeItem>> {
    const { symbol, limit = 20, cursor } = query;
    const normalizedSymbol = symbol?.trim().toUpperCase();
    const cursorFilter = buildCursorWhere(cursor, 'matchedAt');

    const rows = await this.prisma.trade.findMany({
      where: {
        settledAt: { not: null },
        AND: [
          { OR: [{ buyerUserId: userId }, { sellerUserId: userId }] },
          ...(cursorFilter ? [cursorFilter] : []),
        ],
        ...(normalizedSymbol && { tradingPair: { symbol: normalizedSymbol } }),
      },
      include: {
        tradingPair: { select: { symbol: true } },
      },
      orderBy: [{ matchedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildPaginatedResult(
      rows,
      limit,
      (t) => {
        const isBuyer =
          t.buyerUserId === userId &&
          (t.sellerUserId !== userId || t.takerSide === 'BUY');
        return toOrderTradeItem(
          t,
          isBuyer,
          isBuyer ? t.buyOrderId : t.sellOrderId,
        );
      },
      (t) => t.matchedAt,
    );
  }
}
