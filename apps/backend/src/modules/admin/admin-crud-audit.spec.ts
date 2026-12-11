jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

import { LedgerEntryType, Prisma } from '../../generated/prisma';
import { ReferenceType } from '../../common';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { WalletBalanceService } from '../wallets/wallet-balance.service';
import { AdminAuditService } from './admin-audit.service';
import { AdminAssetsService } from './admin-assets.service';
import { AdminMarketsService } from './admin-markets.service';
import { AdminTreasuryService } from './admin-treasury.service';
import { AdminWithdrawalsService } from './admin-withdrawals.service';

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

  it('AdminWithdrawalsService manual completeWithdrawal credits withdrawal fee to Treasury and AdminTreasuryService includes WITHDRAWAL_FEE', async () => {
    const origTreasury = process.env['TREASURY_USER_ID'];
    process.env['TREASURY_USER_ID'] = '00000000-0000-7000-8000-000000000099';

    try {
      const creditAvailable = jest.fn().mockResolvedValue({});
      const record = jest.fn().mockResolvedValue(undefined);
      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'wd-manual-1',
              userId: 'user-1',
              status: 'PENDING',
              contractAddress: null,
            },
          ])
          .mockResolvedValueOnce([{ nextval: 1n }]),
        withdrawal: {
          update: jest.fn().mockResolvedValue({
            id: 'wd-manual-1',
            userId: 'user-1',
            assetId: 'a-usdt',
            toAddress: '0xdest',
            amount: new Prisma.Decimal('100'),
            fee: new Prisma.Decimal('5'),
            status: 'COMPLETED',
            txHash: '0xmanualhash',
            failureReason: null,
            processedAt: new Date('2026-12-11T00:00:00.000Z'),
            createdAt: new Date('2026-12-11T00:00:00.000Z'),
            user: { email: 'user@example.com' },
            asset: { symbol: 'USDT', contractAddress: null },
          }),
        },
        wallet: {
          upsert: jest.fn().mockResolvedValue({ id: 'w-treasury-usdt' }),
        },
        notification: { create: jest.fn().mockResolvedValue({}) },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
      };

      const prisma = {
        $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
      } as unknown as PrismaService;

      const svc = new AdminWithdrawalsService(
        prisma,
        { creditAvailable } as unknown as WalletBalanceService,
        undefined,
        { record } as unknown as AdminAuditService,
      );

      const res = await svc.completeWithdrawal(
        'wd-manual-1',
        { txHash: '0xmanualhash' },
        'admin-1',
      );
      expect(res.status).toBe('COMPLETED');
      expect(creditAvailable).toHaveBeenCalledWith(tx, {
        walletId: 'w-treasury-usdt',
        amount: new Prisma.Decimal('5'),
        entryType: LedgerEntryType.WITHDRAWAL_FEE,
        referenceType: ReferenceType.WITHDRAWAL,
        referenceId: 'wd-manual-1',
        operationId: '01900000-0000-7000-8000-000000000001',
      });

      const groupBy = jest.fn().mockResolvedValue([
        {
          assetId: 'a-usdt',
          _sum: { amount: new Prisma.Decimal('15') },
          _count: { id: 2 },
        },
      ]);
      const treasuryPrisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: '00000000-0000-7000-8000-000000000099',
            email: 'treasury@haucex.com',
            fullName: 'System Treasury',
            role: 'SYSTEM',
          }),
        },
        asset: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'a-usdt',
              symbol: 'USDT',
              name: 'Tether USD',
              decimals: 6,
            },
          ]),
        },
        wallet: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'w-treasury-usdt',
              assetId: 'a-usdt',
              availableBalance: new Prisma.Decimal('15'),
              lockedBalance: new Prisma.Decimal('0'),
              updatedAt: new Date('2026-12-11T00:00:00.000Z'),
            },
          ]),
        },
        ledgerEntry: {
          groupBy,
          findFirst: jest.fn().mockResolvedValue({
            createdAt: new Date('2026-12-11T00:00:00.000Z'),
          }),
        },
      } as unknown as PrismaService;

      const treasurySvc = new AdminTreasuryService(treasuryPrisma);
      const overview = await treasurySvc.getTreasuryOverview();
      expect(groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: '00000000-0000-7000-8000-000000000099',
            entryType: {
              in: [LedgerEntryType.TRADING_FEE, LedgerEntryType.WITHDRAWAL_FEE],
            },
          },
        }),
      );
      expect(overview.totalFeeEntries).toBe(2);
      expect(overview.wallets[0]?.totalFeesCollected).toBe('15');
    } finally {
      process.env['TREASURY_USER_ID'] = origTreasury;
    }
  });
});
