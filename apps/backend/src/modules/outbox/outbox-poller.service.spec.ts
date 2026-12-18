import type { Redis } from 'ioredis';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { OutboxPollerService } from './outbox-poller.service';

describe('OutboxPollerService head-of-line partition ordering', () => {
  it('blocks later commands behind a backed-off earlier row and clears lease on same-batch deferrals', async () => {
    let selectSql = '';
    const txExecuteRaw = jest.fn().mockResolvedValue(2);
    const prismaExecuteRaw = jest
      .fn<Promise<number>, [TemplateStringsArray, ...unknown[]]>()
      .mockResolvedValue(1);

    const tx = {
      $queryRaw: jest.fn((strings: TemplateStringsArray) => {
        selectSql = strings.join(' ');
        return Promise.resolve([
          {
            id: '01900000-0000-7000-8000-000000000001',
            message_id: 'msg-1',
            stream_name: 'stream:engine:commands',
            partition_key: 'pair-1',
            command_sequence: 10n,
            message_type: 'PlaceOrder',
            payload: { orderId: 'o1' },
            retry_count: 1,
          },
          {
            id: '01900000-0000-7000-8000-000000000002',
            message_id: 'msg-2',
            stream_name: 'stream:engine:commands',
            partition_key: 'pair-1',
            command_sequence: 11n,
            message_type: 'PlaceOrder',
            payload: { orderId: 'o2' },
            retry_count: 0,
          },
        ]);
      }),
      $executeRaw: txExecuteRaw,
    };

    const prisma = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
      $executeRaw: prismaExecuteRaw,
    } as unknown as PrismaService;

    const xadd = jest.fn().mockRejectedValue(new Error('Redis down'));
    const redis = { xadd } as unknown as Redis;

    const poller = new OutboxPollerService(prisma, redis);
    const worked = await (
      poller as unknown as { processBatch: () => Promise<boolean> }
    ).processBatch();

    expect(worked).toBe(true);
    expect(selectSql).toContain('NOT EXISTS');
    expect(selectSql).toContain(
      'earlier.command_sequence < o.command_sequence',
    );
    expect(selectSql).toContain('earlier.next_retry_at > NOW()');
    expect(xadd).toHaveBeenCalledTimes(1);

    const sqlCalls = prismaExecuteRaw.mock.calls.map(([strings]) =>
      strings.join(' '),
    );
    expect(
      sqlCalls.some((s) => s.includes('retry_count      = retry_count + 1')),
    ).toBe(true);
    expect(sqlCalls.some((s) => s.includes('SET next_retry_at = NULL'))).toBe(
      true,
    );
  });
});
