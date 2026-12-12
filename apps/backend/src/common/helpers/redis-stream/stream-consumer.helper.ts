import type {
  StreamConsumerLoopOptions,
  StreamReadResult,
} from './stream-client.helper';
import {
  drainPendingStreamMessages,
  ensureStreamConsumerGroup,
  isNoGroupError,
  reclaimStaleStreamMessages,
} from './stream-group.helper';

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
