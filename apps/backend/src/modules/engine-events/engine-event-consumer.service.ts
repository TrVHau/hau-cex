import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TradeSettlementService } from './trade-settlement.service';
import { OrderCancellationService } from './order-cancellation.service';
import {
  AmendOrderRejectedPayload,
  CancelOrderRejectedPayload,
  OrderAmendedPayload,
  OrderCancelledPayload,
  OrderRejectedPayload,
  OrderTriggeredPayload,
  OrderTriggerPendingPayload,
  TradeCreatedPayload,
} from './types';
import {
  buildOrderUpdatedPayload,
  buildWalletUpdatedPayload,
  closeBlockingStreamClient,
  ensureStreamConsumerGroup,
  getBlockingStreamClient,
  isNoGroupError,
  ENGINE_EVENTS_STREAM,
  MARKET_EVENTS_STREAM,
  ENGINE_EVENTS_CONSUMER_GROUP,
  ORDERBOOK_CACHE_PREFIX,
  reclaimStaleStreamMessages,
} from '../../common';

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
    private readonly orderCancellationService: OrderCancellationService,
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
    try {
      await ensureStreamConsumerGroup(
        this.redis,
        ENGINE_EVENTS_STREAM,
        CONSUMER_GROUP,
        '0',
      );
    } catch (error) {
      this.logger.error('Failed to create consumer group', error);
      return;
    }

    // Drain any unacknowledged events in PEL before listening for new events
    try {
      await this.drainPending();
    } catch (error) {
      this.logger.error('Failed to drain pending engine events', error);
    }

    let ticks = 0;
    while (this.running) {
      try {
        await this.processBatch();
        ticks += 1;
        if (ticks >= 50) {
          ticks = 0;
          await this.drainPending();
        }
      } catch (error) {
        if (!this.running) break;
        if (isNoGroupError(error)) {
          this.logger.warn(
            'Engine events stream/group missing; recreating consumer group',
          );
          await ensureStreamConsumerGroup(
            this.redis,
            ENGINE_EVENTS_STREAM,
            CONSUMER_GROUP,
            '0',
          ).catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        this.logger.error('Engine event consumer error', error);
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  private async drainPending(): Promise<void> {
    const claimed = await reclaimStaleStreamMessages(
      this.redis,
      ENGINE_EVENTS_STREAM,
      CONSUMER_GROUP,
      CONSUMER_NAME,
    );
    for (const [msgId, fieldArray] of claimed) {
      try {
        await this.handleMessage(msgId, this.parseFieldArray(fieldArray));
      } catch (err) {
        this.logger.error(
          `Error processing reclaimed engine event ${msgId}`,
          err,
        );
      }
    }

    while (this.running) {
      const result = (await this.getStreamReader().xreadgroup(
        'GROUP',
        CONSUMER_GROUP,
        CONSUMER_NAME,
        'COUNT',
        '10',
        'STREAMS',
        ENGINE_EVENTS_STREAM,
        '0',
      )) as [string, [string, string[]][]][] | null;

      if (
        !result ||
        result.length === 0 ||
        !result[0][1] ||
        result[0][1].length === 0
      ) {
        break;
      }

      let processedInPass = 0;
      for (const [, messages] of result) {
        for (const [msgId, fieldArray] of messages) {
          try {
            await this.handleMessage(msgId, this.parseFieldArray(fieldArray));
            processedInPass += 1;
          } catch (err) {
            this.logger.error(`Failed pending engine event ${msgId}`, err);
          }
        }
      }
      if (processedInPass === 0) break;
    }
  }

  private async processBatch(): Promise<void> {
    const result = (await this.getStreamReader().xreadgroup(
      'GROUP',
      CONSUMER_GROUP,
      CONSUMER_NAME,
      'COUNT',
      '10',
      'BLOCK',
      '200',
      'STREAMS',
      ENGINE_EVENTS_STREAM,
      '>',
    )) as [string, [string, string[]][]][] | null;

    if (!result) return;

    for (const [, messages] of result) {
      for (const [msgId, fieldArray] of messages) {
        try {
          await this.handleMessage(msgId, this.parseFieldArray(fieldArray));
        } catch (err) {
          this.logger.error(`Error handling engine event ${msgId}`, err);
        }
      }
    }
  }

  private parseFieldArray(fieldArray: string[]): Record<string, string> {
    const fields: Record<string, string> = {};
    if (fieldArray) {
      for (let i = 0; i < fieldArray.length; i += 2) {
        fields[fieldArray[i]] = fieldArray[i + 1] ?? '';
      }
    }
    return fields;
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

    // Post-commit: Cache orderbook and publish to stream:market:events for WebSocket fanout
    const tradingPairId =
      (payload.tradingPairId as string | undefined) || fields.partitionKey;
    await this.postProcessMarketEvent(messageType, tradingPairId, payload);

    await this.ack(msgId);
  }

  private async postProcessMarketEvent(
    messageType: string,
    tradingPairId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      const market = typeof payload.market === 'string' ? payload.market : '';
      if (messageType === 'OrderBookChanged') {
        const incomingSeq = this.parseBigIntSafe(payload.bookSequence);
        if (incomingSeq === null) {
          this.logger.warn(
            `Malformed bookSequence in OrderBookChanged event for pair ${tradingPairId}: ${String(payload.bookSequence)}`,
          );
          return;
        }

        // Stale snapshot guard: check lightweight integer key instead of pulling full JSON orderbook
        const cachedSeqStr = await this.redis.get(
          `${ORDERBOOK_CACHE_PREFIX}seq:${tradingPairId}`,
        );
        if (cachedSeqStr !== null) {
          const cachedSeq = this.parseBigIntSafe(cachedSeqStr);
          if (cachedSeq !== null && incomingSeq <= cachedSeq) {
            this.logger.debug(
              `Skipping stale OrderBookChanged event for ${tradingPairId}: incoming seq ${incomingSeq} <= cached ${cachedSeq}`,
            );
            return;
          }
        }

        const bookSequenceStr = incomingSeq.toString();
        const orderbookData = {
          symbol: market,
          tradingPairId,
          bookSequence: bookSequenceStr,
          bids: payload.bids ?? [],
          asks: payload.asks ?? [],
          changedAt: payload.changedAt ?? new Date().toISOString(),
        };

        const jsonStr = JSON.stringify(orderbookData);

        // Redis Pipeline: batch all writes into a single network roundtrip
        const pipeline = this.redis.pipeline();
        pipeline.set(
          `${ORDERBOOK_CACHE_PREFIX}seq:${tradingPairId}`,
          bookSequenceStr,
        );
        pipeline.set(`${ORDERBOOK_CACHE_PREFIX}${tradingPairId}`, jsonStr);
        if (market) {
          pipeline.set(
            `${ORDERBOOK_CACHE_PREFIX}${market.toUpperCase()}`,
            jsonStr,
          );
        }
        pipeline.xadd(
          MARKET_EVENTS_STREAM,
          '*',
          'messageType',
          'orderbook.update',
          'market',
          market.toUpperCase(),
          'tradingPairId',
          tradingPairId,
          'payload',
          jsonStr,
        );

        await pipeline.exec();
      } else if (messageType === 'TradeCreated') {
        const tradeData = {
          symbol: market,
          tradeId: payload.tradeId,
          engineMatchId: payload.engineMatchId,
          price: payload.executionPrice,
          quantity: payload.executedQuantity,
          takerSide: payload.takerSide,
          matchedAt: payload.matchedAt,
        };

        const jsonStr = JSON.stringify(tradeData);
        await this.redis.xadd(
          MARKET_EVENTS_STREAM,
          '*',
          'messageType',
          'trade.created',
          'market',
          market.toUpperCase(),
          'tradingPairId',
          tradingPairId,
          'payload',
          jsonStr,
        );
      }

      await this.publishPrivateEngineUpdates(messageType, payload);
    } catch (error) {
      this.logger.error('Failed to post-process market event', error);
    }
  }

  private extractPrivateUpdateTarget(
    messageType: string,
    payload: Record<string, unknown>,
  ): { orderIds: string[]; emitWallets: boolean } {
    switch (messageType) {
      case 'TradeCreated':
        return {
          orderIds: [
            payload.buyOrderId as string,
            payload.sellOrderId as string,
          ].filter(Boolean),
          emitWallets: true,
        };
      case 'OrderOpened':
      case 'OrderTriggerPending':
      case 'OrderTriggered':
      case 'CancelOrderRejected':
        return {
          orderIds: [payload.orderId as string].filter(Boolean),
          emitWallets: false,
        };
      case 'OrderAmended':
      case 'AmendOrderRejected':
      case 'OrderCancelled':
      case 'OrderRejected':
        return {
          orderIds: [payload.orderId as string].filter(Boolean),
          emitWallets: true,
        };
      default:
        return { orderIds: [], emitWallets: false };
    }
  }

  private async publishPrivateEngineUpdates(
    messageType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const { orderIds, emitWallets } = this.extractPrivateUpdateTarget(
      messageType,
      payload,
    );
    const uniqueOrderIds = Array.from(new Set(orderIds));
    if (uniqueOrderIds.length === 0) return;

    const orders = await this.prisma.order.findMany({
      where: { id: { in: uniqueOrderIds } },
      include: {
        tradingPair: {
          select: { symbol: true, baseAssetId: true, quoteAssetId: true },
        },
      },
    });
    if (orders.length === 0) return;

    const linkedIds = Array.from(
      new Set(
        orders
          .filter((o) => Boolean(o.ocoGroupId) && Boolean(o.linkedOrderId))
          .map((o) => o.linkedOrderId as string)
          .filter((id) => !uniqueOrderIds.includes(id)),
      ),
    );
    const linkedOrders =
      linkedIds.length > 0
        ? await this.prisma.order.findMany({
            where: { id: { in: linkedIds } },
            include: {
              tradingPair: {
                select: { symbol: true, baseAssetId: true, quoteAssetId: true },
              },
            },
          })
        : [];
    const allOrdersToEmit = [...orders, ...linkedOrders];

    const pipeline = this.redis.pipeline();
    for (const order of allOrdersToEmit) {
      pipeline.xadd(
        MARKET_EVENTS_STREAM,
        '*',
        'messageType',
        'OrderUpdated',
        'partitionKey',
        order.userId,
        'payload',
        JSON.stringify(buildOrderUpdatedPayload(order)),
      );
    }

    if (emitWallets) {
      const userIds = Array.from(new Set(orders.map((o) => o.userId)));
      const assetIds = Array.from(
        new Set(
          orders.flatMap((o) => [
            o.tradingPair.baseAssetId,
            o.tradingPair.quoteAssetId,
          ]),
        ),
      );
      const wallets = await this.prisma.wallet.findMany({
        where: {
          userId: { in: userIds },
          assetId: { in: assetIds },
        },
        include: { asset: { select: { symbol: true } } },
      });
      for (const w of wallets) {
        pipeline.xadd(
          MARKET_EVENTS_STREAM,
          '*',
          'messageType',
          'WalletUpdated',
          'partitionKey',
          w.userId,
          'payload',
          JSON.stringify(buildWalletUpdatedPayload(w)),
        );
      }
    }

    await pipeline.exec();
  }

  private async dispatch(
    messageType: string,
    tradingPairId: string,
    messageId: string,
    payload: Record<string, unknown>,
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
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
        await this.orderCancellationService.handleOrderTriggerPending(
          payload as unknown as OrderTriggerPendingPayload,
          tx,
        );
        break;

      case 'OrderTriggered':
        await this.orderCancellationService.handleOrderTriggered(
          payload as unknown as OrderTriggeredPayload,
          tx,
        );
        break;

      case 'OrderAmended':
        await this.orderCancellationService.handleOrderAmended(
          payload as unknown as OrderAmendedPayload,
          tx,
        );
        break;

      case 'AmendOrderRejected':
        await this.orderCancellationService.handleAmendOrderRejected(
          payload as unknown as AmendOrderRejectedPayload,
          tx,
        );
        break;

      case 'OrderRejected':
        await this.orderCancellationService.handleOrderRejected(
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
        await this.orderCancellationService.handleOrderCancelled(
          payload as unknown as OrderCancelledPayload,
          tx,
        );
        break;

      case 'CancelOrderRejected':
        await this.orderCancellationService.handleCancelOrderRejected(
          payload as unknown as CancelOrderRejectedPayload,
          tx,
        );
        break;

      case 'OrderBookChanged':
        // Handled in postProcessMarketEvent after transaction commit
        break;

      default:
        this.logger.warn(`Unknown engine event type: ${messageType}`);
    }
  }

  private async ack(msgId: string): Promise<void> {
    await this.redis.xack(ENGINE_EVENTS_STREAM, CONSUMER_GROUP, msgId);
  }

  private parseBigIntSafe(val: unknown): bigint | null {
    if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 0) {
      return BigInt(val);
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d+$/.test(trimmed)) {
        try {
          return BigInt(trimmed);
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}
