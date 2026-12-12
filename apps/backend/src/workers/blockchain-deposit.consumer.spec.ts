import { Redis } from 'ioredis';
import { queryLogsChunked, toDeterministicUuid } from '../common';
import { PrismaService } from '../core/prisma/prisma.service';
import { DepositCreditService } from '../modules/deposits/deposit-credit.service';
import { BlockchainDepositConsumer } from './blockchain-deposit.consumer';
import { BlockchainListenerWorker } from './blockchain-listener.worker';
import { DepositConfirmationWorker } from './deposit-confirmation.worker';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('BlockchainDepositConsumer & DepositConfirmationWorker (P0-5 & P4-6)', () => {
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

  it('credits confirmed deposit, recovers shallow reorg on canonical fork, and fails reverted/dropped TXs', async () => {
    const origConfirmations = process.env['BLOCKCHAIN_CONFIRMATIONS'];
    const origChainId = process.env['BLOCKCHAIN_CHAIN_ID'];
    process.env['BLOCKCHAIN_CONFIRMATIONS'] = '3';
    process.env['BLOCKCHAIN_CHAIN_ID'] = '11155111';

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
          id: 'dep-shallow-reorg',
          txHash: '0xbbb',
          blockNumber: 101n,
          blockHash: '0xexpected_old_fork',
          confirmationCount: 2,
        },
        {
          id: 'dep-reverted',
          txHash: '0xccc',
          blockNumber: 99n,
          blockHash: '0xhash99',
          confirmationCount: 1,
        },
        {
          id: 'dep-dropped',
          txHash: '0xddd',
          blockNumber: 80n,
          blockHash: '0xhash80',
          confirmationCount: 0,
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
            blockHash: '0xcanonical_new_fork',
          })
          .mockResolvedValueOnce({
            status: 0,
            blockNumber: 99,
            blockHash: '0xhash99',
          })
          .mockResolvedValueOnce(null),
      };

      await worker.pollConfirmations();

      expect(findManyDeposit).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ chainId: 11155111n }) as unknown,
        }),
      );
      expect(updateDeposit).toHaveBeenCalledWith({
        where: { id: 'dep-ready' },
        data: { confirmationCount: 3, status: 'CONFIRMING' },
      });
      expect(creditDeposit).toHaveBeenCalledTimes(1);
      expect(creditDeposit).toHaveBeenCalledWith(
        'dep-ready',
        toDeterministicUuid('confirm-dep-ready-0xaaa'),
      );
      expect(updateDeposit).toHaveBeenCalledWith({
        where: { id: 'dep-shallow-reorg' },
        data: {
          blockNumber: 101n,
          blockHash: '0xcanonical_new_fork',
          confirmationCount: 2,
          status: 'DETECTED',
        },
      });
      expect(updateManyDeposit).toHaveBeenCalledWith({
        where: {
          id: 'dep-reverted',
          status: { in: ['DETECTED', 'CONFIRMING'] },
        },
        data: {
          status: 'FAILED',
          failureReason: 'Deposit transaction reverted on-chain',
        },
      });
      expect(updateManyDeposit).toHaveBeenCalledWith({
        where: {
          id: 'dep-dropped',
          status: { in: ['DETECTED', 'CONFIRMING'] },
        },
        data: {
          status: 'FAILED',
          failureReason: 'Transaction receipt missing past reorg threshold',
        },
      });
    } finally {
      process.env['BLOCKCHAIN_CONFIRMATIONS'] = origConfirmations;
      process.env['BLOCKCHAIN_CHAIN_ID'] = origChainId;
    }
  });

  it('adaptively chunks eth_getLogs queries when a public RPC enforces strict block range caps', async () => {
    const queryFilter = jest.fn(
      (_filter: string, fromBlock: number, toBlock: number) => {
        if (toBlock - fromBlock + 1 > 10) {
          return Promise.reject(
            new Error(
              'Under the Free tier plan, eth_getLogs block range limit is 10',
            ),
          );
        }
        return Promise.resolve([`${fromBlock}-${toBlock}`]);
      },
    );

    const logs = await queryLogsChunked(
      { queryFilter },
      'filter',
      100,
      119,
      25,
    );
    expect(logs).toEqual(['100-105', '106-111', '112-117', '118-119']);
  });

  it('scopes BlockchainListenerWorker cursor & DB backfill queries by active chainId', async () => {
    const origChainId = process.env['BLOCKCHAIN_CHAIN_ID'];
    process.env['BLOCKCHAIN_CHAIN_ID'] = '11155111';

    try {
      const aggregate = jest.fn().mockResolvedValue({
        _max: { blockNumber: 7_500_120n },
      });
      const set = jest.fn().mockResolvedValue('OK');
      const redis = {
        get: jest.fn().mockResolvedValue(null),
        set,
      } as unknown as Redis;
      const prisma = {
        deposit: { aggregate },
      } as unknown as PrismaService;

      const listener = new BlockchainListenerWorker(prisma, redis);
      (listener as unknown as { running: boolean }).running = true;
      (listener as unknown as { provider: unknown }).provider = {
        getBlockNumber: jest.fn().mockResolvedValue(7_500_125),
      };
      const queryFilter = jest.fn().mockResolvedValue([]);
      (listener as unknown as { vault: unknown }).vault = {
        filters: { Deposited: () => ({}) },
        queryFilter,
      };

      await listener.backfillMissedEvents();

      expect(aggregate).toHaveBeenCalledWith({
        where: { chainId: 11155111n, blockNumber: { not: null } },
        _max: { blockNumber: true },
      });
      expect(queryFilter).toHaveBeenCalledWith({}, 7_500_070, 7_500_125);
      expect(set).toHaveBeenCalledWith(
        'blockchain:last_scanned_block:11155111',
        '7500125',
      );
    } finally {
      process.env['BLOCKCHAIN_CHAIN_ID'] = origChainId;
    }
  });

  it('uses block.timestamp instead of wall clock new Date() when checking deposit intent expiry', async () => {
    const origChainId = process.env['BLOCKCHAIN_CHAIN_ID'];
    process.env['BLOCKCHAIN_CHAIN_ID'] = '31337';

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const expiresAt = new Date((nowSec - 60) * 1000); // expired relative to wall clock
      const depositRow = {
        id: 'dep-delayed-scan',
        status: 'PENDING',
        expiresAt,
        depositorAddress: '0x1111111111111111111111111111111111111111',
        asset: {
          contractAddress: '0x2222222222222222222222222222222222222222',
        },
      };

      const updateDeposit = jest.fn().mockResolvedValue({});
      const xadd = jest.fn().mockResolvedValue('1-0');
      const redis = {
        get: jest.fn().mockResolvedValue('99'),
        set: jest.fn().mockResolvedValue('OK'),
        xadd,
      } as unknown as Redis;
      const prisma = {
        deposit: {
          findFirst: jest.fn().mockResolvedValue(depositRow),
          update: updateDeposit,
        },
      } as unknown as PrismaService;

      const listener = new BlockchainListenerWorker(prisma, redis);
      (listener as unknown as { running: boolean }).running = true;
      (listener as unknown as { provider: unknown }).provider = {
        getBlockNumber: jest.fn().mockResolvedValue(105),
        // On-chain tx mined 2 minutes BEFORE expiresAt even though worker woke up late
        getBlock: jest.fn().mockResolvedValue({ timestamp: nowSec - 180 }),
      };
      (listener as unknown as { vault: unknown }).vault = {
        filters: { Deposited: () => ({}) },
        queryFilter: jest.fn().mockResolvedValue([
          {
            removed: false,
            transactionHash: '0xdep1',
            index: 0,
            blockNumber: 104,
            blockHash: '0xblk104',
            args: [
              '0x' + 'aa'.repeat(32),
              '0x1111111111111111111111111111111111111111',
              '0x2222222222222222222222222222222222222222',
              100_000_000n,
            ],
          },
        ]),
      };

      await listener.backfillMissedEvents();

      expect(updateDeposit).not.toHaveBeenCalled();
      expect(xadd).toHaveBeenCalledTimes(1);
    } finally {
      process.env['BLOCKCHAIN_CHAIN_ID'] = origChainId;
    }
  });
});
