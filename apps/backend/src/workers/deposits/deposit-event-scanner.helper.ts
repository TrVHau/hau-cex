import { ethers } from 'ethers';
import { Redis } from 'ioredis';
import { queryLogsChunked } from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';

const REORG_LOOKBACK_BLOCKS = 12;
const BACKFILL_LOOKBACK_BLOCKS = 50;
const INITIAL_LOOKBACK_BLOCKS = 100;

/**
 * Resolves the safe starting block for deposit scanning using Redis cursor,
 * last confirmed DB block, `BLOCKCHAIN_START_BLOCK` env, or recent lookback.
 */
export async function resolveListenerStartBlock(
  prisma: PrismaService,
  redis: Redis,
  chainId: bigint,
  latestBlock: number,
): Promise<number> {
  const cursorKey = `blockchain:last_scanned_block:${chainId}`;
  const storedCursor = await redis.get(cursorKey).catch(() => null);
  if (storedCursor !== null) {
    const parsed = Number(storedCursor);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return Math.max(0, parsed - REORG_LOOKBACK_BLOCKS);
    }
  }

  const maxBlockRow = await prisma.deposit.aggregate({
    where: { chainId, blockNumber: { not: null } },
    _max: { blockNumber: true },
  });
  if (maxBlockRow._max.blockNumber !== null) {
    return Math.max(
      0,
      Number(maxBlockRow._max.blockNumber) - BACKFILL_LOOKBACK_BLOCKS,
    );
  }

  const envStart = process.env['BLOCKCHAIN_START_BLOCK']?.trim();
  if (envStart) {
    const parsed = Number(envStart);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return Math.min(latestBlock, parsed);
    }
  }

  return Math.max(0, latestBlock - INITIAL_LOOKBACK_BLOCKS);
}

/** Queries `ExchangeVault.Deposited` events in adaptive block chunks. */
export async function scanDepositedEvents(
  vault: ethers.Contract,
  fromBlock: number,
  latestBlock: number,
  logChunkSize: number,
) {
  const filter = vault.filters.Deposited();
  return queryLogsChunked(vault, filter, fromBlock, latestBlock, logChunkSize);
}
