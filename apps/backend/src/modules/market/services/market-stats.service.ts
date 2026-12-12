import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';

export interface BatchPairStats24h {
  trading_pair_id: string;
  base_vol: string;
  quote_vol: string;
  high_val: string | null;
  low_val: string | null;
  first_price: string | null;
}

@Injectable()
export class MarketStatsService {
  constructor(private readonly prisma: PrismaService) {}

  computePriceChange24h(
    lastPrice: Prisma.Decimal | string | null,
    firstPrice: Prisma.Decimal | string | null,
  ): string {
    if (lastPrice === null || firstPrice === null) return '0.00';
    const lastDec =
      lastPrice instanceof Prisma.Decimal
        ? lastPrice
        : new Prisma.Decimal(lastPrice);
    const firstDec =
      firstPrice instanceof Prisma.Decimal
        ? firstPrice
        : new Prisma.Decimal(firstPrice);
    return firstDec.gt(0)
      ? lastDec.minus(firstDec).div(firstDec).mul(100).toFixed(2)
      : '0.00';
  }

  /** Fetches the latest settled execution price per pair for market listing. */
  async getLatestPricesMap(pairIds: string[]): Promise<Map<string, string>> {
    const latestTrades = await this.prisma.trade.findMany({
      where: {
        tradingPairId: { in: pairIds },
        settledAt: { not: null },
      },
      distinct: ['tradingPairId'],
      orderBy: [{ tradingPairId: 'asc' }, { matchedAt: 'desc' }],
      select: {
        tradingPairId: true,
        executionPrice: true,
      },
    });

    const lastTradesMap = new Map<string, string>();
    for (const trade of latestTrades) {
      lastTradesMap.set(
        trade.tradingPairId,
        formatDecimal(trade.executionPrice),
      );
    }
    return lastTradesMap;
  }

  /** Computes 24h OHLCV stats across multiple trading pairs in one SQL aggregation. */
  async getBatchStats24hMap(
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

  /** Computes 24h ticker summary for a single trading pair. */
  async getSinglePair24hTicker(
    pairId: string,
    lastPriceDec: Prisma.Decimal | null,
  ) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [volume24h, firstTrade24h] = await Promise.all([
      this.prisma.trade.aggregate({
        where: {
          tradingPairId: pairId,
          settledAt: { not: null },
          matchedAt: { gte: since },
        },
        _sum: { executedQuantity: true, quoteAmount: true },
        _max: { executionPrice: true },
        _min: { executionPrice: true },
      }),
      this.prisma.trade.findFirst({
        where: {
          tradingPairId: pairId,
          settledAt: { not: null },
          matchedAt: { gte: since },
        },
        orderBy: { matchedAt: 'asc' },
        select: { executionPrice: true },
      }),
    ]);

    const priceChange24h = this.computePriceChange24h(
      lastPriceDec,
      firstTrade24h?.executionPrice ?? lastPriceDec,
    );
    const baseVol = formatDecimal(volume24h._sum.executedQuantity) || '0';
    const quoteVol = formatDecimal(volume24h._sum.quoteAmount) || '0';
    const highVal =
      formatDecimal(volume24h._max.executionPrice) ||
      formatDecimal(lastPriceDec) ||
      '0';
    const lowVal =
      formatDecimal(volume24h._min.executionPrice) ||
      formatDecimal(lastPriceDec) ||
      '0';

    return {
      baseVolume24h: baseVol,
      volume24h: baseVol,
      high24h: highVal,
      low24h: lowVal,
      priceChange24h,
      quoteVolume24h: quoteVol,
    };
  }
}
