import { ConflictException, type Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { v7 as uuidv7 } from 'uuid';

export interface AcquiredAmendLock {
  key: string | null;
  token: string | null;
}

/**
 * Acquires a short-lived Redis mutex preventing concurrent amend submissions for the same order.
 */
export async function acquireAmendInflightLock(
  redis: Redis | undefined,
  orderId: string,
): Promise<AcquiredAmendLock> {
  if (!redis) {
    return { key: null, token: null };
  }
  const lockKey = `amend:inflight:${orderId}`;
  const lockToken = uuidv7();
  const locked = await redis.set(lockKey, lockToken, 'EX', 30, 'NX');
  if (locked !== 'OK') {
    throw new ConflictException(
      'An amend request for this order is already pending',
    );
  }
  return { key: lockKey, token: lockToken };
}

/**
 * Releases the Redis amend mutex only if the stored token still matches `lockToken`.
 */
export async function releaseAmendInflightLock(
  redis: Redis | undefined,
  logger: Logger,
  lockKey: string,
  lockToken: string,
): Promise<void> {
  if (!redis) return;
  try {
    const redisWithEval = redis as Redis & {
      eval?: (
        script: string,
        numkeys: number,
        ...args: string[]
      ) => Promise<unknown>;
    };
    if (typeof redisWithEval.eval === 'function') {
      await redisWithEval.eval(
        'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
        1,
        lockKey,
        lockToken,
      );
      return;
    }
    const current = await redis.get(lockKey);
    if (current === lockToken) {
      await redis.del(lockKey);
    }
  } catch (error) {
    logger.warn(`Failed to release amend lock ${lockKey}`, error as Error);
  }
}
