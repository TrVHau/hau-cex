import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx } from '../../../common';
import { TradeCreatedPayload } from '../types';

export interface ComputedTradeAccounting {
  executedQuantity: Prisma.Decimal;
  executionPrice: Prisma.Decimal;
  quoteAmount: Prisma.Decimal;
  makerFeeRate: Prisma.Decimal;
  takerFeeRate: Prisma.Decimal;
  buyerFeeAmount: Prisma.Decimal;
  sellerFeeAmount: Prisma.Decimal;
}

/** Computes quantized quote amount and per-side maker/taker fees for a settled trade. */
export function computeTradeAccounting(
  payload: TradeCreatedPayload,
  tradingPair: {
    makerFeeRate: Prisma.Decimal;
    takerFeeRate: Prisma.Decimal;
  },
): ComputedTradeAccounting {
  const executedQuantity = new Prisma.Decimal(payload.executedQuantity);
  const executionPrice = new Prisma.Decimal(payload.executionPrice);
  const quoteAmount = executedQuantity
    .mul(executionPrice)
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN);

  const isTakerBuy = payload.takerSide === 'BUY';
  const buyerFeeRate = isTakerBuy
    ? tradingPair.takerFeeRate
    : tradingPair.makerFeeRate;
  const sellerFeeRate = isTakerBuy
    ? tradingPair.makerFeeRate
    : tradingPair.takerFeeRate;

  // buyerFee is in BASE asset, sellerFee is in QUOTE asset (quantized to 18 decimals ROUND_DOWN)
  const buyerFeeAmount = executedQuantity
    .mul(buyerFeeRate)
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN);
  const sellerFeeAmount = quoteAmount
    .mul(sellerFeeRate)
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN);

  return {
    executedQuantity,
    executionPrice,
    quoteAmount,
    makerFeeRate: isTakerBuy
      ? tradingPair.makerFeeRate
      : tradingPair.takerFeeRate,
    takerFeeRate: isTakerBuy
      ? tradingPair.takerFeeRate
      : tradingPair.makerFeeRate,
    buyerFeeAmount,
    sellerFeeAmount,
  };
}

/** Computes price-improvement surplus released back to buyer when execution price is below limit price. */
export function computeBuyerPriceImprovementSurplus(
  buyOrder: {
    price: Prisma.Decimal | null;
    remainingLockedAmount: Prisma.Decimal;
  },
  executedQuantity: Prisma.Decimal,
  quoteAmount: Prisma.Decimal,
  buyNewRemaining: Prisma.Decimal,
): Prisma.Decimal {
  const reservedAtLimit = buyOrder.price
    ? buyOrder.price
        .mul(executedQuantity)
        .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN)
    : quoteAmount;
  // Release all remainingLockedAmount on final fill so no rounding dust stays locked
  const targetLockDecrease = buyNewRemaining.isZero()
    ? buyOrder.remainingLockedAmount
    : Prisma.Decimal.min(reservedAtLimit, buyOrder.remainingLockedAmount);
  const surplus = targetLockDecrease.minus(quoteAmount);
  return surplus.greaterThan(0) ? surplus : new Prisma.Decimal(0);
}

/** Keeps a paired OCO STOP_LIMIT leg's remainingQuantity synchronized after partial fill of the active leg. */
export async function syncLinkedOcoStopOrderRemaining(
  tx: PrismaTx,
  order: { ocoGroupId?: string | null; linkedOrderId?: string | null },
  newRemaining: Prisma.Decimal,
): Promise<void> {
  if (!order.ocoGroupId || !order.linkedOrderId || !newRemaining.gt(0)) {
    return;
  }
  await tx.order.updateMany({
    where: {
      id: order.linkedOrderId,
      status: {
        in: [OrderStatus.TRIGGER_PENDING, OrderStatus.CANCEL_PENDING],
      },
    },
    data: { remainingQuantity: newRemaining },
  });
}
