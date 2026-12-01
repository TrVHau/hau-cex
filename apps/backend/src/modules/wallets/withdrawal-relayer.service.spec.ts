jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

import type { Redis } from 'ioredis';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { WalletBalanceService } from './wallet-balance.service';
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
});
