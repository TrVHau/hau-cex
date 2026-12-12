import { Inject, Injectable, Optional } from '@nestjs/common';
import { Redis } from 'ioredis';
import { formatDecimal, ORDERBOOK_CACHE_PREFIX } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { toMarketDetailResult } from '../helpers/market-mapper.helper';
import { findPairBySymbolOrThrow } from '../market.constants';
import {
  KlineItem,
  MarketDetailResult,
  MarketTickerResult,
  OrderBookResult,
  RecentTradeItem,
} from '../types';
import { MarketKlinesService } from './market-klines.service';
import { MarketOrderbookService } from './market-orderbook.service';
import { MarketStatsService } from './market-stats.service';

@Injectable()
export class MarketService {
  private readonly statsService: MarketStatsService;

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly orderbookService: MarketOrderbookService,
    private readonly klinesService: MarketKlinesService,
    @Optional() marketStatsService?: MarketStatsService,
  ) {
    this.statsService = marketStatsService ?? new MarketStatsService(prisma);
  }

  async listMarkets(): Promise<MarketDetailResult[]> {
    const pairs = await this.prisma.tradingPair.findMany({
      include: {
        baseAsset: {
          select: { id: true, symbol: true, name: true, decimals: true },
        },
        quoteAsset: {
          select: { id: true, symbol: true, name: true, decimals: true },
        },
      },
      orderBy: { symbol: 'asc' },
    });

    if (pairs.length === 0) {
      return [];
    }

    const pairIds = pairs.map((p) => p.id);
    const [lastTradesMap, statsMap, cachedSnapshots] = await Promise.all([
      this.statsService.getLatestPricesMap(pairIds),
      this.statsService.getBatchStats24hMap(pairIds),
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
      const stat = statsMap.get(pair.id);
      const priceChange24h = this.statsService.computePriceChange24h(
        lastPrice,
        stat?.first_price ?? lastPrice,
      );

      return toMarketDetailResult(pair, lastPrice, bestBid, bestAsk, {
        volume24h: formatDecimal(stat?.base_vol ?? '0') || '0',
        quoteVolume24h: formatDecimal(stat?.quote_vol ?? '0') || '0',
        priceChange24h,
        high24h: formatDecimal(stat?.high_val ?? lastPrice ?? '0') || '0',
        low24h: formatDecimal(stat?.low_val ?? lastPrice ?? '0') || '0',
      });
    });
  }

  async getMarketDetail(symbol: string): Promise<MarketDetailResult> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      include: {
        baseAsset: {
          select: { id: true, symbol: true, name: true, decimals: true },
        },
        quoteAsset: {
          select: { id: true, symbol: true, name: true, decimals: true },
        },
      },
    });

    const [lastTrade, { bestBid, bestAsk }] = await Promise.all([
      this.prisma.trade.findFirst({
        where: { tradingPairId: pair.id, settledAt: { not: null } },
        orderBy: { matchedAt: 'desc' },
        select: { executionPrice: true, matchedAt: true },
      }),
      this.orderbookService.getBestBidAsk(pair.symbol),
    ]);

    return toMarketDetailResult(
      pair,
      formatDecimal(lastTrade?.executionPrice) ?? null,
      bestBid,
      bestAsk,
    );
  }

  async getMarketTicker(symbol: string): Promise<MarketTickerResult> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      select: { id: true, symbol: true },
    });

    const [lastTrade, { bestBid, bestAsk }] = await Promise.all([
      this.prisma.trade.findFirst({
        where: { tradingPairId: pair.id, settledAt: { not: null } },
        orderBy: { matchedAt: 'desc' },
        select: { executionPrice: true },
      }),
      this.orderbookService.getBestBidAsk(pair.symbol),
    ]);

    const lastPriceDec = lastTrade?.executionPrice ?? null;
    const stats = await this.statsService.getSinglePair24hTicker(
      pair.id,
      lastPriceDec,
    );

    return {
      symbol: pair.symbol,
      lastPrice: formatDecimal(lastTrade?.executionPrice),
      bestBid,
      bestAsk,
      ...stats,
    };
  }

  getOrderBook(symbol: string, depth = 50): Promise<OrderBookResult> {
    return this.orderbookService.getOrderBook(symbol, depth);
  }

  getKlines(
    symbol: string,
    interval = '15m',
    limit = 50,
  ): Promise<KlineItem[]> {
    return this.klinesService.getKlines(symbol, interval, limit);
  }

  async getRecentTrades(
    symbol: string,
    limit = 50,
  ): Promise<RecentTradeItem[]> {
    const pair = await findPairBySymbolOrThrow(this.prisma, symbol, {
      select: { id: true },
    });

    const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);

    const trades = await this.prisma.trade.findMany({
      where: {
        tradingPairId: pair.id,
        settledAt: { not: null },
      },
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
}
