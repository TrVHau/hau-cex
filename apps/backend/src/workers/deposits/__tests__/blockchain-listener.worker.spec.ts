import { Redis } from 'ioredis';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { BlockchainListenerWorker } from '../blockchain-listener.worker';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('BlockchainListenerWorker', () => {
  it('scopes cursor & DB backfill queries by active chainId', async () => {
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
      const expiresAt = new Date((nowSec - 60) * 1000);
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
