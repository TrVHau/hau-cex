import { Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import {
  buildOrderUpdatedPayload,
  buildWalletUpdatedPayload,
  MARKET_EVENTS_STREAM,
  ORDERBOOK_CACHE_PREFIX,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';

@Injectable()
export class MarketEventFanoutService {
  private readonly logger = new Logger(MarketEventFanoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  /** Updates cached orderbook snapshots and fans out public & private market stream events after commit. */
  async postProcessMarketEvent(
    messageType: string,
    tradingPairId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      const market = typeof payload.market === 'string' ? payload.market : '';
      if (messageType === 'OrderBookChanged') {
        await this.publishOrderBookSnapshot(tradingPairId, market, payload);
      } else if (messageType === 'TradeCreated') {
        await this.publishTradeCreatedEvent(tradingPairId, market, payload);
      }

      if (
        (messageType === 'OrderAmended' ||
          messageType === 'AmendOrderRejected' ||
          messageType === 'OrderCancelled' ||
          messageType === 'OrderRejected') &&
        typeof payload.orderId === 'string' &&
        payload.orderId.length > 0
      ) {
        await this.redis.del(`amend:inflight:${payload.orderId}`);
      }

      await this.publishPrivateEngineUpdates(messageType, payload);
    } catch (error) {
      this.logger.error('Failed to post-process market event', error);
    }
  }

  /** Emits OrderUpdated (including OCO paired leg) and WalletUpdated events to Redis market stream. */
  async publishPrivateEngineUpdates(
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

  private async publishOrderBookSnapshot(
    tradingPairId: string,
    market: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const incomingSeq = this.parseBigIntSafe(payload.bookSequence);
    if (incomingSeq === null) {
      this.logger.warn(
        `Malformed bookSequence in OrderBookChanged event for pair ${tradingPairId}: ${String(payload.bookSequence)}`,
      );
      return;
    }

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

    const pipeline = this.redis.pipeline();
    pipeline.set(
      `${ORDERBOOK_CACHE_PREFIX}seq:${tradingPairId}`,
      bookSequenceStr,
    );
    pipeline.set(`${ORDERBOOK_CACHE_PREFIX}${tradingPairId}`, jsonStr);
    if (market) {
      pipeline.set(`${ORDERBOOK_CACHE_PREFIX}${market.toUpperCase()}`, jsonStr);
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
  }

  private async publishTradeCreatedEvent(
    tradingPairId: string,
    market: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const tradeData = {
      symbol: market,
      tradeId: payload.tradeId,
      engineMatchId: payload.engineMatchId,
      price: payload.executionPrice,
      quantity: payload.executedQuantity,
      takerSide: payload.takerSide,
      matchedAt: payload.matchedAt,
    };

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
      JSON.stringify(tradeData),
    );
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
