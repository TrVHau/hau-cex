import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma';
import { readCachedOrderBook } from '../../../common';
import { findPairBySymbolOrThrow } from '../market.constants';
import { BestBidAsk, CachedOrderBook, OrderBookResult } from '../types';

function emptyOrderBook(symbol: string): OrderBookResult {
  return {
    symbol,
    bookSequence: '0',
    bids: [],
    asks: [],
    updatedAt: null,
  };
}

function sortOrderBookLevels(
  levels: [string, string, string][] | undefined,
  descending: boolean,
  limit?: number,
): [string, string][] {
  if (!levels || levels.length === 0) return [];
  const sorted = [...levels].sort((a, b) =>
    descending
      ? new Prisma.Decimal(b[0]).comparedTo(new Prisma.Decimal(a[0]))
      : new Prisma.Decimal(a[0]).comparedTo(new Prisma.Decimal(b[0])),
  );
  const sliced = limit !== undefined ? sorted.slice(0, limit) : sorted;
  return sliced.map((item) => [item[0], item[1]]);
}

@Injectable()
export class MarketOrderbookService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  async getOrderBook(symbol: string, depth = 50): Promise<OrderBookResult> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      select: { id: true, symbol: true },
    });

    const safeDepth = Math.min(Math.max(1, Number(depth) || 50), 100);
    const cached = await readCachedOrderBook<CachedOrderBook>(
      this.redis,
      pair.symbol,
    );
    if (!cached) {
      return emptyOrderBook(pair.symbol);
    }

    return {
      symbol: pair.symbol,
      bookSequence: cached.bookSequence || '0',
      bids: sortOrderBookLevels(cached.bids, true, safeDepth),
      asks: sortOrderBookLevels(cached.asks, false, safeDepth),
      updatedAt: cached.changedAt || null,
    };
  }

  async getBestBidAsk(symbol: string): Promise<BestBidAsk> {
    const cached = await readCachedOrderBook<CachedOrderBook>(
      this.redis,
      symbol,
    );
    return this.extractBestBidAskFromSnapshot(cached);
  }

  extractBestBidAsk(cachedStr: string | null): BestBidAsk {
    if (!cachedStr) return { bestBid: null, bestAsk: null };
    try {
      const cached = JSON.parse(cachedStr) as unknown as CachedOrderBook;
      return this.extractBestBidAskFromSnapshot(cached);
    } catch {
      return { bestBid: null, bestAsk: null };
    }
  }

  private extractBestBidAskFromSnapshot(
    cached: CachedOrderBook | null,
  ): BestBidAsk {
    if (!cached) return { bestBid: null, bestAsk: null };
    const bids = sortOrderBookLevels(cached.bids, true, 1);
    const asks = sortOrderBookLevels(cached.asks, false, 1);
    return {
      bestBid: bids[0]?.[0] ?? null,
      bestAsk: asks[0]?.[0] ?? null,
    };
  }
}
