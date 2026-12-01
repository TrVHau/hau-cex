jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

import { Prisma } from '../../generated/prisma';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { AdminAuditService } from './admin-audit.service';
import { AdminAssetsService } from './admin-assets.service';
import { AdminMarketsService } from './admin-markets.service';

describe('Admin CRUD & AuditLog (P3-4)', () => {
  it('AdminAssetsService createAsset & updateAsset emit ASSET_CREATED & ASSET_UPDATED audit logs', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const audit = { record } as unknown as AdminAuditService;

    const existingRow = {
      id: 'asset-1',
      symbol: 'SOL',
      name: 'Solana',
      decimals: 9,
      contractAddress: null,
      status: 'ACTIVE',
      depositEnabled: true,
      tradingEnabled: true,
      withdrawalEnabled: true,
      withdrawalFee: new Prisma.Decimal('0.01'),
      minWithdrawal: new Prisma.Decimal('0.1'),
      dailyWithdrawalLimit: new Prisma.Decimal('100'),
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const updatedRow = {
      ...existingRow,
      withdrawalFee: new Prisma.Decimal('0.02'),
    };

    const tx = {
      asset: {
        create: jest.fn().mockResolvedValue(existingRow),
        findUnique: jest.fn().mockResolvedValue(existingRow),
        update: jest.fn().mockResolvedValue(updatedRow),
      },
    };

    const prisma = {
      asset: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const svc = new AdminAssetsService(prisma, audit);
    const created = await svc.createAsset(
      { symbol: 'sol', name: 'Solana', decimals: 9, withdrawalFee: '0.01' },
      'admin-1',
    );
    expect(created.symbol).toBe('SOL');
    expect(record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        adminUserId: 'admin-1',
        action: 'ASSET_CREATED',
        targetType: 'ASSET',
        targetId: 'asset-1',
      }),
    );

    const updated = await svc.updateAsset(
      'asset-1',
      { withdrawalFee: '0.02' },
      'admin-1',
    );
    expect(updated.withdrawalFee).toBe('0.02');
    expect(record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        adminUserId: 'admin-1',
        action: 'ASSET_UPDATED',
        targetType: 'ASSET',
        targetId: 'asset-1',
      }),
    );
  });

  it('AdminMarketsService createMarket creates dynamic sequences, OpenMarket outbox & MARKET_CREATED audit log', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const audit = { record } as unknown as AdminAuditService;
    const executeRawUnsafe = jest.fn().mockResolvedValue(0);
    const outboxCreate = jest.fn().mockResolvedValue({});

    const pairRow = {
      id: '01900000-0000-7000-8000-000000000001',
      symbol: 'ETH_USDT',
      baseAssetId: 'a-eth',
      quoteAssetId: 'a-usdt',
      pricePrecision: 2,
      quantityPrecision: 4,
      tickSize: new Prisma.Decimal('0.01'),
      stepSize: new Prisma.Decimal('0.0001'),
      minQuantity: new Prisma.Decimal('0.001'),
      minNotional: new Prisma.Decimal('5'),
      makerFeeRate: new Prisma.Decimal('0.001'),
      takerFeeRate: new Prisma.Decimal('0.002'),
      status: 'RECOVERING',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      baseAsset: { symbol: 'ETH' },
      quoteAsset: { symbol: 'USDT' },
    };

    const tx = {
      asset: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 'a-eth', symbol: 'ETH' })
          .mockResolvedValueOnce({ id: 'a-usdt', symbol: 'USDT' }),
      },
      tradingPair: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(pairRow),
      },
      $executeRawUnsafe: executeRawUnsafe,
      $queryRaw: jest.fn().mockResolvedValue([{ nextval: 1n }]),
      orderSequence: { create: jest.fn().mockResolvedValue({}) },
      engineCommandSequence: { create: jest.fn().mockResolvedValue({}) },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const svc = new AdminMarketsService(prisma, audit);
    const created = await svc.createMarket(
      {
        baseAssetSymbol: 'ETH',
        quoteAssetSymbol: 'USDT',
        tickSize: '0.01',
        stepSize: '0.0001',
        minQuantity: '0.001',
        minNotional: '5',
      },
      'admin-1',
    );

    expect(created.symbol).toBe('ETH_USDT');
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('order_seq_01900000_0000_7000_8000_000000000001'),
    );
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('cmd_seq_01900000_0000_7000_8000_000000000001'),
    );
    expect(outboxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messageType: 'OpenMarket',
          partitionKey: '01900000-0000-7000-8000-000000000001',
        }) as unknown,
      }),
    );
    expect(record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        adminUserId: 'admin-1',
        action: 'MARKET_CREATED',
        targetType: 'TRADING_PAIR',
        targetId: '01900000-0000-7000-8000-000000000001',
      }),
    );
  });
});
