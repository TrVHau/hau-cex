jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

import type { Redis } from 'ioredis';
import { LedgerEntryType, Prisma } from '../../generated/prisma';
import { type PrismaTx, ReferenceType } from '../../common';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { WalletBalanceService } from './wallet-balance.service';
import { completeWithdrawalTx } from './wallet-withdrawal.helper';
import { WithdrawalRelayerService } from './withdrawal-relayer.service';

describe('WithdrawalRelayerService (P3-3 Nonce Lock)', () => {
  it('serializes concurrent tasks per signer address using local mutex + Redis NX lock', async () => {
    let lockHolder: string | null = null;
    const timeline: string[] = [];

    const redis = {
      set: jest.fn((_key: string, token: string) => {
        if (lockHolder === null) {
          lockHolder = token;
          return Promise.resolve('OK');
        }
        return Promise.resolve(null);
      }),
      eval: jest.fn(
        (_lua: string, _numKeys: number, _k: string, token: string) => {
          if (lockHolder === token) {
            lockHolder = null;
            return Promise.resolve(1);
          }
          return Promise.resolve(0);
        },
      ),
    } as unknown as Redis;

    const relayer = new WithdrawalRelayerService(
      {} as PrismaService,
      {} as WalletBalanceService,
      redis,
    );

    const signerAddr = '0xRelayer0000000000000000000000000000000001';
    const runTask = (name: string, delayMs: number) =>
      relayer.withNonceLock(signerAddr, async () => {
        timeline.push(`${name}:start`);
        await new Promise((r) => setTimeout(r, delayMs));
        timeline.push(`${name}:end`);
        return name;
      });

    const results = await Promise.all([runTask('tx1', 25), runTask('tx2', 5)]);

    expect(results).toEqual(['tx1', 'tx2']);
    expect(timeline).toEqual(['tx1:start', 'tx1:end', 'tx2:start', 'tx2:end']);
    expect(lockHolder).toBeNull();
  });

  it('persists txHash and NEVER auto-refunds when tx.wait() fails post-broadcast', async () => {
    const origRpc = process.env['BLOCKCHAIN_RPC_URL'];
    const origVault = process.env['EXCHANGE_VAULT_ADDRESS'];
    const origKey = process.env['DEPLOYER_PRIVATE_KEY'];
    process.env['BLOCKCHAIN_RPC_URL'] = 'http://127.0.0.1:8545';
    process.env['EXCHANGE_VAULT_ADDRESS'] =
      '0x0000000000000000000000000000000000000002';
    process.env['DEPLOYER_PRIVATE_KEY'] =
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    try {
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const creditAvailable = jest.fn();
      const txMock = jest.fn();
      const prisma = {
        withdrawal: {
          findUnique: jest.fn().mockResolvedValue({
            id: '01900000-0000-7000-8000-0000000000aa',
            status: 'PROCESSING',
            txHash: null,
            amount: {
              minus: () => ({ lte: () => false, toFixed: () => '10' }),
            },
            fee: '1',
            toAddress: '0x0000000000000000000000000000000000000003',
            asset: {
              symbol: 'USDT',
              decimals: 6,
              contractAddress: '0x0000000000000000000000000000000000000004',
            },
          }),
          updateMany,
        },
        $transaction: txMock,
      } as unknown as PrismaService;

      const relayer = new WithdrawalRelayerService(prisma, {
        creditAvailable,
      } as unknown as WalletBalanceService);

      jest
        .spyOn(
          relayer as unknown as {
            createRelayerClient: () => unknown;
          },
          'createRelayerClient',
        )
        .mockReturnValue({
          provider: {
            getBalance: jest.fn().mockResolvedValue(10n ** 18n),
            destroy: jest.fn(),
          },
          signer: {
            address: '0x0000000000000000000000000000000000000001',
            getNonce: jest.fn().mockResolvedValue(1),
          },
          vault: {
            processedWithdrawals: jest.fn().mockResolvedValue(false),
            withdraw: jest.fn().mockResolvedValue({
              hash: '0xbroadcasted_tx_hash',
              wait: jest.fn().mockRejectedValue(new Error('RPC wait timeout')),
            }),
          },
        });

      await expect(
        relayer.executeOnChain('01900000-0000-7000-8000-0000000000aa'),
      ).rejects.toThrow('RPC wait timeout');

      expect(updateMany).toHaveBeenCalledWith({
        where: {
          id: '01900000-0000-7000-8000-0000000000aa',
          status: 'PROCESSING',
          txHash: null,
        },
        data: { txHash: '0xbroadcasted_tx_hash' },
      });
      expect(creditAvailable).not.toHaveBeenCalled();
      expect(txMock).not.toHaveBeenCalled();
    } finally {
      process.env['BLOCKCHAIN_RPC_URL'] = origRpc;
      process.env['EXCHANGE_VAULT_ADDRESS'] = origVault;
      process.env['DEPLOYER_PRIVATE_KEY'] = origKey;
    }
  });

  it('credits Treasury wallet with WITHDRAWAL_FEE when relayer completes withdrawal with fee > 0', async () => {
    const origRpc = process.env['BLOCKCHAIN_RPC_URL'];
    const origVault = process.env['EXCHANGE_VAULT_ADDRESS'];
    const origKey = process.env['DEPLOYER_PRIVATE_KEY'];
    const origTreasury = process.env['TREASURY_USER_ID'];
    process.env['BLOCKCHAIN_RPC_URL'] = 'http://127.0.0.1:8545';
    process.env['EXCHANGE_VAULT_ADDRESS'] =
      '0x0000000000000000000000000000000000000002';
    process.env['DEPLOYER_PRIVATE_KEY'] =
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env['TREASURY_USER_ID'] = '00000000-0000-7000-8000-000000000099';

    try {
      const creditAvailable = jest.fn().mockResolvedValue({});
      const walletUpsert = jest
        .fn()
        .mockResolvedValue({ id: 'w-treasury-usdt' });
      const withdrawalUpdate = jest.fn().mockResolvedValue({
        id: '01900000-0000-7000-8000-0000000000bb',
        userId: 'user-1',
        assetId: 'asset-usdt',
        toAddress: '0x0000000000000000000000000000000000000003',
        amount: new Prisma.Decimal('100'),
        fee: new Prisma.Decimal('5'),
        status: 'COMPLETED',
        txHash: '0xcompleted_tx_hash',
        failureReason: null,
        processedAt: new Date('2026-12-11T00:00:00.000Z'),
        createdAt: new Date('2026-12-11T00:00:00.000Z'),
        user: { email: 'u1@example.com' },
        asset: { symbol: 'USDT', contractAddress: '0x04' },
      });

      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: '01900000-0000-7000-8000-0000000000bb',
              userId: 'user-1',
              status: 'PROCESSING',
            },
          ])
          .mockResolvedValueOnce([{ nextval: 1n }]),
        withdrawal: { update: withdrawalUpdate },
        wallet: { upsert: walletUpsert },
        notification: { create: jest.fn().mockResolvedValue({}) },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
      };

      const prisma = {
        withdrawal: {
          findUnique: jest.fn().mockResolvedValue({
            id: '01900000-0000-7000-8000-0000000000bb',
            status: 'PROCESSING',
            txHash: null,
            amount: new Prisma.Decimal('100'),
            fee: new Prisma.Decimal('5'),
            toAddress: '0x0000000000000000000000000000000000000003',
            asset: {
              symbol: 'USDT',
              decimals: 6,
              contractAddress: '0x0000000000000000000000000000000000000004',
            },
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
      } as unknown as PrismaService;

      const relayer = new WithdrawalRelayerService(prisma, {
        creditAvailable,
      } as unknown as WalletBalanceService);

      const withdrawMock = jest.fn().mockResolvedValue({
        hash: '0xcompleted_tx_hash',
        wait: jest.fn().mockResolvedValue({
          status: 1,
          hash: '0xcompleted_tx_hash',
        }),
      });

      jest
        .spyOn(
          relayer as unknown as {
            createRelayerClient: () => unknown;
          },
          'createRelayerClient',
        )
        .mockReturnValue({
          provider: {
            getBalance: jest.fn().mockResolvedValue(10n ** 18n),
            destroy: jest.fn(),
          },
          signer: {
            address: '0x0000000000000000000000000000000000000001',
            getNonce: jest.fn().mockResolvedValue(1),
          },
          vault: {
            processedWithdrawals: jest.fn().mockResolvedValue(false),
            withdraw: withdrawMock,
          },
        });

      await expect(
        relayer.executeOnChain('01900000-0000-7000-8000-0000000000bb'),
      ).resolves.toBe('0xcompleted_tx_hash');

      // On-chain payout strictly uses netAmount = 100 - 5 = 95 USDT (95_000_000 base units)
      expect(withdrawMock).toHaveBeenCalledWith(
        '0x0000000000000000000000000000000000000004',
        '0x0000000000000000000000000000000000000003',
        95_000_000n,
        expect.any(String),
        { nonce: 1 },
      );

      // Retained fee = 5 USDT is credited to Treasury with WITHDRAWAL_FEE ledger entry
      expect(walletUpsert).toHaveBeenCalledWith({
        where: {
          userId_assetId: {
            userId: '00000000-0000-7000-8000-000000000099',
            assetId: 'asset-usdt',
          },
        },
        create: {
          userId: '00000000-0000-7000-8000-000000000099',
          assetId: 'asset-usdt',
        },
        update: {},
        select: { id: true },
      });
      expect(creditAvailable).toHaveBeenCalledWith(tx, {
        walletId: 'w-treasury-usdt',
        amount: new Prisma.Decimal('5'),
        entryType: LedgerEntryType.WITHDRAWAL_FEE,
        referenceType: ReferenceType.WITHDRAWAL,
        referenceId: '01900000-0000-7000-8000-0000000000bb',
        operationId: '01900000-0000-7000-8000-000000000001',
      });
    } finally {
      process.env['BLOCKCHAIN_RPC_URL'] = origRpc;
      process.env['EXCHANGE_VAULT_ADDRESS'] = origVault;
      process.env['DEPLOYER_PRIVATE_KEY'] = origKey;
      process.env['TREASURY_USER_ID'] = origTreasury;
    }
  });

  it('completeWithdrawalTx skips treasury credit when fee is zero', async () => {
    const creditAvailable = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ nextval: 1n }]),
      withdrawal: {
        update: jest.fn().mockResolvedValue({
          id: '01900000-0000-7000-8000-0000000000cc',
          userId: 'user-1',
          assetId: 'asset-usdt',
          toAddress: '0x03',
          amount: new Prisma.Decimal('50'),
          fee: new Prisma.Decimal('0'),
          status: 'COMPLETED',
          txHash: '0xtx',
          failureReason: null,
          processedAt: new Date('2026-12-11T00:00:00.000Z'),
          createdAt: new Date('2026-12-11T00:00:00.000Z'),
          user: { email: 'u1@example.com' },
          asset: { symbol: 'USDT', contractAddress: '0x04' },
        }),
      },
      notification: { create: jest.fn().mockResolvedValue({}) },
      outboxEvent: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaTx;

    await completeWithdrawalTx(
      tx,
      { creditAvailable } as unknown as WalletBalanceService,
      {
        withdrawalId: '01900000-0000-7000-8000-0000000000cc',
        userId: 'user-1',
        txHash: '0xtx',
        notificationMessage: () => 'Done',
      },
    );

    expect(creditAvailable).not.toHaveBeenCalled();
  });
});
