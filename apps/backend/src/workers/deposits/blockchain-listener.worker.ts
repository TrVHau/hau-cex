import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ethers } from 'ethers';
import { Redis } from 'ioredis';
import { getBlockchainEnvConfig } from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { processDepositedEvent } from './deposit-event-processor.helper';
import {
  resolveListenerStartBlock,
  scanDepositedEvents,
} from './deposit-event-scanner.helper';

const VAULT_ABI = [
  'event Deposited(bytes32 indexed accountReference, address indexed depositor, address indexed token, uint256 amount)',
];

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

  /** Polls ExchangeVault `Deposited` logs since the last cursor and advances the scan cursor. */
  async backfillMissedEvents(): Promise<void> {
    if (!this.running || !this.provider || !this.vault) return;

    try {
      const latestBlock = await this.provider.getBlockNumber();
      const fromBlock = await resolveListenerStartBlock(
        this.prisma,
        this.redis,
        this.chainId,
        latestBlock,
      );
      if (fromBlock > latestBlock) return;

      const events = await scanDepositedEvents(
        this.vault,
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
        const ok = await processDepositedEvent({
          prisma: this.prisma,
          redis: this.redis,
          provider: this.provider,
          logger: this.logger,
          seenEvents: this.seenEvents,
          isRunning: () => this.running,
          chainId: this.chainId,
          accountReference,
          depositor,
          token,
          amount,
          eventMeta: {
            transactionHash: evt.transactionHash,
            index: evt.index,
            blockNumber: evt.blockNumber,
            blockHash: evt.blockHash,
          },
          blockTimes,
        });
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
}
