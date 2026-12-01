import { Inject, Injectable, Optional } from '@nestjs/common';
import { Redis } from 'ioredis';
import { PrismaService } from '../../core/prisma/prisma.service';
import { formatDecimal, MarketNotFoundException } from '../../common';
import { KlineItem } from './types';

const INTERVAL_SEC_MAP: Record<string, number> = {
  '1m': 60,
  '1M': 60,
  '5m': 5 * 60,
  '5M': 5 * 60,
  '15m': 15 * 60,
  '15M': 15 * 60,
  '1h': 60 * 60,
  '1H': 60 * 60,
  '4h': 4 * 60 * 60,
  '4H': 4 * 60 * 60,
  '1d': 24 * 60 * 60,
  '1D': 24 * 60 * 60,
  '1w': 7 * 24 * 60 * 60,
  '1W': 7 * 24 * 60 * 60,
};

const KLINES_CACHE_TTL_SEC = 5;

interface RawKlineRow {
  bucket_ms: bigint;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

@Injectable()
export class MarketKlinesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  async getKlines(
    symbol: string,
    interval = '15m',
    limit = 50,
  ): Promise<KlineItem[]> {
    const normalized = symbol.toUpperCase();
    const pair = await this.prisma.tradingPair.findUnique({
      where: { symbol: normalized },
      select: { id: true, symbol: true },
    });

    if (!pair) {
      throw new MarketNotFoundException();
    }

    const intervalSec = INTERVAL_SEC_MAP[interval] ?? 15 * 60;
    const intervalMs = intervalSec * 1000;
    const safeLimit = Math.min(Math.max(10, Number(limit) || 50), 200);

    const cacheKey = `cache:klines:${pair.id}:${intervalSec}:${safeLimit}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          return JSON.parse(cached) as KlineItem[];
        }
      } catch {
        // Fallback to DB when Redis cache read fails
      }
    }

    const currentBucketMs = Math.floor(Date.now() / intervalMs) * intervalMs;
    const since = new Date(currentBucketMs - safeLimit * intervalMs);

    const rows = await this.prisma.$queryRaw<RawKlineRow[]>`
      SELECT
        (FLOOR(EXTRACT(EPOCH FROM matched_at) / ${intervalSec})::bigint * ${intervalSec} * 1000)::bigint AS bucket_ms,
        (array_agg(execution_price ORDER BY matched_at ASC, sequence ASC))[1]::text AS open,
        MAX(execution_price)::text AS high,
        MIN(execution_price)::text AS low,
        (array_agg(execution_price ORDER BY matched_at DESC, sequence DESC))[1]::text AS close,
        SUM(executed_quantity)::text AS volume
      FROM trades
      WHERE trading_pair_id = ${pair.id}::uuid
        AND settled_at IS NOT NULL
        AND matched_at >= ${since}
      GROUP BY 1
      ORDER BY 1 ASC
      LIMIT ${safeLimit}
    `;

    const candles: KlineItem[] = rows.map((row) => ({
      time: Number(row.bucket_ms),
      open: formatDecimal(row.open),
      high: formatDecimal(row.high),
      low: formatDecimal(row.low),
      close: formatDecimal(row.close),
      volume: formatDecimal(row.volume),
    }));

    if (this.redis) {
      try {
        await this.redis.set(
          cacheKey,
          JSON.stringify(candles),
          'EX',
          KLINES_CACHE_TTL_SEC,
        );
      } catch {
        // Cache write errors must not break kline responses
      }
    }

    return candles;
  }
}
