import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import {
  ManagedStreamConsumer,
  MARKET_CONSUMER_GROUP,
  MARKET_EVENTS_STREAM,
  parseStreamFieldArray,
  type StreamMessageEntry,
} from '../../../common';
import { MarketGateway } from '../gateways/market.gateway';

const USER_EVENT_NAMES: Record<string, string> = {
  DepositUpdated: 'deposit.updated',
  OrderUpdated: 'order.updated',
  WalletUpdated: 'wallet.updated',
  WithdrawalUpdated: 'withdrawal.updated',
};

@Injectable()
export class MarketEventsConsumerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MarketEventsConsumerService.name);
  private readonly consumerName = `api-fanout-${hostname()}-${process.pid}`;
  private readonly consumerLoop: ManagedStreamConsumer;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly gateway: MarketGateway,
  ) {
    this.consumerLoop = new ManagedStreamConsumer({
      baseRedis: this.redis,
      stream: MARKET_EVENTS_STREAM,
      group: MARKET_CONSUMER_GROUP,
      consumer: this.consumerName,
      logger: this.logger,
      pendingCount: 50,
      batchCount: 20,
      blockMs: 200,
      idleTickDelayMs: 50,
      reclaimEveryTicks: 50,
      drainFullPelOnReclaim: false,
      onBatch: (entries) => this.processEntries(entries),
    });
  }

  onApplicationBootstrap(): void {
    this.consumerLoop.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumerLoop.stop();
  }

  private async processEntries(entries: StreamMessageEntry[]): Promise<void> {
    if (entries.length === 0) return;

    const ackIds: string[] = [];
    for (const [msgId, fieldArray] of entries) {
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
          const wsEvent = USER_EVENT_NAMES[messageType];
          if (wsEvent) {
            const p = payload as Record<string, unknown>;
            const userId =
              (p['userId'] as string | undefined) || fields.partitionKey;
            if (userId) {
              this.gateway.broadcastToUser(userId, wsEvent, payload);
            }
          }
        }
      } catch (err) {
        this.logger.error(`Error processing market event ${msgId}`, err);
      }
    }

    await this.redis.xack(
      MARKET_EVENTS_STREAM,
      MARKET_CONSUMER_GROUP,
      ...ackIds,
    );
  }
}
