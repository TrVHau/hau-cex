import { v7 as uuidv7 } from 'uuid';
import { Prisma, TradingPair } from '../../generated/prisma';
import { ENGINE_COMMANDS_STREAM } from '../constants';
import { PrismaTx } from '../types';
import { nextCommandSequence } from './sequence.helper';

export interface EngineCommandOutboxParams {
  messageType:
    | 'OpenMarket'
    | 'SuspendMarket'
    | 'PlaceOrder'
    | 'PlaceOco'
    | 'CancelOrder'
    | 'AmendOrder';
  tradingPairId: string;
  correlationId?: string;
  commandSequence?: bigint;
  payload: Record<string, unknown>;
}

export async function enqueueEngineCommandOutboxEvent(
  tx: PrismaTx,
  params: EngineCommandOutboxParams,
): Promise<bigint> {
  const commandSequence =
    params.commandSequence ??
    (await nextCommandSequence(tx, params.tradingPairId));

  await tx.outboxEvent.create({
    data: {
      messageId: uuidv7(),
      version: 1,
      correlationId: params.correlationId ?? uuidv7(),
      streamName: ENGINE_COMMANDS_STREAM,
      messageType: params.messageType,
      partitionKey: params.tradingPairId,
      commandSequence,
      occurredAt: new Date(),
      payload: params.payload as Prisma.InputJsonValue,
    },
  });

  return commandSequence;
}

export async function findPendingOutboxCommand(
  tx: PrismaTx,
  tradingPairId: string,
  messageType: EngineCommandOutboxParams['messageType'],
): Promise<boolean> {
  const existing = await tx.outboxEvent.findFirst({
    where: { messageType, partitionKey: tradingPairId, status: 'PENDING' },
    select: { id: true },
  });
  return Boolean(existing);
}

export async function enqueueOpenMarketCommand(
  tx: PrismaTx,
  pair: TradingPair,
): Promise<bigint> {
  return enqueueEngineCommandOutboxEvent(tx, {
    messageType: 'OpenMarket',
    tradingPairId: pair.id,
    payload: {
      tradingPairId: pair.id,
      market: pair.symbol,
      baseAssetId: pair.baseAssetId,
      quoteAssetId: pair.quoteAssetId,
      pricePrecision: pair.pricePrecision,
      quantityPrecision: pair.quantityPrecision,
      tickSize: pair.tickSize.toFixed(18),
      stepSize: pair.stepSize.toFixed(18),
      minQuantity: pair.minQuantity.toFixed(18),
      minNotional: pair.minNotional.toFixed(18),
      openedAt: new Date().toISOString(),
    },
  });
}

export async function enqueueCancelOrderCommand(
  tx: PrismaTx,
  params: {
    tradingPairId: string;
    market: string;
    orderId: string;
    userId: string;
    requestedBy: string;
    correlationId?: string;
  },
): Promise<bigint> {
  return enqueueEngineCommandOutboxEvent(tx, {
    messageType: 'CancelOrder',
    tradingPairId: params.tradingPairId,
    correlationId: params.correlationId,
    payload: {
      tradingPairId: params.tradingPairId,
      market: params.market,
      orderId: params.orderId,
      userId: params.userId,
      requestedBy: params.requestedBy,
      requestedAt: new Date().toISOString(),
    },
  });
}
