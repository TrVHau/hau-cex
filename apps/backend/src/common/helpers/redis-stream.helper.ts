import type { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

export type StreamMessageEntry = [string, string[]];
export type StreamReadResult = [string, StreamMessageEntry[]][] | null;

export interface StreamConsumerLoopOptions {
  baseRedis: Redis;
  getStreamReader: () => Redis;
  stream: string;
  group: string;
  consumer: string;
  logger: Logger;
  isRunning: () => boolean;
  createGroupOnStart?: boolean;
  recreateOnNoGroup?: boolean;
  pendingCount?: number;
  batchCount?: number;
  blockMs?: number;
  idleTickDelayMs?: number;
  reclaimEveryTicks?: number;
  reclaimMinIdleMs?: number;
  reclaimCount?: number;
  drainFullPelOnReclaim?: boolean;
  onBatch: (entries: StreamMessageEntry[]) => Promise<void>;
}

/** Returns true when Redis rejected a stream command because the group/stream was flushed. */
export function isNoGroupError(error: unknown): boolean {
  return String(error).includes('NOGROUP');
}

/**
 * Returns a dedicated ioredis connection for blocking stream reads (`XREADGROUP BLOCK`)
 * so blocking calls never stall commands sharing the singleton `REDIS_CLIENT`.
 * Falls back to `baseRedis` for lightweight test mocks lacking `.duplicate()`.
 */
export function getBlockingStreamClient(
  baseRedis: Redis,
  logger: Logger,
  current?: Redis,
): Redis {
  if (current) return current;
  if (typeof baseRedis.duplicate !== 'function') return baseRedis;
  const dup = baseRedis.duplicate();
  dup.on('error', (err) => {
    logger.error('Blocking Redis stream connection error', err);
  });
  return dup;
}

/** Closes a duplicated blocking stream connection immediately without closing `baseRedis`. */
export function closeBlockingStreamClient(
  blockingRedis: Redis | undefined,
  baseRedis: Redis,
): void {
  if (blockingRedis && blockingRedis !== baseRedis) {
    blockingRedis.disconnect();
  }
}

/** Converts Redis stream flat `[k1, v1, k2, v2]` arrays into a string dictionary. */
export function parseStreamFieldArray(
  fields?: string[],
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fields) return result;
  for (let i = 0; i < fields.length; i += 2) {
    result[fields[i]] = fields[i + 1] ?? '';
  }
  return result;
}

/** Ensures a consumer group exists on the target Redis stream (`MKSTREAM` idempotently). */
export async function ensureStreamConsumerGroup(
  redis: Redis,
  stream: string,
  group: string,
  startId = '0',
): Promise<void> {
  try {
    await redis.xgroup('CREATE', stream, group, startId, 'MKSTREAM');
  } catch (error) {
    if (!String(error).includes('BUSYGROUP')) {
      throw error;
    }
  }
}

/** Reclaims stale un-ACKed PEL messages via XAUTOCLAIM so restarts never orphan entries. */
export async function reclaimStaleStreamMessages(
  redis: Redis,
  stream: string,
  group: string,
  consumer: string,
  minIdleMs = 30_000,
  count = 20,
): Promise<StreamMessageEntry[]> {
  if (typeof redis.xautoclaim !== 'function') return [];
  try {
    const res = (await redis.xautoclaim(
      stream,
      group,
      consumer,
      String(minIdleMs),
      '0-0',
      'COUNT',
      String(count),
    )) as [string, StreamMessageEntry[], ...unknown[]] | null;
    if (Array.isArray(res) && Array.isArray(res[1])) {
      return res[1];
    }
  } catch {
    // Fallback cleanly if Redis < 6.2 or mock does not implement XAUTOCLAIM
  }
  return [];
}

/** Drains stale reclaimed messages and this consumer's existing PEL entries until empty or stalled. */
export async function drainPendingStreamMessages(
  opts: Pick<
    StreamConsumerLoopOptions,
    | 'baseRedis'
    | 'getStreamReader'
    | 'stream'
    | 'group'
    | 'consumer'
    | 'isRunning'
    | 'pendingCount'
    | 'reclaimMinIdleMs'
    | 'reclaimCount'
    | 'onBatch'
  >,
): Promise<void> {
  const {
    baseRedis,
    getStreamReader,
    stream,
    group,
    consumer,
    isRunning,
    pendingCount = 20,
    reclaimMinIdleMs = 30_000,
    reclaimCount = 20,
    onBatch,
  } = opts;

  const claimed = await reclaimStaleStreamMessages(
    baseRedis,
    stream,
    group,
    consumer,
    reclaimMinIdleMs,
    reclaimCount,
  );
  if (claimed.length > 0) {
    await onBatch(claimed);
  }

  let lastIds: string[] = [];
  while (isRunning()) {
    const results = (await getStreamReader().xreadgroup(
      'GROUP',
      group,
      consumer,
      'COUNT',
      String(pendingCount),
      'STREAMS',
      stream,
      '0',
    )) as StreamReadResult;

    const entries = results?.flatMap(([, messages]) => messages ?? []) ?? [];
    if (entries.length === 0) break;

    const currentIds = entries.map(([id]) => id);
    const stalled =
      lastIds.length === currentIds.length &&
      currentIds.every((id, idx) => id === lastIds[idx]);
    if (stalled) break;

    lastIds = currentIds;
    await onBatch(entries);
  }
}

/**
 * Shared Redis Stream consumer loop supporting startup group creation, PEL drain,
 * periodic XAUTOCLAIM recovery, NOGROUP recreation after Redis flushes, and XREADGROUP BLOCK.
 */
export async function runRedisStreamConsumer(
  opts: StreamConsumerLoopOptions,
): Promise<void> {
  const {
    baseRedis,
    getStreamReader,
    stream,
    group,
    consumer,
    logger,
    isRunning,
    createGroupOnStart = true,
    recreateOnNoGroup = true,
    pendingCount = 20,
    batchCount = 20,
    blockMs = 200,
    idleTickDelayMs = 50,
    reclaimEveryTicks = 50,
    reclaimMinIdleMs = 30_000,
    reclaimCount = 20,
    drainFullPelOnReclaim = false,
    onBatch,
  } = opts;

  if (createGroupOnStart) {
    try {
      await ensureStreamConsumerGroup(baseRedis, stream, group, '0');
    } catch (error) {
      logger.error(
        `Failed to create consumer group ${group} on ${stream}`,
        error,
      );
      return;
    }
  }

  try {
    await drainPendingStreamMessages({
      baseRedis,
      getStreamReader,
      stream,
      group,
      consumer,
      isRunning,
      pendingCount,
      reclaimMinIdleMs,
      reclaimCount,
      onBatch,
    });
  } catch (err) {
    if (isRunning()) {
      logger.warn(
        `Failed to drain pending messages on startup (${stream})`,
        err,
      );
    }
  }

  let ticks = 0;
  while (isRunning()) {
    try {
      const results = (await getStreamReader().xreadgroup(
        'GROUP',
        group,
        consumer,
        'COUNT',
        String(batchCount),
        'BLOCK',
        String(blockMs),
        'STREAMS',
        stream,
        '>',
      )) as StreamReadResult;

      if (results) {
        const entries = results.flatMap(([, messages]) => messages ?? []);
        if (entries.length > 0) {
          await onBatch(entries);
        }
      }

      ticks += 1;
      if (reclaimEveryTicks > 0 && ticks >= reclaimEveryTicks) {
        ticks = 0;
        if (drainFullPelOnReclaim) {
          await drainPendingStreamMessages({
            baseRedis,
            getStreamReader,
            stream,
            group,
            consumer,
            isRunning,
            pendingCount,
            reclaimMinIdleMs,
            reclaimCount,
            onBatch,
          });
        } else {
          const claimed = await reclaimStaleStreamMessages(
            baseRedis,
            stream,
            group,
            consumer,
            reclaimMinIdleMs,
            reclaimCount,
          );
          if (claimed.length > 0) {
            await onBatch(claimed);
          }
        }
      }

      if (idleTickDelayMs > 0 && isRunning()) {
        await new Promise((r) => setTimeout(r, idleTickDelayMs));
      }
    } catch (error) {
      if (!isRunning()) break;
      if (recreateOnNoGroup && isNoGroupError(error)) {
        logger.warn(
          `${stream} stream/group missing after flush; recreating consumer group ${group}`,
        );
        await ensureStreamConsumerGroup(baseRedis, stream, group, '0').catch(
          () => undefined,
        );
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      logger.error(`Error in stream consumer loop (${stream})`, error);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/** Manages lifecycle (`start` / `stop` / dedicated blocking reader) for Nest stream consumers. */
export class ManagedStreamConsumer {
  private running = false;
  private streamReader?: Redis;
  private loopPromise?: Promise<void>;

  constructor(
    private readonly options: Omit<
      StreamConsumerLoopOptions,
      'getStreamReader' | 'isRunning'
    >,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = runRedisStreamConsumer({
      ...this.options,
      getStreamReader: () => {
        this.streamReader = getBlockingStreamClient(
          this.options.baseRedis,
          this.options.logger,
          this.streamReader,
        );
        return this.streamReader;
      },
      isRunning: () => this.running,
    });
  }

  async stop(timeoutMs = 3000): Promise<void> {
    this.running = false;
    closeBlockingStreamClient(this.streamReader, this.options.baseRedis);
    this.streamReader = undefined;
    await Promise.race([
      this.loopPromise ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }
}
