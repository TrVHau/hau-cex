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
  ensureStreamConsumerGroup,
  getBlockingStreamClient,
  isNoGroupError,
  reclaimStaleStreamMessages,
} from '../../common';
import { MarketGateway } from './market.gateway';
import {
  MARKET_CONSUMER_GROUP,
  MARKET_EVENTS_STREAM,
} from './market.constants';
import { RedisStreamReadResult } from './types';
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
    try {
      await ensureStreamConsumerGroup(
        this.redis,
        MARKET_EVENTS_STREAM,
        MARKET_CONSUMER_GROUP,
        '0',
      );
    } catch (error) {
      this.logger.error('Failed to create market events consumer group', error);
      return;
    }

    // BUG-10 fix: drain PEL (messages unacked from previous instance) before
    // consuming new ones. Critical for DepositUpdated delivery after restart.
    await this.drainPending();

    let ticks = 0;
    while (this.running) {
      try {
        await this.processBatch();
        ticks += 1;
        if (ticks >= 50) {
          ticks = 0;
          const claimed = await reclaimStaleStreamMessages(
            this.redis,
            MARKET_EVENTS_STREAM,
            MARKET_CONSUMER_GROUP,
            this.consumerName,
          );
          if (claimed.length > 0) {
            await this.processBatchResult([[MARKET_EVENTS_STREAM, claimed]]);
          }
        }
      } catch (error) {
        if (!this.running) break;
        if (isNoGroupError(error)) {
          this.logger.warn(
            'Market events stream/group missing after flush; recreating consumer group',
          );
          await ensureStreamConsumerGroup(
            this.redis,
            MARKET_EVENTS_STREAM,
            MARKET_CONSUMER_GROUP,
            '0',
          ).catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        this.logger.error('Error reading market events stream', error);
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  private async drainPending(): Promise<void> {
    const claimed = await reclaimStaleStreamMessages(
      this.redis,
      MARKET_EVENTS_STREAM,
      MARKET_CONSUMER_GROUP,
      this.consumerName,
    );
    if (claimed.length > 0) {
      await this.processBatchResult([[MARKET_EVENTS_STREAM, claimed]]);
    }

    while (this.running) {
      const result = (await this.getStreamReader().xreadgroup(
        'GROUP',
        MARKET_CONSUMER_GROUP,
        this.consumerName,
        'COUNT',
        '50',
        'STREAMS',
        MARKET_EVENTS_STREAM,
        '0', // pending messages only
      )) as RedisStreamReadResult;

      if (!result || !result[0]?.[1]?.length) break;

      await this.processBatchResult(result);
    }
  }

  private async processBatch(): Promise<void> {
    const result = (await this.getStreamReader().xreadgroup(
      'GROUP',
      MARKET_CONSUMER_GROUP,
      this.consumerName,
      'COUNT',
      '20',
      'BLOCK',
      '200',
      'STREAMS',
      MARKET_EVENTS_STREAM,
      '>',
    )) as RedisStreamReadResult;

    if (!result) return;
    await this.processBatchResult(result);
  }

  private async processBatchResult(
    result: RedisStreamReadResult,
  ): Promise<void> {
    if (!result) return;

    const ackIds: string[] = [];

    for (const [, messages] of result) {
      for (const [msgId, fieldArray] of messages) {
        ackIds.push(msgId);
        const fields: Record<string, string> = {};
        if (fieldArray) {
          for (let i = 0; i < fieldArray.length; i += 2) {
            fields[fieldArray[i]] = fieldArray[i + 1] ?? '';
          }
        }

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
