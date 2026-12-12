import { BadRequestException } from '@nestjs/common';
import { Prisma, TradingPair } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import { UpdateMarketDto } from '../dto/admin-market.dto';
import { AdminMarketItem } from '../types';

export type PairWithSymbols = TradingPair & {
  baseAsset: { symbol: string };
  quoteAsset: { symbol: string };
};

/** Maps a TradingPair with asset symbols into AdminMarketItem DTO. */
export function toAdminMarketItem(p: PairWithSymbols): AdminMarketItem {
  return {
    id: p.id,
    symbol: p.symbol,
    baseAsset: p.baseAsset.symbol,
    quoteAsset: p.quoteAsset.symbol,
    pricePrecision: p.pricePrecision,
    quantityPrecision: p.quantityPrecision,
    tickSize: formatDecimal(p.tickSize),
    stepSize: formatDecimal(p.stepSize),
    minQuantity: formatDecimal(p.minQuantity),
    minNotional: formatDecimal(p.minNotional),
    makerFeeRate: formatDecimal(p.makerFeeRate),
    takerFeeRate: formatDecimal(p.takerFeeRate),
    status: p.status,
    createdAt: p.createdAt.toISOString(),
  };
}

/** Validates non-negative notional floor and 0..10% maker/taker fee bounds. */
export function validateMarketFeeAndNotional(params: {
  minNotional: Prisma.Decimal;
  makerFeeRate: Prisma.Decimal;
  takerFeeRate: Prisma.Decimal;
}): void {
  const { minNotional, makerFeeRate, takerFeeRate } = params;
  if (minNotional.lt(0)) {
    throw new BadRequestException('minNotional must be non-negative');
  }
  if (
    makerFeeRate.lt(0) ||
    takerFeeRate.lt(0) ||
    makerFeeRate.gt('0.1') ||
    takerFeeRate.gt('0.1')
  ) {
    throw new BadRequestException('Fee rates must be between 0 and 10% (0.1)');
  }
}

/** Validates and builds Prisma update payload for modifying a trading pair. */
export function buildMarketUpdateData(
  existing: TradingPair,
  dto: UpdateMarketDto,
): Prisma.TradingPairUpdateInput {
  const data: Prisma.TradingPairUpdateInput = {};
  if (dto.pricePrecision !== undefined) {
    data.pricePrecision = dto.pricePrecision;
  }
  if (dto.quantityPrecision !== undefined) {
    data.quantityPrecision = dto.quantityPrecision;
  }
  if (dto.minQuantity !== undefined) {
    const minQ = new Prisma.Decimal(dto.minQuantity);
    if (minQ.lte(0)) {
      throw new BadRequestException('minQuantity must be greater than zero');
    }
    data.minQuantity = minQ;
  }

  const nextMinNotional =
    dto.minNotional !== undefined
      ? new Prisma.Decimal(dto.minNotional)
      : existing.minNotional;
  const nextMakerFee =
    dto.makerFeeRate !== undefined
      ? new Prisma.Decimal(dto.makerFeeRate)
      : existing.makerFeeRate;
  const nextTakerFee =
    dto.takerFeeRate !== undefined
      ? new Prisma.Decimal(dto.takerFeeRate)
      : existing.takerFeeRate;

  if (dto.minNotional !== undefined) data.minNotional = nextMinNotional;
  if (dto.makerFeeRate !== undefined) data.makerFeeRate = nextMakerFee;
  if (dto.takerFeeRate !== undefined) data.takerFeeRate = nextTakerFee;

  validateMarketFeeAndNotional({
    minNotional: nextMinNotional,
    makerFeeRate: nextMakerFee,
    takerFeeRate: nextTakerFee,
  });

  return data;
}
