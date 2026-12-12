jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

import { Redis } from 'ioredis';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { MarketNotFoundException } from '../../../common';
import { MarketKlinesService } from '../services/market-klines.service';

describe('MarketKlinesService (P2-2 real OHLCV only)', () => {
  it('returns empty array when no settled trades exist (no synthetic random candles)', async () => {
    const prisma = {
      tradingPair: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'pair-1', symbol: 'BTC_USDT' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;

    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const service = new MarketKlinesService(prisma, redis);
    const candles = await service.getKlines('BTC_USDT', '15m', 50);

    expect(candles).toEqual([]);
  });

  it('throws MarketNotFoundException for unknown symbol', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;

    const service = new MarketKlinesService(prisma);
    await expect(service.getKlines('UNKNOWN_USDT')).rejects.toThrow(
      MarketNotFoundException,
    );
  });

  it('formats real aggregated DB rows and caches in Redis', async () => {
    const setMock = jest.fn().mockResolvedValue('OK');
    const prisma = {
      tradingPair: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'pair-1', symbol: 'BTC_USDT' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          bucket_ms: 1700000100000n,
          open: '60000.000000000000000000',
          high: '60500.000000000000000000',
          low: '59900.000000000000000000',
          close: '60250.500000000000000000',
          volume: '1.250000000000000000',
        },
      ]),
    } as unknown as PrismaService;

    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: setMock,
    } as unknown as Redis;

    const service = new MarketKlinesService(prisma, redis);
    const candles = await service.getKlines('BTC_USDT', '15m', 50);

    expect(candles).toEqual([
      {
        time: 1700000100000,
        open: '60000',
        high: '60500',
        low: '59900',
        close: '60250.5',
        volume: '1.25',
      },
    ]);
    expect(setMock).toHaveBeenCalledTimes(1);
  });
});
