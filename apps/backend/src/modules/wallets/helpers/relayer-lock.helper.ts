import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

/**
 * Serializes execution for `lockKey` across both local async callers in this process
 * and distributed workers via Redis `SET PX NX`.
 */
export async function withDistributedMutex<T>(
  localLocks: Map<string, Promise<void>>,
  redis: Redis | undefined,
  lockKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = localLocks.get(lockKey) ?? Promise.resolve();
  let releaseLocal!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  localLocks.set(
    lockKey,
    prev.then(() => current),
  );

  await prev;

  const lockToken = randomUUID();
  let redisAcquired = false;

  try {
    if (redis) {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const ok = await redis.set(lockKey, lockToken, 'PX', 60_000, 'NX');
        if (ok === 'OK') {
          redisAcquired = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      if (!redisAcquired) {
        throw new Error(`Timed out acquiring lock ${lockKey}`);
      }
    }

    return await fn();
  } finally {
    if (redisAcquired && redis) {
      await redis
        .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
        .catch(() => undefined);
    }
    releaseLocal();
  }
}
