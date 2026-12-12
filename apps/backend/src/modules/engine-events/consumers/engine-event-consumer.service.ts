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
  closeBlockingStreamClient,
  ENGINE_EVENTS_CONSUMER_GROUP,
  ENGINE_EVENTS_STREAM,
  getBlockingStreamClient,
  parseStreamFieldArray,
  PrismaTx,
  runRedisStreamConsumer,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { MarketEventFanoutService } from '../services/market-event-fanout.service';
import { OrderAmendHandlerService } from '../services/order-amend-handler.service';
import { OrderLifecycleHandlerService } from '../services/order-lifecycle-handler.service';
import { TradeSettlementService } from '../services/trade-settlement.service';
import {
  AmendOrderRejectedPayload,
  CancelOrderRejectedPayload,
  OrderAmendedPayload,
  OrderCancelledPayload,
  OrderRejectedPayload,
  OrderTriggeredPayload,
  OrderTriggerPendingPayload,
  TradeCreatedPayload,
} from '../types';

const CONSUMER_GROUP = ENGINE_EVENTS_CONSUMER_GROUP;
const CONSUMER_NAME = `backend-${hostname()}-${process.pid}`;

@Injectable()
export class EngineEventConsumerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(EngineEventConsumerService.name);
  private running = false;
  private streamReader?: Redis;

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly tradeSettlementService: TradeSettlementService,
    private readonly orderLifecycleHandler: OrderLifecycleHandlerService,
    private readonly orderAmendHandler: OrderAmendHandlerService,
    private readonly marketEventFanout: MarketEventFanoutService,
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
    void this.consumeLoop();
  }

  onApplicationShutdown(): void {
    this.running = false;
    closeBlockingStreamClient(this.streamReader, this.redis);
  }

  private async consumeLoop(): Promise<void> {
    await runRedisStreamConsumer({
      baseRedis: this.redis,
      getStreamReader: () => this.getStreamReader(),
      stream: ENGINE_EVENTS_STREAM,
      group: CONSUMER_GROUP,
      consumer: CONSUMER_NAME,
      logger: this.logger,
      isRunning: () => this.running,
      pendingCount: 10,
      batchCount: 10,
      blockMs: 200,
      idleTickDelayMs: 50,
      reclaimEveryTicks: 50,
      drainFullPelOnReclaim: true,
      onBatch: async (entries) => {
        for (const [msgId, fieldArray] of entries) {
          try {
            await this.handleMessage(msgId, parseStreamFieldArray(fieldArray));
          } catch (err) {
            this.logger.error(`Error handling engine event ${msgId}`, err);
          }
        }
      },
    });
  }

  private async handleMessage(
    msgId: string,
    fields: Record<string, string>,
  ): Promise<void> {
    const messageId = fields.messageId;
    const messageType = fields.messageType;

    // Guard against malformed payload — ACK to prevent infinite PEL loop
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(fields.payload ?? '{}') as Record<string, unknown>;
    } catch {
      this.logger.error(
        `Malformed JSON payload for msg ${msgId} (type=${messageType}), acknowledging to prevent loop`,
      );
      await this.ack(msgId);
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.processedEvent.findUnique({
        where: {
          consumerName_messageId: {
            consumerName: CONSUMER_NAME,
            messageId,
          },
        },
      });

      if (existing) return;

      // Use || (not ??) so empty string also falls back to partitionKey
      const tradingPairId =
        (payload.tradingPairId as string | undefined) || fields.partitionKey;
      await this.dispatch(messageType, tradingPairId, messageId, payload, tx);

      await tx.processedEvent.create({
        data: {
          consumerName: CONSUMER_NAME,
          messageId,
          messageType,
          payloadHash: JSON.stringify(payload),
          result: 'PROCESSED',
        },
      });
    });

    const tradingPairId =
      (payload.tradingPairId as string | undefined) || fields.partitionKey;
    await this.marketEventFanout.postProcessMarketEvent(
      messageType,
      tradingPairId,
      payload,
    );

    await this.ack(msgId);
  }

  private async dispatch(
    messageType: string,
    tradingPairId: string,
    messageId: string,
    payload: Record<string, unknown>,
    tx: PrismaTx,
  ): Promise<void> {
    switch (messageType) {
      case 'MarketOpened':
        await tx.tradingPair.updateMany({
          where: { id: tradingPairId },
          data: { status: 'READY' },
        });
        break;

      case 'MarketSuspended':
        await tx.tradingPair.updateMany({
          where: { id: tradingPairId, status: { not: 'SUSPENDED' } },
          data: { status: 'SUSPENDED' },
        });
        break;

      case 'OrderOpened':
        await tx.order.updateMany({
          where: {
            id: payload.orderId as string,
            status: { in: ['PENDING', 'TRIGGER_PENDING'] },
          },
          data: { status: 'OPEN' },
        });
        break;

      case 'OrderTriggerPending':
        await this.orderLifecycleHandler.handleOrderTriggerPending(
          payload as unknown as OrderTriggerPendingPayload,
          tx,
        );
        break;

      case 'OrderTriggered':
        await this.orderLifecycleHandler.handleOrderTriggered(
          payload as unknown as OrderTriggeredPayload,
          tx,
        );
        break;

      case 'OrderAmended':
        await this.orderAmendHandler.handleOrderAmended(
          payload as unknown as OrderAmendedPayload,
          tx,
        );
        break;

      case 'AmendOrderRejected':
        await this.orderAmendHandler.handleAmendOrderRejected(
          payload as unknown as AmendOrderRejectedPayload,
          tx,
        );
        break;

      case 'OrderRejected':
        await this.orderLifecycleHandler.handleOrderRejected(
          payload as unknown as OrderRejectedPayload,
          tx,
        );
        break;

      case 'EngineFailed':
        await tx.tradingPair.updateMany({
          where: { id: tradingPairId },
          data: { status: 'SUSPENDED' },
        });
        break;

      case 'TradeCreated':
        await this.tradeSettlementService.settleTrade(
          payload as unknown as TradeCreatedPayload,
          messageId,
          tx,
        );
        break;

      case 'OrderCancelled':
        await this.orderLifecycleHandler.handleOrderCancelled(
          payload as unknown as OrderCancelledPayload,
          tx,
        );
        break;

      case 'CancelOrderRejected':
        await this.orderLifecycleHandler.handleCancelOrderRejected(
          payload as unknown as CancelOrderRejectedPayload,
          tx,
        );
        break;

      case 'OrderBookChanged':
        break;

      default:
        this.logger.warn(`Unknown engine event type: ${messageType}`);
    }
  }

  private async ack(msgId: string): Promise<void> {
    await this.redis.xack(ENGINE_EVENTS_STREAM, CONSUMER_GROUP, msgId);
  }
}
