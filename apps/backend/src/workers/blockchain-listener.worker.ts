import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import { ethers } from 'ethers';
import { Redis } from 'ioredis';
import {
  BLOCKCHAIN_EVENTS_STREAM,
  getBlockchainEnvConfig,
  queryLogsChunked,
} from '../common';
import { PrismaService } from '../core/prisma/prisma.service';
import { v7 as uuidv7 } from 'uuid';

const VAULT_ABI = [
  'event Deposited(bytes32 indexed accountReference, address indexed depositor, address indexed token, uint256 amount)',
];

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
    return getBlockchainEnvConfig().chainId;
  }

  private get logChunkSize(): number {
    return getBlockchainEnvConfig().logChunkSize;
  }

  private get pollIntervalMs(): number {
    return getBlockchainEnvConfig().pollIntervalMs;
  }

  onModuleInit(): void {
    const { rpcUrl, vaultAddress } = getBlockchainEnvConfig();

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

      let hadFailure = false;
      const blockTimes = new Map<number, Date>();
      for (const evt of events) {
        if (!('args' in evt) || evt.removed) continue;
        const [accountReference, depositor, token, amount] =
          evt.args as unknown as [string, string, string, bigint];
        const ok = await this.processDepositedEvent(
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
          blockTimes,
        );
        if (!ok) hadFailure = true;
      }

      if (!hadFailure) {
        const cursorKey = `blockchain:last_scanned_block:${this.chainId}`;
        await this.redis
          .set(cursorKey, String(latestBlock))
          .catch(() => undefined);
      }
    } catch (err) {
      this.logger.error('Failed to scan Deposited events', err);
    }
  }

  private getDedupKey(
    txHash: string,
    index: number,
    blockHash: string,
  ): string {
    return `${txHash.toLowerCase()}:${index}:${blockHash.toLowerCase()}`;
  }

  private markSeen(dedupKey: string): void {
    if (this.seenEvents.size >= MAX_SEEN_CACHE) {
      this.seenEvents.clear();
    }
    this.seenEvents.add(dedupKey);
  }

  private async resolveBlockTimestamp(
    blockNumber: number,
    blockTimes?: Map<number, Date>,
  ): Promise<Date> {
    const cached = blockTimes?.get(blockNumber);
    if (cached) return cached;

    if (typeof this.provider?.getBlock === 'function') {
      const block = await this.provider.getBlock(blockNumber);
      if (!block) {
        throw new Error(`Block ${blockNumber} not found on RPC provider`);
      }
      const blockDate = new Date(Number(block.timestamp) * 1000);
      blockTimes?.set(blockNumber, blockDate);
      return blockDate;
    }

    return new Date();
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
    blockTimes?: Map<number, Date>,
  ): Promise<boolean> {
    if (!this.running || amount <= 0n) return true;
    const dedupKey = this.getDedupKey(
      eventMeta.transactionHash,
      eventMeta.index,
      eventMeta.blockHash,
    );
    if (this.seenEvents.has(dedupKey)) {
      return true;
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
        this.markSeen(dedupKey);
        return true;
      }
      if (deposit.status !== 'PENDING') {
        this.markSeen(dedupKey);
        return true;
      }
      const blockTimestamp = await this.resolveBlockTimestamp(
        eventMeta.blockNumber,
        blockTimes,
      );
      if (blockTimestamp > deposit.expiresAt) {
        this.logger.warn(
          `Deposit ${deposit.id} has expired at block ${eventMeta.blockNumber} (${blockTimestamp.toISOString()} > ${deposit.expiresAt.toISOString()}), marking EXPIRED`,
        );
        await this.prisma.deposit.update({
          where: { id: deposit.id },
          data: { status: 'EXPIRED' },
        });
        this.markSeen(dedupKey);
        return true;
      }
      if (depositor.toLowerCase() !== deposit.depositorAddress) {
        this.logger.warn(
          `Depositor mismatch: expected=${deposit.depositorAddress} got=${depositor.toLowerCase()}`,
        );
        this.markSeen(dedupKey);
        return true;
      }
      if (
        !deposit.asset.contractAddress ||
        token.toLowerCase() !== deposit.asset.contractAddress.toLowerCase()
      ) {
        this.logger.warn(
          `Token mismatch: expected=${deposit.asset.contractAddress} got=${token.toLowerCase()}`,
        );
        this.markSeen(dedupKey);
        return true;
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

      this.markSeen(dedupKey);
      this.logger.log(`Published DepositDetected for deposit ${deposit.id}`);
      return true;
    } catch (err) {
      this.logger.error('Error handling Deposited event', err);
      return false;
    }
  }
}
