import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OutboxRow } from './types';

@Injectable()
export class OutboxPollerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboxPollerService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    this.running = true;
    void this.pollLoop();
  }

  onApplicationShutdown(): void {
    this.running = false;
  }

  private async pollLoop(): Promise<void> {
    while (this.running) {
      try {
        const hadWork = await this.processBatch();
        // If no rows processed, back off briefly; otherwise drain immediately
        if (!hadWork) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } catch (error) {
        this.logger.error('Outbox poll failed', error);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  private async processBatch(): Promise<boolean> {
    // Step 1: Fetch and lock rows in a short Postgres-only transaction.
    // We atomically lease the selected rows by setting next_retry_at into the future (30s)
    // so other pollers or rapid re-cycles will not re-select them while in-flight.
    const rows = await this.prisma.$transaction(async (tx) => {
      const selected = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, message_id, stream_name, partition_key,
               command_sequence, message_type, payload, retry_count
        FROM outbox_events
        WHERE status = 'PENDING'::outbox_status
          AND (next_retry_at IS NULL OR next_retry_at <= NOW())
        ORDER BY command_sequence ASC NULLS LAST, created_at ASC
        LIMIT 50
        FOR UPDATE SKIP LOCKED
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
        // Defer later commands on the same partition so commandSequence never jumps ahead of an un-published row.
        await this.prisma.$executeRaw`
          UPDATE outbox_events
          SET next_retry_at = NOW() + INTERVAL '2 seconds'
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
