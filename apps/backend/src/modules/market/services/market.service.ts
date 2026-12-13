import { Inject, Injectable } from '@nestjs/common';
import type {
  MarketDetailDto,
  MarketTickerDto,
  RecentTradeDto,
} from '@hau-cex/shared-types';
import { Redis } from 'ioredis';
import { Prisma } from '../../../generated/prisma';
import {
  findLatestTradePrice,
  formatDecimal,
  formatTradingPairBase,
  ORDERBOOK_CACHE_PREFIX,
  toDecimal,
  type PairWithAssetSymbols,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { findPairBySymbolOrThrow } from '../market.constants';
import { MarketOrderbookService } from './market-orderbook.service';

interface BatchPairStats24h {
  trading_pair_id: string;
  base_vol: string;
  quote_vol: string;
  high_val: string | null;
  low_val: string | null;
  first_price: string | null;
}

const PAIR_ASSETS_INCLUDE = {
  baseAsset: { select: { id: true, symbol: true, name: true, decimals: true } },
  quoteAsset: {
    select: { id: true, symbol: true, name: true, decimals: true },
  },
} as const;

@Injectable()
export class MarketService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly orderbookService: MarketOrderbookService,
  ) {}

  async listMarkets(): Promise<MarketDetailDto[]> {
    const pairs = await this.prisma.tradingPair.findMany({
      include: PAIR_ASSETS_INCLUDE,
      orderBy: { symbol: 'asc' },
    });
    if (pairs.length === 0) return [];

    const pairIds = pairs.map((p) => p.id);
    const [lastTradesMap, statsMap, cachedSnapshots] = await Promise.all([
      this.getLatestPricesMap(pairIds),
      this.getBatchStats24hMap(pairIds),
      this.redis.mget(
        ...pairs.map(
          (p) => `${ORDERBOOK_CACHE_PREFIX}${p.symbol.toUpperCase()}`,
        ),
      ),
    ]);

    return pairs.map((pair, index) => {
      const { bestBid, bestAsk } = this.orderbookService.extractBestBidAsk(
        cachedSnapshots[index],
      );
      const lastPrice = lastTradesMap.get(pair.id) ?? null;
      return this.toMarketDetailDto(
        pair,
        lastPrice,
        bestBid,
        bestAsk,
        this.formatStats24h(lastPrice, statsMap.get(pair.id)),
      );
    });
  }

  async getMarketDetail(symbol: string): Promise<MarketDetailDto> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      include: PAIR_ASSETS_INCLUDE,
    });
    const [lastPriceDec, { bestBid, bestAsk }] = await Promise.all([
      findLatestTradePrice(this.prisma, pair.id),
      this.orderbookService.getBestBidAsk(pair.symbol),
    ]);

    return this.toMarketDetailDto(
      pair,
      formatDecimal(lastPriceDec),
      bestBid,
      bestAsk,
    );
  }

  async getMarketTicker(symbol: string): Promise<MarketTickerDto> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      select: { id: true, symbol: true },
    });
    const [lastPriceDec, { bestBid, bestAsk }, statsMap] = await Promise.all([
      findLatestTradePrice(this.prisma, pair.id),
      this.orderbookService.getBestBidAsk(pair.symbol),
      this.getBatchStats24hMap([pair.id]),
    ]);
    const lastPrice = formatDecimal(lastPriceDec);
    const stats = this.formatStats24h(lastPrice, statsMap.get(pair.id));

    return {
      symbol: pair.symbol,
      lastPrice,
      bestBid,
      bestAsk,
      baseVolume24h: stats.volume24h,
      ...stats,
    };
  }

  async getRecentTrades(symbol: string, limit = 50): Promise<RecentTradeDto[]> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      select: { id: true },
    });
    const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
    const trades = await this.prisma.trade.findMany({
      where: { tradingPairId: pair.id, settledAt: { not: null } },
      orderBy: { matchedAt: 'desc' },
      take: safeLimit,
      select: {
        id: true,
        executionPrice: true,
        executedQuantity: true,
        quoteAmount: true,
        takerSide: true,
        matchedAt: true,
      },
    });

    return trades.map((t) => ({
      id: t.id,
      price: formatDecimal(t.executionPrice),
      quantity: formatDecimal(t.executedQuantity),
      quoteAmount: formatDecimal(t.quoteAmount),
      takerSide: t.takerSide,
      matchedAt: t.matchedAt.toISOString(),
    }));
  }

  private toMarketDetailDto(
    pair: PairWithAssetSymbols,
    lastPrice: string | null,
    bestBid: string | null,
    bestAsk: string | null,
    ticker?: MarketDetailDto['ticker'],
  ): MarketDetailDto {
    return {
      ...formatTradingPairBase(pair),
      lastPrice,
      bestBid,
      bestAsk,
      ...(ticker ? { ticker } : {}),
    };
  }

  private formatStats24h(lastPrice: string | null, stat?: BatchPairStats24h) {
    const firstPrice = stat?.first_price ?? lastPrice;
    let priceChange24h = '0.00';
    if (lastPrice !== null && firstPrice !== null) {
      const firstDec = toDecimal(firstPrice);
      if (firstDec.gt(0)) {
        priceChange24h = toDecimal(lastPrice)
          .minus(firstDec)
          .div(firstDec)
          .mul(100)
          .toFixed(2);
      }
    }
    return {
      volume24h: formatDecimal(stat?.base_vol ?? '0') || '0',
      quoteVolume24h: formatDecimal(stat?.quote_vol ?? '0') || '0',
      priceChange24h,
      high24h: formatDecimal(stat?.high_val ?? lastPrice ?? '0') || '0',
      low24h: formatDecimal(stat?.low_val ?? lastPrice ?? '0') || '0',
    };
  }

  private async getLatestPricesMap(
    pairIds: string[],
  ): Promise<Map<string, string>> {
    const latestTrades = await this.prisma.trade.findMany({
      where: { tradingPairId: { in: pairIds }, settledAt: { not: null } },
      distinct: ['tradingPairId'],
      orderBy: [{ tradingPairId: 'asc' }, { matchedAt: 'desc' }],
      select: { tradingPairId: true, executionPrice: true },
    });
    return new Map(
      latestTrades.map((t) => [
        t.tradingPairId,
        formatDecimal(t.executionPrice),
      ]),
    );
  }

  private async getBatchStats24hMap(
    pairIds: string[],
  ): Promise<Map<string, BatchPairStats24h>> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const stats24h = await this.prisma.$queryRaw<BatchPairStats24h[]>`
      SELECT
        trading_pair_id::text,
        COALESCE(SUM(executed_quantity), 0)::text AS base_vol,
        COALESCE(SUM(quote_amount), 0)::text AS quote_vol,
        MAX(execution_price)::text AS high_val,
        MIN(execution_price)::text AS low_val,
        (array_agg(execution_price ORDER BY matched_at ASC, sequence ASC))[1]::text AS first_price
      FROM trades
      WHERE trading_pair_id IN (${Prisma.join(pairIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND settled_at IS NOT NULL
        AND matched_at >= ${since}
      GROUP BY trading_pair_id
    `;
    return new Map(stats24h.map((s) => [s.trading_pair_id, s]));
  }
}
