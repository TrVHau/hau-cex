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
  if (current) {
    return current;
  }
  if (typeof baseRedis.duplicate !== 'function') {
    return baseRedis;
  }
  const dup = baseRedis.duplicate();
  dup.on('error', (err) => {
    logger.error('Blocking Redis stream connection error', err);
  });
  return dup;
}

/**
 * Closes a duplicated blocking stream connection immediately without closing `baseRedis`.
 */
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
