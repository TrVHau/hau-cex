import { v7 as uuidv7 } from 'uuid';
import { Prisma } from '../../generated/prisma';
import { MARKET_EVENTS_STREAM } from '../constants';
import { PrismaTx } from '../types';
import { formatDecimal } from './decimal.helper';

export type PrivateOutboxMessageType =
  'DepositUpdated' | 'OrderUpdated' | 'WalletUpdated' | 'WithdrawalUpdated';

export interface PrivateOutboxParams {
  messageType: PrivateOutboxMessageType;
  userId: string;
  correlationId: string;
  payload: Record<string, unknown>;
}

export async function enqueuePrivateOutboxEvent(
  tx: PrismaTx,
  params: PrivateOutboxParams,
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      messageId: uuidv7(),
      version: 1,
      correlationId: params.correlationId,
      streamName: MARKET_EVENTS_STREAM,
      messageType: params.messageType,
      partitionKey: params.userId,
      occurredAt: new Date(),
      payload: params.payload as Prisma.InputJsonValue,
    },
  });
}

export type OrderSnapshotInput = {
  id: string;
  side: string;
  type: string;
  timeInForce: string;
  status: string;
  price: Prisma.Decimal | null;
  stopPrice: Prisma.Decimal | null;
  ocoGroupId?: string | null;
  linkedOrderId?: string | null;
  callbackRate?: Prisma.Decimal | null;
  activationPrice?: Prisma.Decimal | null;
  trailingExtremePrice?: Prisma.Decimal | null;
  quantity: Prisma.Decimal;
  filledQuantity: Prisma.Decimal;
  remainingQuantity: Prisma.Decimal;
  tradingPair: { symbol: string };
};

export function buildOrderSnapshotFields(order: OrderSnapshotInput) {
  return {
    orderId: order.id,
    symbol: order.tradingPair.symbol,
    side: order.side,
    type: order.type,
    timeInForce: order.timeInForce,
    status: order.status,
    price: formatDecimal(order.price),
    stopPrice: formatDecimal(order.stopPrice),
    ocoGroupId: order.ocoGroupId ?? null,
    linkedOrderId: order.linkedOrderId ?? null,
    callbackRate: formatDecimal(order.callbackRate ?? null),
    activationPrice: formatDecimal(order.activationPrice ?? null),
    trailingExtremePrice: formatDecimal(order.trailingExtremePrice ?? null),
    quantity: formatDecimal(order.quantity),
    filledQuantity: formatDecimal(order.filledQuantity),
    remainingQuantity: formatDecimal(order.remainingQuantity),
  };
}

export function buildOrderUpdatedPayload(
  order: OrderSnapshotInput & { userId: string; updatedAt: Date },
): Record<string, unknown> {
  return {
    ...buildOrderSnapshotFields(order),
    userId: order.userId,
    updatedAt: order.updatedAt.toISOString(),
  };
}

export function buildWalletUpdatedPayload(wallet: {
  userId: string;
  assetId: string;
  availableBalance: Prisma.Decimal;
  lockedBalance: Prisma.Decimal;
  updatedAt: Date;
  asset: { symbol: string };
}): Record<string, unknown> {
  const totalBalance = wallet.availableBalance.plus(wallet.lockedBalance);
  return {
    userId: wallet.userId,
    assetId: wallet.assetId,
    assetSymbol: wallet.asset.symbol,
    availableBalance: formatDecimal(wallet.availableBalance),
    lockedBalance: formatDecimal(wallet.lockedBalance),
    totalBalance: formatDecimal(totalBalance),
    updatedAt: wallet.updatedAt.toISOString(),
  };
}

export function buildWithdrawalUpdatedPayload(w: {
  id: string;
  userId: string;
  assetId: string;
  amount: Prisma.Decimal;
  fee: Prisma.Decimal;
  status: string;
  txHash: string | null;
  failureReason: string | null;
  updatedAt?: Date;
  asset: { symbol: string };
}): Record<string, unknown> {
  return {
    withdrawalId: w.id,
    userId: w.userId,
    assetId: w.assetId,
    assetSymbol: w.asset.symbol,
    amount: formatDecimal(w.amount),
    netAmount: formatDecimal(w.amount.minus(w.fee)),
    status: w.status,
    txHash: w.txHash,
    failureReason: w.failureReason,
    updatedAt: (w.updatedAt ?? new Date()).toISOString(),
  };
}

export async function enqueueWithdrawalUpdatedEvent(
  tx: PrismaTx,
  withdrawal: Parameters<typeof buildWithdrawalUpdatedPayload>[0],
  correlationId = withdrawal.id,
): Promise<void> {
  await enqueuePrivateOutboxEvent(tx, {
    messageType: 'WithdrawalUpdated',
    userId: withdrawal.userId,
    correlationId,
    payload: buildWithdrawalUpdatedPayload(withdrawal),
  });
}

export async function enqueueWalletSnapshotById(
  tx: PrismaTx,
  walletId: string,
): Promise<void> {
  const wallet = await tx.wallet.findUnique({
    where: { id: walletId },
    include: { asset: { select: { symbol: true } } },
  });
  if (!wallet) return;

  await enqueuePrivateOutboxEvent(tx, {
    messageType: 'WalletUpdated',
    userId: wallet.userId,
    correlationId: wallet.id,
    payload: buildWalletUpdatedPayload(wallet),
  });
}
