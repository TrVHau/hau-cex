import type { Redis } from 'ioredis';
import type {
  StreamConsumerLoopOptions,
  StreamMessageEntry,
  StreamReadResult,
} from './stream-client.helper';

/** Returns true when Redis rejected a stream command because the group/stream was flushed. */
export function isNoGroupError(error: unknown): boolean {
  return String(error).includes('NOGROUP');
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
