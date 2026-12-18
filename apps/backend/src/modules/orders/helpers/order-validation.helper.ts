import {
  AssetStatus,
  type Order,
  Prisma,
  TradingPairStatus,
} from '../../../generated/prisma';
import {
  IdempotencyConflictException,
  MarketNotFoundException,
  MarketNotReadyException,
  MarketSuspendedException,
  type PrismaTx,
  quantize18,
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
  const notional = validQty.mul(price);
  if (quantize18(notional).lte(0)) {
    throw new ValidationException('Order notional must exceed zero');
  }
  if (notional.lt(pair.minNotional)) {
    throw new ValidationException(
      `Order notional (price * quantity) must be at least min notional (${pair.minNotional.toString()})`,
    );
  }
  return { price, qty: validQty };
}

/** Throws the matching domain error when a pair is SUSPENDED or not READY. */
export function assertPairStatusTradable(status: TradingPairStatus): void {
  if (status === TradingPairStatus.SUSPENDED) {
    throw new MarketSuspendedException();
  }
  if (status !== TradingPairStatus.READY) {
    throw new MarketNotReadyException();
  }
}

/** Checks idempotency key inside an order transaction; throws on payload mismatch. */
export async function checkOrderIdempotency(
  tx: PrismaTx,
  userId: string,
  idempotencyKey: string,
  payloadHash: string,
) {
  const existing = await tx.order.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });
  if (existing && existing.idempotencyPayloadHash !== payloadHash) {
    throw new IdempotencyConflictException();
  }
  return existing;
}

/** Handles concurrent Idempotency-Key P2002 races cleanly outside an aborted DB transaction. */
export async function runWithOrderIdempotencyFallback<T>(
  prisma: PrismaService,
  userId: string,
  idempotencyKey: string,
  payloadHash: string,
  fn: () => Promise<T>,
  mapExisting: (existing: Order) => T,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await checkOrderIdempotency(
        prisma,
        userId,
        idempotencyKey,
        payloadHash,
      );
      if (existing) {
        return mapExisting(existing);
      }
    }
    throw error;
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
        select: { id: true, symbol: true, status: true, tradingEnabled: true },
      },
      quoteAsset: {
        select: { id: true, symbol: true, status: true, tradingEnabled: true },
      },
    },
  });
  if (!pairMeta) throw new MarketNotFoundException();
  assertPairStatusTradable(pairMeta.status);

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
