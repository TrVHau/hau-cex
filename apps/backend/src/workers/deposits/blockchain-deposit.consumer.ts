import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import {
  BLOCKCHAIN_EVENTS_STREAM,
  ensureStreamConsumerGroup,
  getBlockchainEnvConfig,
  ManagedStreamConsumer,
  parseStreamFieldArray,
  toDeterministicUuid,
} from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { Prisma } from '../../generated/prisma';
import { DepositCreditService } from '../../modules/deposits/deposit-credit.service';

const GROUP = 'blockchain-deposit-v1';
const CONSUMER = `deposit-consumer-${hostname()}-${process.pid}`;

type DepositDetectedEnvelope = {
  messageId?: string;
  payload: {
    depositId: string;
    txHash: string;
    logIndex: number;
    blockNumber: string;
    blockHash: string;
    depositorAddress: string;
    tokenAddress: string;
    amountRaw: string;
    chainId: string;
  };
};

@Injectable()
export class BlockchainDepositConsumer
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(BlockchainDepositConsumer.name);
  private readonly consumerLoop: ManagedStreamConsumer;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly depositCredit: DepositCreditService,
  ) {
    this.consumerLoop = new ManagedStreamConsumer({
      baseRedis: this.redis,
      stream: BLOCKCHAIN_EVENTS_STREAM,
      group: GROUP,
      consumer: CONSUMER,
      logger: this.logger,
      createGroupOnStart: false,
      recreateOnNoGroup: false,
      pendingCount: 10,
      batchCount: 10,
      blockMs: 2000,
      idleTickDelayMs: 0,
      reclaimEveryTicks: 15,
      drainFullPelOnReclaim: true,
      onBatch: (entries) => this.processEntries(entries),
    });
  }

  async onModuleInit(): Promise<void> {
    if (!getBlockchainEnvConfig().rpcUrl) {
      this.logger.warn(
        'Deposit consumer disabled (BLOCKCHAIN_RPC_URL not set)',
      );
      return;
    }

    await ensureStreamConsumerGroup(
      this.redis,
      BLOCKCHAIN_EVENTS_STREAM,
      GROUP,
      '0',
    );
    this.consumerLoop.start();
    this.logger.log(
      `Blockchain deposit consumer started, stream=${BLOCKCHAIN_EVENTS_STREAM} group=${GROUP}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    // Wait up to 1s so shutdown is not blocked by the 2000ms XREADGROUP BLOCK window
    await this.consumerLoop.stop(1000);
  }

  private async processEntries(
    entries: Array<[string, string[]]>,
  ): Promise<void> {
    for (const [streamMsgId, fields] of entries) {
      await this.processMessage(streamMsgId, fields);
    }
  }

  private async processMessage(
    streamMsgId: string,
    fields: string[],
  ): Promise<void> {
    const fieldMap = parseStreamFieldArray(fields);
    const rawPayload = fieldMap['payload'];
    if (!rawPayload) {
      await this.redis.xack(BLOCKCHAIN_EVENTS_STREAM, GROUP, streamMsgId);
      return;
    }

    let envelope: DepositDetectedEnvelope;
    try {
      envelope = JSON.parse(rawPayload) as DepositDetectedEnvelope;
    } catch {
      this.logger.error(
        `Failed to parse payload for stream msg ${streamMsgId}`,
      );
      await this.redis.xack(BLOCKCHAIN_EVENTS_STREAM, GROUP, streamMsgId);
      return;
    }

    const p = envelope.payload;
    const messageId = toDeterministicUuid(envelope.messageId ?? streamMsgId);
    const { requiredConfirmations } = getBlockchainEnvConfig();

    try {
      await this.prisma.$transaction(async (tx) => {
        const deposits = await tx.$queryRaw<
          Array<{ id: string; status: string; asset_decimals: number }>
        >`
          SELECT d.id, d.status, a.decimals AS asset_decimals
          FROM deposits d
          JOIN assets a ON a.id = d.asset_id
          WHERE d.id = ${p.depositId}::uuid
          FOR UPDATE
        `;

        const dep = deposits[0];
        if (!dep || dep.status !== 'PENDING') return;

        const amount = new Prisma.Decimal(p.amountRaw).div(
          new Prisma.Decimal(10).pow(dep.asset_decimals),
        );
        const newStatus =
          requiredConfirmations <= 1 ? 'CONFIRMING' : 'DETECTED';

        await tx.$executeRaw`
          UPDATE deposits SET
            status = ${newStatus}::deposit_status,
            tx_hash = ${p.txHash},
            log_index = ${p.logIndex}::integer,
            block_number = ${BigInt(p.blockNumber)}::bigint,
            block_hash = ${p.blockHash},
            amount_raw = ${p.amountRaw}::numeric,
            amount = ${amount.toFixed(18)}::numeric,
            confirmation_count = 1,
            detected_at = now(),
            updated_at = now()
          WHERE id = ${p.depositId}::uuid
        `;
      });

      if (requiredConfirmations <= 1) {
        await this.depositCredit.creditDeposit(p.depositId, messageId);
      }

      await this.redis.xack(BLOCKCHAIN_EVENTS_STREAM, GROUP, streamMsgId);
    } catch (err) {
      this.logger.error(
        `Error processing stream msg ${streamMsgId} (depositId=${p.depositId})`,
        err,
      );
      // Do NOT ack — let it be retried
    }
  }
}
