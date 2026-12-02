// đọc và phân trang
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OrderStatus, Prisma } from '../../generated/prisma';
import {
  buildCursorWhere,
  buildPaginatedResult,
  formatDecimal,
  OrderNotFoundException,
  PaginatedResponseDto,
} from '../../common';
import {
  OrderListResponseDto,
  OrderResponseDto,
} from './dto/order-response.dto';
import { OrderListQueryDto } from './dto/order-list-query.dto';
import { OrderWithPair, OrderTradeItem } from './types';

@Injectable()
export class OrderQueryService {
  constructor(private readonly prisma: PrismaService) {}

  // lấy danh sách lệnh đang hoạt động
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

    return orders.map((order) => this.toResponseDto(order));
  }

  // lấy lịch sử lệnh, phân trang bằng cursor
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

    return buildPaginatedResult(rows, limit, (row) => this.toResponseDto(row));
  }

  // lấy chi tiết 1 lệnh bằng id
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

    return this.toResponseDto(order);
  }

  // lấy danh sách khớp lệnh (trades) của 1 lệnh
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
      this.toOrderTradeItem(t, t.buyOrderId === orderId, orderId),
    );
  }

  // lấy danh sách lịch sử khớp lệnh của user hiện tại (phân trang cursor theo matchedAt)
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
        return this.toOrderTradeItem(
          t,
          isBuyer,
          isBuyer ? t.buyOrderId : t.sellOrderId,
        );
      },
      (t) => t.matchedAt,
    );
  }

  // ─── Mappers ──────────────────────────────────────────────────────────────
  private toOrderTradeItem(
    trade: {
      id: string;
      executionPrice: Prisma.Decimal;
      executedQuantity: Prisma.Decimal;
      quoteAmount: Prisma.Decimal;
      buyerFeeAmount: Prisma.Decimal;
      sellerFeeAmount: Prisma.Decimal;
      takerSide: string;
      matchedAt: Date;
      tradingPair?: { symbol: string };
    },
    isBuyer: boolean,
    orderId: string,
  ): OrderTradeItem {
    const isTaker =
      (isBuyer && trade.takerSide === 'BUY') ||
      (!isBuyer && trade.takerSide === 'SELL');
    return {
      id: trade.id,
      orderId,
      ...(trade.tradingPair ? { symbol: trade.tradingPair.symbol } : {}),
      side: isBuyer ? 'BUY' : 'SELL',
      price: formatDecimal(trade.executionPrice),
      quantity: formatDecimal(trade.executedQuantity),
      quoteAmount: formatDecimal(trade.quoteAmount),
      fee: formatDecimal(
        isBuyer ? trade.buyerFeeAmount : trade.sellerFeeAmount,
      ),
      role: isTaker ? 'TAKER' : 'MAKER',
      takerSide: trade.takerSide,
      matchedAt: trade.matchedAt.toISOString(),
    };
  }

  private toResponseDto(order: OrderWithPair): OrderResponseDto {
    return {
      orderId: order.id,
      symbol: order.tradingPair.symbol,
      side: order.side,
      type: order.type,
      timeInForce: order.timeInForce,
      status: order.status,
      price: formatDecimal(order.price),
      stopPrice: formatDecimal(order.stopPrice),
      quoteBudget: formatDecimal(order.quoteBudget),
      ocoGroupId: order.ocoGroupId ?? null,
      linkedOrderId: order.linkedOrderId ?? null,
      callbackRate: order.callbackRate
        ? formatDecimal(order.callbackRate)
        : null,
      activationPrice: formatDecimal(order.activationPrice ?? null),
      trailingExtremePrice: formatDecimal(order.trailingExtremePrice ?? null),
      quantity: formatDecimal(order.quantity),
      filledQuantity: formatDecimal(order.filledQuantity),
      remainingQuantity: formatDecimal(order.remainingQuantity),
      lockedAmount: formatDecimal(order.lockedAmount),
      remainingLockedAmount: formatDecimal(order.remainingLockedAmount),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }
}
