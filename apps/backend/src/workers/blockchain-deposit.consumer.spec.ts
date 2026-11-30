import { Redis } from 'ioredis';
import { PrismaService } from '../core/prisma/prisma.service';
import { DepositCreditService } from '../modules/deposits/deposit-credit.service';
import { BlockchainDepositConsumer } from './blockchain-deposit.consumer';
import { DepositConfirmationWorker } from './deposit-confirmation.worker';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('BlockchainDepositConsumer & DepositConfirmationWorker (P0-5)', () => {
  it('drains pending PEL entries cleanly without recursive stack overflow', async () => {
    const xreadgroup = jest
      .fn()
      .mockResolvedValueOnce([
        ['stream:blockchain:events', [['1700-0', ['other', 'val']]]],
      ])
      .mockResolvedValueOnce(null);
    const xack = jest.fn().mockResolvedValue(1);

    const redis = { xreadgroup, xack } as unknown as Redis;
    const prisma = {} as unknown as PrismaService;
    const depositCredit = {
      creditDeposit: jest.fn(),
    } as unknown as DepositCreditService;

    const consumer = new BlockchainDepositConsumer(
      redis,
      prisma,
      depositCredit,
    );
    (consumer as unknown as { running: boolean }).running = true;

    await (
      consumer as unknown as { drainPending: () => Promise<void> }
    ).drainPending();

    expect(xreadgroup).toHaveBeenCalledTimes(2);
    expect(xack).toHaveBeenCalledWith(
      'stream:blockchain:events',
      'blockchain-deposit-v1',
      '1700-0',
    );
  });

  it('credits DETECTED deposit once confirmations threshold is met and flags reorg mismatch', async () => {
    const origConfirmations = process.env['BLOCKCHAIN_CONFIRMATIONS'];
    process.env['BLOCKCHAIN_CONFIRMATIONS'] = '3';

    try {
      const updateDeposit = jest.fn().mockResolvedValue({});
      const updateManyDeposit = jest.fn().mockResolvedValue({ count: 1 });
      const findManyDeposit = jest.fn().mockResolvedValue([
        {
          id: 'dep-ready',
          txHash: '0xaaa',
          blockNumber: 100n,
          blockHash: '0xhash100',
          confirmationCount: 1,
        },
        {
          id: 'dep-reorg',
          txHash: '0xbbb',
          blockNumber: 101n,
          blockHash: '0xexpected',
          confirmationCount: 1,
        },
      ]);

      const prisma = {
        deposit: {
          findMany: findManyDeposit,
          update: updateDeposit,
          updateMany: updateManyDeposit,
        },
      } as unknown as PrismaService;

      const creditDeposit = jest.fn().mockResolvedValue(undefined);
      const worker = new DepositConfirmationWorker(prisma, {
        creditDeposit,
      } as unknown as DepositCreditService);

      (worker as unknown as { provider: unknown }).provider = {
        getBlockNumber: jest.fn().mockResolvedValue(102),
        getTransactionReceipt: jest
          .fn()
          .mockResolvedValueOnce({
            status: 1,
            blockNumber: 100,
            blockHash: '0xhash100',
          })
          .mockResolvedValueOnce({
            status: 1,
            blockNumber: 101,
            blockHash: '0xdifferent_reorg',
          }),
      };

      await worker.pollConfirmations();

      expect(updateDeposit).toHaveBeenCalledWith({
        where: { id: 'dep-ready' },
        data: { confirmationCount: 3, status: 'CONFIRMING' },
      });
      expect(creditDeposit).toHaveBeenCalledWith(
        'dep-ready',
        'confirm-dep-ready-0xaaa',
      );
      expect(updateManyDeposit).toHaveBeenCalledWith({
        where: {
          id: 'dep-reorg',
          status: { in: ['DETECTED', 'CONFIRMING'] },
        },
        data: {
          status: 'FAILED',
          failureReason:
            'Block hash mismatch after reorg: expected=0xexpected got=0xdifferent_reorg',
        },
      });
    } finally {
      process.env['BLOCKCHAIN_CONFIRMATIONS'] = origConfirmations;
    }
  });
});
