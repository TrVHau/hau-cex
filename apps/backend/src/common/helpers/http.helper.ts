import type { Redis } from 'ioredis';
import type { Prisma, TradingPair, Wallet } from '../../generated/prisma';
import { ORDERBOOK_CACHE_PREFIX } from '../constants';
import { WalletNotFoundException } from '../exceptions';
import type { PrismaTx } from '../types';
import { formatDecimal } from './decimal.helper';

export type PairWithAssetSymbols = TradingPair & {
  baseAsset: { symbol: string };
  quoteAsset: { symbol: string };
};

export function formatTradingPairBase(p: PairWithAssetSymbols) {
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
  };
}

export function extractBearerToken(
  headerValue: unknown,
  fallbackToken?: unknown,
): string | null {
  if (typeof fallbackToken === 'string' && fallbackToken.trim()) {
    return fallbackToken.replace(/^Bearer\s+/i, '').trim();
  }
  if (typeof headerValue === 'string') {
    const match = /^bearer\s+(.+)$/i.exec(headerValue.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return null;
}

export async function findWalletByAssetIdOrThrow(
  tx: Pick<PrismaTx, 'wallet'>,
  userId: string,
  assetId: string,
  assetLabel?: string,
): Promise<Wallet> {
  const wallet = await tx.wallet.findUnique({
    where: { userId_assetId: { userId, assetId } },
  });
  if (!wallet) {
    throw new WalletNotFoundException(
      `user ${userId} and asset ${assetLabel ?? assetId}`,
    );
  }
  return wallet;
}

export interface CachedOrderBook {
  symbol?: string;
  tradingPairId?: string;
  bookSequence?: string;
  bids?: [string, string, string][];
  asks?: [string, string, string][];
  changedAt?: string;
}

export async function findLatestTradePrice(
  tx: Pick<PrismaTx, 'trade'>,
  tradingPairId: string,
): Promise<Prisma.Decimal | null> {
  const lastTrade = await tx.trade?.findFirst?.({
    where: { tradingPairId, settledAt: { not: null } },
    orderBy: { matchedAt: 'desc' },
    select: { executionPrice: true },
  });
  return lastTrade?.executionPrice ?? null;
}

export async function readCachedOrderBook<T = CachedOrderBook>(
  redis: Redis | undefined,
  symbol: string,
  pairId?: string,
): Promise<T | null> {
  if (!redis) return null;
  try {
    const raw =
      (pairId ? await redis.get(`${ORDERBOOK_CACHE_PREFIX}${pairId}`) : null) ??
      (await redis.get(`${ORDERBOOK_CACHE_PREFIX}${symbol.toUpperCase()}`));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
