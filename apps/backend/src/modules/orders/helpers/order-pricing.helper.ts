import { Prisma } from '../../../generated/prisma';
import { PrismaTx, ValidationException } from '../../../common';
import type { PairConstraintMeta } from './order-validation.helper';

export interface CachedOrderBookSnapshot {
  bids?: Array<[string, string] | [string, string, string]>;
  asks?: Array<[string, string] | [string, string, string]>;
}

export interface SizingPairMeta extends PairConstraintMeta {
  id: string;
  symbol: string;
  quoteAssetId: string;
}

/** Floors a positive decimal value down to the nearest multiple of `step`. */
export function floorToStep(
  val: Prisma.Decimal,
  step: Prisma.Decimal,
): Prisma.Decimal {
  if (step.lte(0)) return val;
  return val.div(step).floor().mul(step);
}

/** Reads the most recent settled trade price for a pair as a fallback reference price. */
export async function findLatestTradePrice(
  tx: PrismaTx,
  tradingPairId: string,
): Promise<Prisma.Decimal | null> {
  const lastTrade = await tx.trade?.findFirst?.({
    where: { tradingPairId, settledAt: { not: null } },
    orderBy: { matchedAt: 'desc' },
    select: { executionPrice: true },
  });
  return lastTrade?.executionPrice ?? null;
}

/**
 * Computes conservative upper-bound base quantity and exact quote lock for
 * quote-budget MARKET BUY and TRAILING_STOP BUY orders.
 */
export async function computeQuoteBudgetOrderSizing(
  tx: PrismaTx,
  pair: Omit<SizingPairMeta, 'quoteAssetId'>,
  rawQuoteAmount: Prisma.Decimal,
  asks: Array<[string, string] | [string, string, string]>,
  overrideRefPrice?: Prisma.Decimal | null,
): Promise<{
  quantity: Prisma.Decimal;
  quoteBudget: Prisma.Decimal;
  lockedAmount: Prisma.Decimal;
}> {
  if (rawQuoteAmount.lte(0)) {
    throw new ValidationException('Quote amount must be greater than zero');
  }
  if (rawQuoteAmount.lt(pair.minNotional)) {
    throw new ValidationException(
      `Order notional must be at least min notional (${pair.minNotional.toString()})`,
    );
  }

  let refPrice: Prisma.Decimal | null =
    overrideRefPrice ??
    (asks.length > 0 ? new Prisma.Decimal(asks[0][0]) : null);
  if (!refPrice) {
    refPrice = await findLatestTradePrice(tx, pair.id);
  }
  if (!refPrice || refPrice.lte(0)) {
    throw new ValidationException(
      `No reference market price available for ${pair.symbol}`,
    );
  }

  // Đặt giới hạn base qty đủ lớn (floor price = 50% giá tham chiếu) để Go Engine khớp hết budget
  const floorPrice = Prisma.Decimal.max(refPrice.mul('0.5'), pair.tickSize);
  const upperQty = floorToStep(rawQuoteAmount.div(floorPrice), pair.stepSize);
  if (upperQty.lt(pair.minQuantity)) {
    throw new ValidationException(
      `Budget too small for min quantity (${pair.minQuantity.toString()})`,
    );
  }

  const quoteBudget = rawQuoteAmount.toDecimalPlaces(
    18,
    Prisma.Decimal.ROUND_DOWN,
  );
  return {
    quantity: upperQty,
    quoteBudget,
    lockedAmount: quoteBudget,
  };
}

/**
 * Estimates required quote collateral (with 5% slippage buffer capped at available balance)
 * when placing a MARKET BUY order specified by base quantity.
 */
export async function estimateMarketBuyQuoteBudget(
  tx: PrismaTx,
  pair: SizingPairMeta,
  userId: string,
  quantity: Prisma.Decimal,
  cachedBook: CachedOrderBookSnapshot | null,
): Promise<Prisma.Decimal> {
  const asks = cachedBook?.asks ?? [];
  if (cachedBook && asks.length === 0) {
    throw new ValidationException(
      `No sell liquidity available in ${pair.symbol} orderbook`,
    );
  }

  let remainingToPrice = quantity;
  let estimatedCost = new Prisma.Decimal(0);
  let worstSeenAsk: Prisma.Decimal | null = null;

  for (const lvl of asks) {
    const lvlPrice = new Prisma.Decimal(lvl[0]);
    const lvlQty = new Prisma.Decimal(lvl[1]);
    worstSeenAsk = lvlPrice;
    const take = Prisma.Decimal.min(remainingToPrice, lvlQty);
    estimatedCost = estimatedCost.plus(take.mul(lvlPrice));
    remainingToPrice = remainingToPrice.minus(take);
    if (remainingToPrice.lte(0)) break;
  }

  if (!worstSeenAsk) {
    worstSeenAsk = await findLatestTradePrice(tx, pair.id);
  }
  if (!worstSeenAsk || worstSeenAsk.lte(0)) {
    throw new ValidationException(
      `No reference market price available for ${pair.symbol}`,
    );
  }

  if (remainingToPrice.gt(0)) {
    estimatedCost = estimatedCost.plus(remainingToPrice.mul(worstSeenAsk));
  }

  if (estimatedCost.lt(pair.minNotional)) {
    throw new ValidationException(
      `Estimated order notional must be at least min notional (${pair.minNotional.toString()})`,
    );
  }

  const bufferedCost = estimatedCost
    .mul('1.05')
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_UP);

  const quoteWallet = await tx.wallet.findUnique({
    where: {
      userId_assetId: { userId, assetId: pair.quoteAssetId },
    },
    select: { availableBalance: true },
  });
  if (
    quoteWallet &&
    quoteWallet.availableBalance.gte(estimatedCost) &&
    quoteWallet.availableBalance.lt(bufferedCost)
  ) {
    return quoteWallet.availableBalance;
  }
  return bufferedCost;
}

/** Validates MARKET SELL liquidity presence and estimated minimum notional against best bid or last trade. */
export async function validateMarketSellLiquidityAndNotional(
  tx: PrismaTx,
  pair: Pick<SizingPairMeta, 'id' | 'symbol' | 'minNotional'>,
  quantity: Prisma.Decimal,
  cachedBook: CachedOrderBookSnapshot | null,
): Promise<void> {
  const bids = cachedBook?.bids ?? [];
  if (cachedBook && bids.length === 0) {
    throw new ValidationException(
      `No buy liquidity available in ${pair.symbol} orderbook`,
    );
  }
  const refBidPrice =
    bids.length > 0
      ? new Prisma.Decimal(bids[0][0])
      : await findLatestTradePrice(tx, pair.id);
  if (refBidPrice && quantity.mul(refBidPrice).lt(pair.minNotional)) {
    throw new ValidationException(
      `Estimated notional must be at least min notional (${pair.minNotional.toString()})`,
    );
  }
}
