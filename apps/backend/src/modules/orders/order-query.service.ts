// đọc và phân trang
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OrderStatus, Prisma } from '../../generated/prisma';
import {
  buildCursorWhere,
  buildPaginatedResult,
  decodeCursor,
  encodeCursor,
  formatDecimal,
  OrderNotFoundException,
  OrderType,
  PaginatedResponseDto,
} from '../../common';
import {
  OrderListResponseDto,
  OrderResponseDto,
} from './dto/order-response.dto';
import { OrderListQueryDto } from './dto/order-list-query.dto';
import { UserTradesQueryDto } from './dto/user-trades-query.dto';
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

    return trades.map((t) => {
      const isBuyer = t.buyOrderId === orderId;
      const isTaker =
        (isBuyer && t.takerSide === 'BUY') ||
        (!isBuyer && t.takerSide === 'SELL');
      return {
        id: t.id,
        orderId,
        side: isBuyer ? 'BUY' : 'SELL',
        price: formatDecimal(t.executionPrice),
        quantity: formatDecimal(t.executedQuantity),
        quoteAmount: formatDecimal(t.quoteAmount),
        fee: formatDecimal(isBuyer ? t.buyerFeeAmount : t.sellerFeeAmount),
        role: isTaker ? 'TAKER' : 'MAKER',
        takerSide: t.takerSide,
        matchedAt: t.matchedAt.toISOString(),
      };
    });
  }

  // lấy danh sách lịch sử khớp lệnh của user hiện tại (phân trang cursor theo matchedAt)
  async getUserTrades(
    userId: string,
    query: UserTradesQueryDto,
  ): Promise<PaginatedResponseDto<OrderTradeItem>> {
    const { symbol, limit = 20, cursor } = query;
    const normalizedSymbol = symbol?.trim().toUpperCase();
    const decodedCursor = cursor ? decodeCursor(cursor) : null;
    const cursorDate = decodedCursor ? new Date(decodedCursor.createdAt) : null;

    const rows = await this.prisma.trade.findMany({
      where: {
        settledAt: { not: null },
        AND: [
          { OR: [{ buyerUserId: userId }, { sellerUserId: userId }] },
          ...(decodedCursor && cursorDate
            ? [
                {
                  OR: [
                    { matchedAt: { lt: cursorDate } },
                    { matchedAt: cursorDate, id: { lt: decodedCursor.id } },
                  ],
                },
              ]
            : []),
        ],
        ...(normalizedSymbol && { tradingPair: { symbol: normalizedSymbol } }),
      },
      include: {
        tradingPair: { select: { symbol: true } },
      },
      orderBy: [{ matchedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced.length > 0 ? sliced[sliced.length - 1] : null;

    return {
      items: sliced.map((t) => {
        const isBuyer =
          t.buyerUserId === userId &&
          (t.sellerUserId !== userId || t.takerSide === 'BUY');
        const isTaker =
          (isBuyer && t.takerSide === 'BUY') ||
          (!isBuyer && t.takerSide === 'SELL');

        return {
          id: t.id,
          orderId: isBuyer ? t.buyOrderId : t.sellOrderId,
          symbol: t.tradingPair.symbol,
          side: isBuyer ? 'BUY' : 'SELL',
          price: formatDecimal(t.executionPrice),
          quantity: formatDecimal(t.executedQuantity),
          quoteAmount: formatDecimal(t.quoteAmount),
          fee: formatDecimal(isBuyer ? t.buyerFeeAmount : t.sellerFeeAmount),
          role: isTaker ? 'TAKER' : 'MAKER',
          takerSide: t.takerSide,
          matchedAt: t.matchedAt.toISOString(),
        };
      }),
      nextCursor:
        hasMore && last
          ? encodeCursor({ id: last.id, createdAt: last.matchedAt })
          : null,
      hasMore,
    };
  }

  // ─── Mapper ───────────────────────────────────────────────────────────────
  private toResponseDto(order: OrderWithPair): OrderResponseDto {
    return {
      orderId: order.id,
      symbol: order.tradingPair.symbol,
      side: order.side,
      type: order.type as unknown as OrderType,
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
