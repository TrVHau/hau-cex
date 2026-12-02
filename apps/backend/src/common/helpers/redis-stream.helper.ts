import type { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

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

export type StreamMessageEntry = [string, string[]];

/**
 * Reclaims stale un-ACKed PEL messages left behind by crashed or restarted consumers
 * using Redis XAUTOCLAIM so neither worker restarts nor rolling deploys orphan messages.
 */
export async function reclaimStaleStreamMessages(
  redis: Redis,
  stream: string,
  group: string,
  consumer: string,
  minIdleMs = 30_000,
  count = 20,
): Promise<StreamMessageEntry[]> {
  if (typeof redis.xautoclaim !== 'function') {
    return [];
  }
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

export function isNoGroupError(error: unknown): boolean {
  return String(error).includes('NOGROUP');
}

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
