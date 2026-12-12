import type { Logger } from '@nestjs/common';
import { ethers } from 'ethers';
import { Redis } from 'ioredis';
import { v7 as uuidv7 } from 'uuid';
import { BLOCKCHAIN_EVENTS_STREAM } from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';

const MAX_SEEN_CACHE = 5000;

export interface DepositedEventMeta {
  transactionHash: string;
  index: number;
  blockNumber: number;
  blockHash: string;
}

export function getDepositDedupKey(
  txHash: string,
  index: number,
  blockHash: string,
): string {
  return `${txHash.toLowerCase()}:${index}:${blockHash.toLowerCase()}`;
}

function markDepositSeen(seenEvents: Set<string>, dedupKey: string): void {
  if (seenEvents.size >= MAX_SEEN_CACHE) {
    seenEvents.clear();
  }
  seenEvents.add(dedupKey);
}

/** Resolves and caches the on-chain block timestamp for deterministic deposit intent expiry checks. */
export async function resolveBlockTimestamp(
  provider: ethers.JsonRpcProvider | null,
  blockNumber: number,
  blockTimes?: Map<number, Date>,
): Promise<Date> {
  const cached = blockTimes?.get(blockNumber);
  if (cached) return cached;

  if (typeof provider?.getBlock === 'function') {
    const block = await provider.getBlock(blockNumber);
    if (!block) {
      throw new Error(`Block ${blockNumber} not found on RPC provider`);
    }
    const blockDate = new Date(Number(block.timestamp) * 1000);
    blockTimes?.set(blockNumber, blockDate);
    return blockDate;
  }

  return new Date();
}

/** Validates a raw `Deposited` contract log against Deposit Intent metadata and emits `DepositDetected`. */
export async function processDepositedEvent(params: {
  prisma: PrismaService;
  redis: Redis;
  provider: ethers.JsonRpcProvider | null;
  logger: Logger;
  seenEvents: Set<string>;
  isRunning: () => boolean;
  chainId: bigint;
  accountReference: string;
  depositor: string;
  token: string;
  amount: bigint;
  eventMeta: DepositedEventMeta;
  blockTimes?: Map<number, Date>;
}): Promise<boolean> {
  const {
    prisma,
    redis,
    provider,
    logger,
    seenEvents,
    isRunning,
    chainId,
    accountReference,
    depositor,
    token,
    amount,
    eventMeta,
    blockTimes,
  } = params;

  if (!isRunning() || amount <= 0n) return true;

  const dedupKey = getDepositDedupKey(
    eventMeta.transactionHash,
    eventMeta.index,
    eventMeta.blockHash,
  );
  if (seenEvents.has(dedupKey)) {
    return true;
  }

  logger.log(
    `Deposited event: ref=${accountReference} depositor=${depositor} token=${token} amount=${amount}`,
  );

  try {
    const deposit = await prisma.deposit.findFirst({
      where: { accountReference: accountReference.toLowerCase() },
      include: { asset: { select: { contractAddress: true } } },
    });

    if (!deposit) {
      logger.warn(`No intent found for accountReference=${accountReference}`);
      markDepositSeen(seenEvents, dedupKey);
      return true;
    }
    if (deposit.status !== 'PENDING') {
      markDepositSeen(seenEvents, dedupKey);
      return true;
    }

    const blockTimestamp = await resolveBlockTimestamp(
      provider,
      eventMeta.blockNumber,
      blockTimes,
    );
    if (blockTimestamp > deposit.expiresAt) {
      logger.warn(
        `Deposit ${deposit.id} has expired at block ${eventMeta.blockNumber} (${blockTimestamp.toISOString()} > ${deposit.expiresAt.toISOString()}), marking EXPIRED`,
      );
      await prisma.deposit.update({
        where: { id: deposit.id },
        data: { status: 'EXPIRED' },
      });
      markDepositSeen(seenEvents, dedupKey);
      return true;
    }
    if (depositor.toLowerCase() !== deposit.depositorAddress) {
      logger.warn(
        `Depositor mismatch: expected=${deposit.depositorAddress} got=${depositor.toLowerCase()}`,
      );
      markDepositSeen(seenEvents, dedupKey);
      return true;
    }
    if (
      !deposit.asset.contractAddress ||
      token.toLowerCase() !== deposit.asset.contractAddress.toLowerCase()
    ) {
      logger.warn(
        `Token mismatch: expected=${deposit.asset.contractAddress} got=${token.toLowerCase()}`,
      );
      markDepositSeen(seenEvents, dedupKey);
      return true;
    }

    const msgId = uuidv7();
    await redis.xadd(
      BLOCKCHAIN_EVENTS_STREAM,
      '*',
      'messageId',
      msgId,
      'messageType',
      'DepositDetected',
      'payload',
      JSON.stringify({
        messageId: msgId,
        messageType: 'DepositDetected',
        version: 1,
        correlationId: deposit.id,
        occurredAt: new Date().toISOString(),
        partitionKey: deposit.id,
        payload: {
          depositId: deposit.id,
          accountReference: accountReference.toLowerCase(),
          chainId: String(chainId),
          txHash: eventMeta.transactionHash,
          logIndex: eventMeta.index,
          blockNumber: String(eventMeta.blockNumber),
          blockHash: eventMeta.blockHash,
          depositorAddress: depositor.toLowerCase(),
          tokenAddress: token.toLowerCase(),
          amountRaw: String(amount),
        },
      }),
    );

    markDepositSeen(seenEvents, dedupKey);
    logger.log(`Published DepositDetected for deposit ${deposit.id}`);
    return true;
  } catch (err) {
    logger.error('Error handling Deposited event', err);
    return false;
  }
}
