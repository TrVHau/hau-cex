import { Prisma } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import { OrderResponseDto } from '../dto/order-response.dto';
import type { OrderTradeItem, OrderWithPair } from '../types';

/** Maps a settled Trade projection into a user-facing OrderTradeItem. */
export function toOrderTradeItem(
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
    fee: formatDecimal(isBuyer ? trade.buyerFeeAmount : trade.sellerFeeAmount),
    role: isTaker ? 'TAKER' : 'MAKER',
    takerSide: trade.takerSide,
    matchedAt: trade.matchedAt.toISOString(),
  };
}

/** Maps an Order entity (with pair symbol) into an OrderResponseDto. */
export function toOrderResponseDto(order: OrderWithPair): OrderResponseDto {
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
    callbackRate: order.callbackRate ? formatDecimal(order.callbackRate) : null,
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
