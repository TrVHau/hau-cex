import type { Redis } from 'ioredis';
import type { Wallet } from '../../generated/prisma';
import { ORDERBOOK_CACHE_PREFIX } from '../constants';
import { WalletNotFoundException } from '../exceptions';
import type { PrismaTx } from '../types';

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

export async function readCachedOrderBook<T>(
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
