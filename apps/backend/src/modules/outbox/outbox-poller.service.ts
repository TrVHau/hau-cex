import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { Prisma } from '../../generated/prisma';
import { PollingLoop } from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';

interface OutboxRow {
  id: string;
  message_id: string;
  stream_name: string;
  partition_key: string | null;
  command_sequence: bigint | null;
  message_type: string;
  payload: Prisma.JsonValue;
  retry_count: number;
}

@Injectable()
export class OutboxPollerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboxPollerService.name);
  private readonly loop = new PollingLoop();

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    this.loop.start(() => this.processBatch(), {
      intervalMs: 100,
      immediateOnWork: true,
      onError: (error) => this.logger.error('Outbox poll failed', error),
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.loop.stop();
  }

  private async processBatch(): Promise<boolean> {
    // Step 1: Fetch and lock rows in a short Postgres-only transaction.
    // We atomically lease the selected rows by setting next_retry_at into the future (30s)
    // so other pollers or rapid re-cycles will not re-select them while in-flight.
    const rows = await this.prisma.$transaction(async (tx) => {
      const selected = await tx.$queryRaw<OutboxRow[]>`
        SELECT o.id, o.message_id, o.stream_name, o.partition_key,
               o.command_sequence, o.message_type, o.payload, o.retry_count
        FROM outbox_events o
        WHERE o.status = 'PENDING'::outbox_status
          AND (o.next_retry_at IS NULL OR o.next_retry_at <= NOW())
          AND (
            o.partition_key IS NULL
            OR o.command_sequence IS NULL
            OR NOT EXISTS (
              SELECT 1
              FROM outbox_events earlier
              WHERE earlier.status = 'PENDING'::outbox_status
                AND earlier.partition_key = o.partition_key
                AND earlier.command_sequence < o.command_sequence
                AND earlier.next_retry_at IS NOT NULL
                AND earlier.next_retry_at > NOW()
            )
          )
        ORDER BY o.command_sequence ASC NULLS LAST, o.created_at ASC
        LIMIT 50
        FOR UPDATE OF o SKIP LOCKED
      `;

      if (selected.length > 0) {
        const ids = selected.map((r) => Prisma.sql`${r.id}::uuid`);
        await tx.$executeRaw`
          UPDATE outbox_events
          SET next_retry_at = NOW() + INTERVAL '30 seconds'
          WHERE id IN (${Prisma.join(ids)})
        `;
      }

      return selected;
    });

    if (rows.length === 0) return false;

    // Step 2 & 3: Publish to Redis, then update Postgres — both outside the lock tx.
    // If Redis succeeds but Postgres update fails, the row will be retried after the 30s lease;
    // the engine-event consumer's processedEvent idempotency guard prevents double-processing.
    const failedPartitions = new Set<string>();
    for (const row of rows) {
      const pKey = row.partition_key ?? '';
      if (pKey && failedPartitions.has(pKey)) {
        // Release the 30s lease immediately so once the earlier failed row is published,
        // subsequent commands on this partition resume without waiting out the lease.
        // The SQL NOT EXISTS guard keeps them blocked while the earlier row is still backed off.
        await this.prisma.$executeRaw`
          UPDATE outbox_events
          SET next_retry_at = NULL
          WHERE id = ${row.id}::uuid
        `;
        continue;
      }

      try {
        const payloadStr =
          typeof row.payload === 'string'
            ? row.payload
            : JSON.stringify(row.payload);

        await this.redis.xadd(
          row.stream_name,
          '*',
          'messageId',
          row.message_id,
          'messageType',
          row.message_type,
          'partitionKey',
          row.partition_key ?? '',
          'commandSeq',
          row.command_sequence?.toString() ?? '',
          'payload',
          payloadStr,
        );

        await this.prisma.$executeRaw`
          UPDATE outbox_events
          SET status = 'PUBLISHED'::outbox_status,
              published_at = NOW(),
              next_retry_at = NULL
          WHERE id = ${row.id}::uuid
        `;
      } catch (error) {
        if (pKey) {
          failedPartitions.add(pKey);
        }
        // BUG-09 fix: compute delaySeconds inside the SQL using the DB's current
        // retry_count so it stays correct even if multiple poller instances race.
        // Exponential backoff: 2^retry_count seconds, capped at 32s (matches app logic).
        await this.prisma.$executeRaw`
          UPDATE outbox_events
          SET retry_count      = retry_count + 1,
              last_error        = ${String(error)},
              next_retry_at     = NOW() + (
                LEAST(POWER(2, retry_count + 1), 32) * INTERVAL '1 second'
              ),
              status = CASE
                WHEN retry_count + 1 >= 5 THEN 'FAILED'::outbox_status
                ELSE status
              END
          WHERE id = ${row.id}::uuid
        `;
      }
    }

    return true;
  }
}
