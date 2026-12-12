import {
  AssetStatus,
  Prisma,
  TradingPairStatus,
} from '../../../generated/prisma';
import {
  MarketNotFoundException,
  MarketNotReadyException,
  MarketSuspendedException,
  ValidationException,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';

export interface PairConstraintMeta {
  tickSize: Prisma.Decimal;
  stepSize: Prisma.Decimal;
  minQuantity: Prisma.Decimal;
  minNotional: Prisma.Decimal;
}

/** Validates order quantity against positive bounds, pair step size, and minimum quantity. */
export function validateQuantityConstraints(
  qty: Prisma.Decimal | null,
  pair: Pick<PairConstraintMeta, 'stepSize' | 'minQuantity'>,
): Prisma.Decimal {
  if (!qty || qty.lte(0)) {
    throw new ValidationException('Quantity must be greater than zero');
  }
  if (!qty.mod(pair.stepSize).isZero()) {
    throw new ValidationException(
      `Quantity must be a multiple of step size (${pair.stepSize.toString()})`,
    );
  }
  if (qty.lt(pair.minQuantity)) {
    throw new ValidationException(
      `Quantity must be at least min quantity (${pair.minQuantity.toString()})`,
    );
  }
  return qty;
}

/** Validates limit price, optional stop price, quantity constraints, and minimum notional. */
export function validateLimitConstraints(
  price: Prisma.Decimal | null,
  qty: Prisma.Decimal | null,
  pair: PairConstraintMeta,
  stopPrice?: Prisma.Decimal | null,
): { price: Prisma.Decimal; qty: Prisma.Decimal } {
  if (!price || price.lte(0)) {
    throw new ValidationException('Price must be greater than zero');
  }
  if (!price.mod(pair.tickSize).isZero()) {
    throw new ValidationException(
      `Price must be a multiple of tick size (${pair.tickSize.toString()})`,
    );
  }
  if (stopPrice !== undefined && stopPrice !== null) {
    if (stopPrice.lte(0)) {
      throw new ValidationException('Stop price must be greater than zero');
    }
    if (!stopPrice.mod(pair.tickSize).isZero()) {
      throw new ValidationException(
        `Stop price must be a multiple of tick size (${pair.tickSize.toString()})`,
      );
    }
  }
  const validQty = validateQuantityConstraints(qty, pair);
  const quantizedNotional = validQty
    .mul(price)
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN);
  if (quantizedNotional.lte(0)) {
    throw new ValidationException('Order notional must exceed zero');
  }
  if (validQty.mul(price).lt(pair.minNotional)) {
    throw new ValidationException(
      `Order notional (price * quantity) must be at least min notional (${pair.minNotional.toString()})`,
    );
  }
  return { price, qty: validQty };
}

/** Validates callback percentage (0..20%) and optional tick-aligned activation price for TRAILING_STOP orders. */
export function validateTrailingStopParams(
  callbackRate: Prisma.Decimal | null,
  activationPrice: Prisma.Decimal | null,
  tickSize: Prisma.Decimal,
): void {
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
    if (!activationPrice.mod(tickSize).isZero()) {
      throw new ValidationException(
        `Activation price must be a multiple of tick size (${tickSize.toString()})`,
      );
    }
  }
}

/** Loads a trading pair and enforces READY status plus active/tradable base and quote assets. */
export async function validatePairReady(
  prisma: PrismaService,
  normalizedSymbol: string,
) {
  const pairMeta = await prisma.tradingPair.findUnique({
    where: { symbol: normalizedSymbol },
    include: {
      baseAsset: {
        select: {
          id: true,
          symbol: true,
          status: true,
          tradingEnabled: true,
        },
      },
      quoteAsset: {
        select: {
          id: true,
          symbol: true,
          status: true,
          tradingEnabled: true,
        },
      },
    },
  });
  if (!pairMeta) throw new MarketNotFoundException();
  if (pairMeta.status === TradingPairStatus.SUSPENDED)
    throw new MarketSuspendedException();
  if (pairMeta.status !== TradingPairStatus.READY)
    throw new MarketNotReadyException();

  if (
    pairMeta.baseAsset.status !== AssetStatus.ACTIVE ||
    !pairMeta.baseAsset.tradingEnabled ||
    pairMeta.quoteAsset.status !== AssetStatus.ACTIVE ||
    !pairMeta.quoteAsset.tradingEnabled
  ) {
    throw new ValidationException(
      `Trading is currently disabled for ${normalizedSymbol}`,
    );
  }

  return pairMeta;
}
