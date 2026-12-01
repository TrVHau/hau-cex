import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import { ethers } from 'ethers';
import { Redis } from 'ioredis';
import { queryLogsChunked } from '../common';
import { PrismaService } from '../core/prisma/prisma.service';
import { v7 as uuidv7 } from 'uuid';

const VAULT_ABI = [
  'event Deposited(bytes32 indexed accountReference, address indexed depositor, address indexed token, uint256 amount)',
];

const BLOCKCHAIN_EVENTS_STREAM = 'stream:blockchain:events';
const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_LOG_CHUNK_SIZE = 500;
const REORG_LOOKBACK_BLOCKS = 12;
const BACKFILL_LOOKBACK_BLOCKS = 50;
const INITIAL_LOOKBACK_BLOCKS = 100;
const MAX_SEEN_CACHE = 5000;

@Injectable()
export class BlockchainListenerWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BlockchainListenerWorker.name);
  private readonly seenEvents = new Set<string>();
  private provider: ethers.JsonRpcProvider | null = null;
  private vault: ethers.Contract | null = null;
  private running = false;
  private loopPromise: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  private get chainId(): bigint {
    return BigInt(process.env['BLOCKCHAIN_CHAIN_ID'] ?? '31337');
  }

  private get logChunkSize(): number {
    return Math.max(
      1,
      Number(
        process.env['BLOCKCHAIN_LOG_CHUNK_SIZE'] ?? DEFAULT_LOG_CHUNK_SIZE,
      ) || DEFAULT_LOG_CHUNK_SIZE,
    );
  }

  private get pollIntervalMs(): number {
    return Math.max(
      1000,
      Number(
        process.env['BLOCKCHAIN_POLL_INTERVAL_MS'] ?? DEFAULT_POLL_INTERVAL_MS,
      ) || DEFAULT_POLL_INTERVAL_MS,
    );
  }

  onModuleInit(): void {
    const rpcUrl = process.env['BLOCKCHAIN_RPC_URL']?.trim();
    const vaultAddress = process.env['EXCHANGE_VAULT_ADDRESS']?.trim();

    if (!rpcUrl || !vaultAddress) {
      this.logger.warn(
        'Blockchain listener disabled (BLOCKCHAIN_RPC_URL or EXCHANGE_VAULT_ADDRESS not set)',
      );
      return;
    }

    this.running = true;
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.vault = new ethers.Contract(vaultAddress, VAULT_ABI, this.provider);

    // Cursor-based block polling works reliably on public HTTP RPCs without eth_newFilter expiry.
    this.loopPromise = this.pollLoop();

    this.logger.log(
      `Blockchain listener started, chainId=${this.chainId} vault=${vaultAddress} rpc=${rpcUrl}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    await Promise.race([
      this.loopPromise ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(resolve, 2000)),
    ]);
    this.provider?.destroy();
  }

  private async pollLoop(): Promise<void> {
    while (this.running) {
      await this.backfillMissedEvents();
      if (!this.running) break;
      await new Promise<void>((resolve) =>
        setTimeout(resolve, this.pollIntervalMs),
      );
    }
  }

  private async resolveStartBlock(latestBlock: number): Promise<number> {
    const cursorKey = `blockchain:last_scanned_block:${this.chainId}`;
    const storedCursor = await this.redis.get(cursorKey).catch(() => null);
    if (storedCursor !== null) {
      const parsed = Number(storedCursor);
      if (Number.isInteger(parsed) && parsed >= 0) {
        return Math.max(0, parsed - REORG_LOOKBACK_BLOCKS);
      }
    }

    const maxBlockRow = await this.prisma.deposit.aggregate({
      where: { chainId: this.chainId, blockNumber: { not: null } },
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

  async backfillMissedEvents(): Promise<void> {
    if (!this.running || !this.provider || !this.vault) return;

    try {
      const latestBlock = await this.provider.getBlockNumber();
      const fromBlock = await this.resolveStartBlock(latestBlock);
      if (fromBlock > latestBlock) return;

      const filter = this.vault.filters.Deposited();
      const events = await queryLogsChunked(
        this.vault,
        filter,
        fromBlock,
        latestBlock,
        this.logChunkSize,
      );
      if (events.length > 0) {
        this.logger.log(
          `Scanning ${events.length} Deposited event(s) from block ${fromBlock} to ${latestBlock}`,
        );
      }

      for (const evt of events) {
        if (!('args' in evt) || evt.removed) continue;
        const [accountReference, depositor, token, amount] =
          evt.args as unknown as [string, string, string, bigint];
        await this.processDepositedEvent(
          accountReference,
          depositor,
          token,
          amount,
          {
            transactionHash: evt.transactionHash,
            index: evt.index,
            blockNumber: evt.blockNumber,
            blockHash: evt.blockHash,
          },
        );
      }

      const cursorKey = `blockchain:last_scanned_block:${this.chainId}`;
      await this.redis
        .set(cursorKey, String(latestBlock))
        .catch(() => undefined);
    } catch (err) {
      this.logger.error('Failed to scan Deposited events', err);
    }
  }

  private markAndCheckSeen(
    txHash: string,
    index: number,
    blockHash: string,
  ): boolean {
    const dedupKey = `${txHash.toLowerCase()}:${index}:${blockHash.toLowerCase()}`;
    if (this.seenEvents.has(dedupKey)) return true;
    if (this.seenEvents.size >= MAX_SEEN_CACHE) {
      this.seenEvents.clear();
    }
    this.seenEvents.add(dedupKey);
    return false;
  }

  private async processDepositedEvent(
    accountReference: string,
    depositor: string,
    token: string,
    amount: bigint,
    eventMeta: {
      transactionHash: string;
      index: number;
      blockNumber: number;
      blockHash: string;
    },
  ): Promise<void> {
    if (!this.running || amount <= 0n) return;
    if (
      this.markAndCheckSeen(
        eventMeta.transactionHash,
        eventMeta.index,
        eventMeta.blockHash,
      )
    ) {
      return;
    }

    const chainId = this.chainId;

    this.logger.log(
      `Deposited event: ref=${accountReference} depositor=${depositor} token=${token} amount=${amount}`,
    );

    try {
      const deposit = await this.prisma.deposit.findFirst({
        where: { accountReference: accountReference.toLowerCase() },
        include: { asset: { select: { contractAddress: true } } },
      });

      if (!deposit) {
        this.logger.warn(
          `No intent found for accountReference=${accountReference}`,
        );
        return;
      }
      if (deposit.status !== 'PENDING') {
        return;
      }
      if (new Date() > deposit.expiresAt) {
        this.logger.warn(`Deposit ${deposit.id} has expired, marking EXPIRED`);
        await this.prisma.deposit.update({
          where: { id: deposit.id },
          data: { status: 'EXPIRED' },
        });
        return;
      }
      if (depositor.toLowerCase() !== deposit.depositorAddress) {
        this.logger.warn(
          `Depositor mismatch: expected=${deposit.depositorAddress} got=${depositor.toLowerCase()}`,
        );
        return;
      }
      if (
        !deposit.asset.contractAddress ||
        token.toLowerCase() !== deposit.asset.contractAddress.toLowerCase()
      ) {
        this.logger.warn(
          `Token mismatch: expected=${deposit.asset.contractAddress} got=${token.toLowerCase()}`,
        );
        return;
      }

      const msgId = uuidv7();
      await this.redis.xadd(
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

      this.logger.log(`Published DepositDetected for deposit ${deposit.id}`);
    } catch (err) {
      this.logger.error('Error handling Deposited event', err);
    }
  }
}
