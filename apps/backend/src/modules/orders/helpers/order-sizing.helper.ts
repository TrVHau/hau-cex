import { OrderType, Prisma } from '../../../generated/prisma';
import { PrismaTx, ValidationException } from '../../../common';
import {
  CachedOrderBookSnapshot,
  computeQuoteBudgetOrderSizing,
  estimateMarketBuyQuoteBudget,
  findLatestTradePrice,
  SizingPairMeta,
  validateMarketSellLiquidityAndNotional,
} from './order-pricing.helper';
import {
  validateLimitConstraints,
  validateQuantityConstraints,
  validateTrailingStopParams,
} from './order-validation.helper';

export interface ResolvedOrderSizing {
  quantity: Prisma.Decimal;
  lockedAmount: Prisma.Decimal;
  quoteBudget: Prisma.Decimal | null;
  quoteBudgetMode: boolean;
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
    cachedBook: CachedOrderBookSnapshot | null;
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
    return resolveTrailingStopSizing(tx, {
      pair,
      isBuy,
      limitPrice,
      callbackRate,
      activationPrice,
      rawQty,
      rawQuoteAmount,
      cachedBook,
    });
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
    if (cachedBook && asks.length === 0) {
      throw new ValidationException(
        `No sell liquidity available in ${pair.symbol} orderbook`,
      );
    }
    const sized = await computeQuoteBudgetOrderSizing(
      tx,
      pair,
      rawQuoteAmount,
      asks,
    );
    return {
      quantity: sized.quantity,
      lockedAmount: sized.lockedAmount,
      quoteBudget: sized.quoteBudget,
      quoteBudgetMode: true,
    };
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

  await validateMarketSellLiquidityAndNotional(tx, pair, quantity, cachedBook);
  return {
    quantity,
    lockedAmount: quantity,
    quoteBudget: null,
    quoteBudgetMode: false,
  };
}

async function resolveTrailingStopSizing(
  tx: PrismaTx,
  params: {
    pair: SizingPairMeta;
    isBuy: boolean;
    limitPrice: Prisma.Decimal | null;
    callbackRate: Prisma.Decimal | null;
    activationPrice: Prisma.Decimal | null;
    rawQty: Prisma.Decimal | null;
    rawQuoteAmount: Prisma.Decimal | null;
    cachedBook: CachedOrderBookSnapshot | null;
  },
): Promise<ResolvedOrderSizing> {
  const {
    pair,
    isBuy,
    limitPrice,
    callbackRate,
    activationPrice,
    rawQty,
    rawQuoteAmount,
    cachedBook,
  } = params;

  validateTrailingStopParams(callbackRate, activationPrice, pair.tickSize);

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
      if (refSellPrice && validQty.mul(refSellPrice).lt(pair.minNotional)) {
        throw new ValidationException(
          `Estimated order notional must be at least min notional (${pair.minNotional.toString()})`,
        );
      }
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
    return {
      quantity: sized.quantity,
      lockedAmount: sized.lockedAmount,
      quoteBudget: sized.quoteBudget,
      quoteBudgetMode: true,
    };
  }

  throw new ValidationException(
    'BUY TRAILING_STOP requires either quoteAmount or limit price + quantity',
  );
}
