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
