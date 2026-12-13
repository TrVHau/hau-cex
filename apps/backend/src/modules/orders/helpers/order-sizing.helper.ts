import { OrderType, Prisma } from '../../../generated/prisma';
import {
  type CachedOrderBook,
  findLatestTradePrice,
  PrismaTx,
  quantize18,
  ValidationException,
} from '../../../common';
import {
  type PairConstraintMeta,
  validateLimitConstraints,
  validateQuantityConstraints,
} from './order-validation.helper';

export interface SizingPairMeta extends PairConstraintMeta {
  id: string;
  symbol: string;
  quoteAssetId: string;
}

export interface ResolvedOrderSizing {
  quantity: Prisma.Decimal;
  lockedAmount: Prisma.Decimal;
  quoteBudget: Prisma.Decimal | null;
  quoteBudgetMode: boolean;
}

function assertBookLiquidity(
  cachedBook: CachedOrderBook | null,
  levels: unknown[],
  symbol: string,
  direction: 'sell' | 'buy',
): void {
  if (cachedBook && levels.length === 0) {
    throw new ValidationException(
      `No ${direction} liquidity available in ${symbol} orderbook`,
    );
  }
}

function assertMinEstimatedNotional(
  quantity: Prisma.Decimal,
  refPrice: Prisma.Decimal | null,
  pair: Pick<SizingPairMeta, 'minNotional'>,
): void {
  if (refPrice && quantity.mul(refPrice).lt(pair.minNotional)) {
    throw new ValidationException(
      `Estimated order notional must be at least min notional (${pair.minNotional.toString()})`,
    );
  }
}

async function computeQuoteBudgetOrderSizing(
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
  const rawUpper = rawQuoteAmount.div(floorPrice);
  const upperQty = pair.stepSize.lte(0)
    ? rawUpper
    : rawUpper.div(pair.stepSize).floor().mul(pair.stepSize);

  if (upperQty.lt(pair.minQuantity)) {
    throw new ValidationException(
      `Budget too small for min quantity (${pair.minQuantity.toString()})`,
    );
  }

  const quoteBudget = quantize18(rawQuoteAmount);
  return {
    quantity: upperQty,
    quoteBudget,
    lockedAmount: quoteBudget,
  };
}

async function estimateMarketBuyQuoteBudget(
  tx: PrismaTx,
  pair: SizingPairMeta,
  userId: string,
  quantity: Prisma.Decimal,
  cachedBook: CachedOrderBook | null,
): Promise<Prisma.Decimal> {
  const asks = cachedBook?.asks ?? [];
  assertBookLiquidity(cachedBook, asks, pair.symbol, 'sell');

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

  const bufferedCost = quantize18(
    estimatedCost.mul('1.05'),
    Prisma.Decimal.ROUND_UP,
  );
  const quoteWallet = await tx.wallet.findUnique({
    where: { userId_assetId: { userId, assetId: pair.quoteAssetId } },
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

/** Resolves order quantity, locked collateral, and optional quote budget for all PlaceOrder types. */
export async function resolveOrderSizing(
  tx: PrismaTx,
  params: {
    userId: string;
    pair: SizingPairMeta;
    type: OrderType;
    isBuy: boolean;
    limitPrice: Prisma.Decimal | null;
    stopPrice: Prisma.Decimal | null;
    callbackRate: Prisma.Decimal | null;
    activationPrice: Prisma.Decimal | null;
    rawQty: Prisma.Decimal | null;
    rawQuoteAmount: Prisma.Decimal | null;
    cachedBook: CachedOrderBook | null;
  },
): Promise<ResolvedOrderSizing> {
  const {
    userId,
    pair,
    type,
    isBuy,
    limitPrice,
    stopPrice,
    callbackRate,
    activationPrice,
    rawQty,
    rawQuoteAmount,
    cachedBook,
  } = params;

  if (type === OrderType.TRAILING_STOP) {
    if (!callbackRate || callbackRate.lte(0) || callbackRate.gt(20)) {
      throw new ValidationException(
        'Callback rate must be > 0 and <= 20 (%) for TRAILING_STOP orders',
      );
    }
    if (activationPrice) {
      if (activationPrice.lte(0)) {
        throw new ValidationException(
          'Activation price must be greater than zero',
        );
      }
      if (!activationPrice.mod(pair.tickSize).isZero()) {
        throw new ValidationException(
          `Activation price must be a multiple of tick size (${pair.tickSize.toString()})`,
        );
      }
    }

    if (!isBuy) {
      const validQty = validateQuantityConstraints(rawQty, pair);
      if (limitPrice) {
        validateLimitConstraints(limitPrice, validQty, pair);
      } else {
        const refSellPrice =
          activationPrice ??
          (cachedBook?.bids?.length
            ? new Prisma.Decimal(cachedBook.bids[0][0])
            : await findLatestTradePrice(tx, pair.id));
        assertMinEstimatedNotional(validQty, refSellPrice, pair);
      }
      return {
        quantity: validQty,
        lockedAmount: validQty,
        quoteBudget: null,
        quoteBudgetMode: false,
      };
    }

    if (limitPrice) {
      const validated = validateLimitConstraints(limitPrice, rawQty, pair);
      return {
        quantity: validated.qty,
        lockedAmount: validated.price.mul(validated.qty),
        quoteBudget: null,
        quoteBudgetMode: false,
      };
    }
    if (rawQuoteAmount) {
      const sized = await computeQuoteBudgetOrderSizing(
        tx,
        pair,
        rawQuoteAmount,
        cachedBook?.asks ?? [],
        activationPrice,
      );
      return { ...sized, quoteBudgetMode: true };
    }
    throw new ValidationException(
      'BUY TRAILING_STOP requires either quoteAmount or limit price + quantity',
    );
  }

  if (type !== OrderType.MARKET) {
    if (type === OrderType.STOP_LIMIT && !stopPrice) {
      throw new ValidationException(
        'Stop price is required for STOP_LIMIT orders',
      );
    }
    const validated = validateLimitConstraints(
      limitPrice,
      rawQty,
      pair,
      type === OrderType.STOP_LIMIT ? stopPrice : undefined,
    );
    return {
      quantity: validated.qty,
      lockedAmount: isBuy ? validated.price.mul(validated.qty) : validated.qty,
      quoteBudget: null,
      quoteBudgetMode: false,
    };
  }

  if (isBuy && rawQuoteAmount) {
    const asks = cachedBook?.asks ?? [];
    assertBookLiquidity(cachedBook, asks, pair.symbol, 'sell');
    const sized = await computeQuoteBudgetOrderSizing(
      tx,
      pair,
      rawQuoteAmount,
      asks,
    );
    return { ...sized, quoteBudgetMode: true };
  }

  const quantity = validateQuantityConstraints(rawQty, pair);
  if (isBuy) {
    const quoteBudget = await estimateMarketBuyQuoteBudget(
      tx,
      pair,
      userId,
      quantity,
      cachedBook,
    );
    return {
      quantity,
      lockedAmount: quoteBudget,
      quoteBudget,
      quoteBudgetMode: false,
    };
  }

  const bids = cachedBook?.bids ?? [];
  assertBookLiquidity(cachedBook, bids, pair.symbol, 'buy');
  const refBidPrice =
    bids.length > 0
      ? new Prisma.Decimal(bids[0][0])
      : await findLatestTradePrice(tx, pair.id);
  assertMinEstimatedNotional(quantity, refBidPrice, pair);
  return {
    quantity,
    lockedAmount: quantity,
    quoteBudget: null,
    quoteBudgetMode: false,
  };
}
