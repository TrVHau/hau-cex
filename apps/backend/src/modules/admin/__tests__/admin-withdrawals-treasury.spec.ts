jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

import { LedgerEntryType, Prisma } from '../../../generated/prisma';
import { ReferenceType } from '../../../common';
import type { PrismaService } from '../../../core/prisma/prisma.service';
import type { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { AdminAuditService } from '../services/admin-audit.service';
import { AdminTreasuryService } from '../services/admin-treasury.service';
import { AdminWithdrawalsService } from '../services/admin-withdrawals.service';

describe('AdminWithdrawalsService & AdminTreasuryService (P3-4)', () => {
  it('manual completeWithdrawal credits withdrawal fee to Treasury and AdminTreasuryService includes WITHDRAWAL_FEE', async () => {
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
