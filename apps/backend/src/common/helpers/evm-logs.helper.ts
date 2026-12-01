export interface LogQueryTarget<TFilter = unknown, TLog = unknown> {
  queryFilter: (
    filter: TFilter,
    fromBlock: number,
    toBlock: number,
  ) => Promise<TLog[]>;
}

const DEFAULT_LOG_CHUNK_SIZE = 500;

function isBlockRangeError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('block range') ||
    msg.includes('eth_getlogs') ||
    msg.includes('too many results') ||
    msg.includes('exceed') ||
    msg.includes('query returned more') ||
    msg.includes('range is too large')
  );
}

/**
 * Queries contract logs across [fromBlock, toBlock] in bounded chunks and
 * halves chunkSize automatically when a public RPC rejects large getLogs ranges.
 */
export async function queryLogsChunked<TFilter, TLog>(
  target: LogQueryTarget<TFilter, TLog>,
  filter: TFilter,
  fromBlock: number,
  toBlock: number,
  initialChunkSize = DEFAULT_LOG_CHUNK_SIZE,
): Promise<TLog[]> {
  if (fromBlock > toBlock) return [];

  const logs: TLog[] = [];
  let chunkSize = Math.max(1, Math.floor(initialChunkSize));
  let cursor = Math.max(0, Math.floor(fromBlock));
  const endBlock = Math.max(0, Math.floor(toBlock));

  while (cursor <= endBlock) {
    const chunkEnd = Math.min(endBlock, cursor + chunkSize - 1);
    try {
      const batch = await target.queryFilter(filter, cursor, chunkEnd);
      logs.push(...batch);
      cursor = chunkEnd + 1;
    } catch (err) {
      if (chunkSize > 1 && isBlockRangeError(err)) {
        chunkSize = Math.max(1, Math.floor(chunkSize / 2));
        continue;
      }
      throw err;
    }
  }

  return logs;
}
