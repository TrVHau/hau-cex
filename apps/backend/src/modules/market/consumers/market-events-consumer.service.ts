import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import {
  closeBlockingStreamClient,
  getBlockingStreamClient,
  parseStreamFieldArray,
  runRedisStreamConsumer,
} from '../../../common';
import { MarketGateway } from '../gateways/market.gateway';
import {
  MARKET_CONSUMER_GROUP,
  MARKET_EVENTS_STREAM,
} from '../market.constants';
import { RedisStreamReadResult } from '../types';
import { hostname } from 'node:os';

const USER_EVENT_HANDLERS: Record<
  string,
  (gateway: MarketGateway, userId: string, payload: unknown) => void
> = {
  DepositUpdated: (gw, uid, p) => gw.broadcastDepositUpdated(uid, p),
  OrderUpdated: (gw, uid, p) => gw.broadcastOrderUpdated(uid, p),
  WalletUpdated: (gw, uid, p) => gw.broadcastWalletUpdated(uid, p),
  WithdrawalUpdated: (gw, uid, p) => gw.broadcastWithdrawalUpdated(uid, p),
};

@Injectable()
export class MarketEventsConsumerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MarketEventsConsumerService.name);
  private running = false;
  private readonly consumerName = `api-fanout-${hostname()}-${process.pid}`;
  private streamReader?: Redis;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly gateway: MarketGateway,
  ) {}

  private getStreamReader(): Redis {
    this.streamReader = getBlockingStreamClient(
      this.redis,
      this.logger,
      this.streamReader,
    );
    return this.streamReader;
  }

  onApplicationBootstrap(): void {
    this.running = true;
    this.consumeLoop().catch((error) => {
      if (this.running) {
        this.logger.error('Market events consumer loop failed', error);
      }
    });
  }

  onApplicationShutdown(): void {
    this.running = false;
    closeBlockingStreamClient(this.streamReader, this.redis);
  }

  private async consumeLoop(): Promise<void> {
    await runRedisStreamConsumer({
      baseRedis: this.redis,
      getStreamReader: () => this.getStreamReader(),
      stream: MARKET_EVENTS_STREAM,
      group: MARKET_CONSUMER_GROUP,
      consumer: this.consumerName,
      logger: this.logger,
      isRunning: () => this.running,
      pendingCount: 50,
      batchCount: 20,
      blockMs: 200,
      idleTickDelayMs: 50,
      reclaimEveryTicks: 50,
      drainFullPelOnReclaim: false,
      onBatch: async (entries) => {
        await this.processBatchResult([[MARKET_EVENTS_STREAM, entries]]);
      },
    });
  }

  private async processBatchResult(
    result: RedisStreamReadResult,
  ): Promise<void> {
    if (!result) return;

    const ackIds: string[] = [];

    for (const [, messages] of result) {
      for (const [msgId, fieldArray] of messages) {
        ackIds.push(msgId);
        const fields = parseStreamFieldArray(fieldArray);

        try {
          const messageType = fields.messageType;
          const market = fields.market;
          let payload: unknown;
          try {
            payload = JSON.parse(fields.payload ?? '{}');
          } catch {
            payload = {};
          }

          if (messageType === 'orderbook.update') {
            this.gateway.broadcastOrderBook(market, payload);
          } else if (messageType === 'trade.created') {
            this.gateway.broadcastTrade(market, payload);
          } else {
            const userHandler = USER_EVENT_HANDLERS[messageType];
            if (userHandler) {
              const p = payload as Record<string, unknown>;
              const userId =
                (p['userId'] as string | undefined) || fields.partitionKey;
              if (userId) {
                userHandler(this.gateway, userId, payload);
              }
            }
          }
        } catch (err) {
          this.logger.error(`Error processing market event ${msgId}`, err);
        }
      }
    }

    if (ackIds.length > 0) {
      await this.redis.xack(
        MARKET_EVENTS_STREAM,
        MARKET_CONSUMER_GROUP,
        ...ackIds,
      );
    }
  }
}
