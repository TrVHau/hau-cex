import { Injectable, Logger } from '@nestjs/common';
import { OrderSide, OrderStatus, Prisma } from '../../generated/prisma';
import { WalletBalanceService } from '../wallets/wallet-balance.service';
import {
  AmendOrderRejectedPayload,
  CancelOrderRejectedPayload,
  OrderAmendedPayload,
  OrderCancelledPayload,
  OrderRejectedPayload,
  OrderTriggeredPayload,
  OrderTriggerPendingPayload,
} from './types';
import {
  enqueueEngineCommandOutboxEvent,
  InsufficientBalanceException,
  PrismaTx,
  ReferenceType,
} from '../../common';
import { v7 as uuidv7 } from 'uuid';

@Injectable()
export class OrderCancellationService {
  private readonly logger = new Logger(OrderCancellationService.name);

  constructor(private readonly walletBalance: WalletBalanceService) {}

  async handleOrderTriggerPending(
    payload: OrderTriggerPendingPayload,
    tx: PrismaTx,
  ): Promise<void> {
    await tx.order.updateMany({
      where: {
        id: payload.orderId,
        status: OrderStatus.PENDING,
      },
      data: {
        status: OrderStatus.TRIGGER_PENDING,
        ...(payload.trailingExtremePrice
          ? {
              ...(payload.stopPrice
                ? { stopPrice: new Prisma.Decimal(payload.stopPrice) }
                : {}),
              trailingExtremePrice: new Prisma.Decimal(
                payload.trailingExtremePrice,
              ),
            }
          : {}),
      },
    });
  }

  async handleOrderTriggered(
    payload: OrderTriggeredPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const existing = await tx.order.findUnique?.({
      where: { id: payload.orderId },
      select: { id: true, status: true },
    });
    const nextStatus =
      existing?.status === OrderStatus.CANCEL_PENDING
        ? OrderStatus.CANCEL_PENDING
        : OrderStatus.OPEN;

    await tx.order.updateMany({
      where: {
        id: payload.orderId,
        status: {
          in: [
            OrderStatus.PENDING,
            OrderStatus.TRIGGER_PENDING,
            OrderStatus.CANCEL_PENDING,
          ],
        },
      },
      data: {
        status: nextStatus,
        ...(payload.trailingExtremePrice
          ? {
              ...(payload.triggerPrice
                ? { stopPrice: new Prisma.Decimal(payload.triggerPrice) }
                : {}),
              trailingExtremePrice: new Prisma.Decimal(
                payload.trailingExtremePrice,
              ),
            }
          : {}),
        ...(payload.ocoGroupId && payload.synchronizedQuantity
          ? {
              remainingQuantity: new Prisma.Decimal(
                payload.synchronizedQuantity,
              ),
            }
          : {}),
      },
    });
  }

  async handleOrderCancelled(
    payload: OrderCancelledPayload,
    tx: PrismaTx,
  ): Promise<void> {
    if (payload.reasonCode === 'OCO_STOP_TRIGGERED') {
      await this.transferOcoLockOnTrigger(payload.orderId, tx);
      return;
    }
    const terminalStatus =
      payload.reasonCode === 'MARKET_BUDGET_SPENT'
        ? OrderStatus.FILLED
        : OrderStatus.CANCELLED;
    await this.unlockAndCloseOrder(
      payload.orderId,
      terminalStatus,
      tx,
      payload.reasonCode,
    );
  }

  private async transferOcoLockOnTrigger(
    limitOrderId: string,
    tx: PrismaTx,
  ): Promise<void> {
    const target = await tx.order.findUnique({
      where: { id: limitOrderId },
      select: { id: true, linkedOrderId: true },
    });
    if (!target?.linkedOrderId) {
      await this.unlockAndCloseOrder(
        limitOrderId,
        OrderStatus.CANCELLED,
        tx,
        'OCO_STOP_TRIGGERED',
      );
      return;
    }

    const idsToLock = [target.id, target.linkedOrderId].sort((a, b) =>
      a.localeCompare(b),
    );
    await tx.$queryRaw`
      SELECT id FROM orders
      WHERE id IN (${Prisma.join(idsToLock.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id ASC
      FOR UPDATE
    `;

    const limitOrder = await tx.order.findUniqueOrThrow({
      where: { id: limitOrderId },
      select: {
        id: true,
        status: true,
        remainingLockedAmount: true,
      },
    });
    if (
      limitOrder.status === OrderStatus.FILLED ||
      limitOrder.status === OrderStatus.CANCELLED ||
      limitOrder.status === OrderStatus.REJECTED
    ) {
      return;
    }

    const transferAmount = limitOrder.remainingLockedAmount;
    await tx.order.update({
      where: { id: limitOrder.id },
      data: {
        status: OrderStatus.CANCELLED,
        remainingLockedAmount: new Prisma.Decimal(0),
      },
    });

    if (transferAmount.greaterThan(0)) {
      await tx.order.update({
        where: { id: target.linkedOrderId },
        data: {
          lockedAmount: { increment: transferAmount },
          remainingLockedAmount: { increment: transferAmount },
        },
      });
    }

    this.logger.log(
      `OCO stop triggered: cancelled limit=${limitOrder.id} and transferred lock ${transferAmount.toString()} -> stop=${target.linkedOrderId}`,
    );
  }

  async handleOrderRejected(
    payload: OrderRejectedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    await this.unlockAndCloseOrder(
      payload.orderId,
      OrderStatus.REJECTED,
      tx,
      payload.reasonCode,
    );
  }

  private isTerminalStatus(status: OrderStatus): boolean {
    return (
      status === OrderStatus.FILLED ||
      status === OrderStatus.CANCELLED ||
      status === OrderStatus.REJECTED
    );
  }

  private async lockOrderForUpdate<TSelect extends Prisma.OrderSelect>(
    tx: PrismaTx,
    orderId: string,
    select: TSelect,
  ) {
    await tx.$queryRaw`
      SELECT id FROM orders
      WHERE id = ${orderId}::uuid
      FOR UPDATE
    `;
    return tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select,
    });
  }

  async handleOrderAmended(
    payload: OrderAmendedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await this.lockOrderForUpdate(tx, payload.orderId, {
      id: true,
      userId: true,
      side: true,
      status: true,
      lockedAmount: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (this.isTerminalStatus(order.status)) {
      this.logger.warn(
        `OrderAmended ignored for terminal order ${order.id} (status=${order.status})`,
      );
      return;
    }

    const newPrice = new Prisma.Decimal(payload.newPrice);
    const newQuantity = new Prisma.Decimal(payload.newQuantity);
    const newRemaining = new Prisma.Decimal(payload.newRemainingQuantity);
    const targetRemainingLock =
      order.side === OrderSide.BUY ? newPrice.mul(newRemaining) : newRemaining;

    const refund = order.remainingLockedAmount.minus(targetRemainingLock);
    let nextLockedAmount = order.lockedAmount;
    let nextRemainingLocked = order.remainingLockedAmount;
    let insufficientForShortfall = false;

    if (refund.greaterThan(0)) {
      await this.unlockOrderLockedAmount(
        tx,
        order.userId,
        order.lockedAssetId,
        order.id,
        refund,
      );
      nextRemainingLocked = targetRemainingLock;
      nextLockedAmount = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        order.lockedAmount.minus(refund),
      );
    } else if (refund.lessThan(0)) {
      const shortfall = refund.abs();
      const wallet = await this.findLockedWalletOrThrow(
        tx,
        order.userId,
        order.lockedAssetId,
      );
      try {
        await this.walletBalance.moveAvailableToLocked(tx, {
          walletId: wallet.id,
          amount: shortfall,
          operationId: uuidv7(),
          referenceType: ReferenceType.ORDER,
          referenceId: order.id,
        });
        nextRemainingLocked = targetRemainingLock;
        nextLockedAmount = order.lockedAmount.plus(shortfall);
      } catch (error) {
        if (!(error instanceof InsufficientBalanceException)) {
          throw error;
        }
        insufficientForShortfall = true;
        this.logger.error(
          `Insufficient available balance for order ${order.id} amend shortfall ${shortfall.toString()}; scheduling system cancel to avoid PEL stall`,
        );
      }
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        price: newPrice,
        quantity: newQuantity,
        remainingQuantity: newRemaining,
        lockedAmount: nextLockedAmount,
        remainingLockedAmount: nextRemainingLocked,
        ...(insufficientForShortfall
          ? { status: OrderStatus.CANCEL_PENDING }
          : {}),
      },
    });

    if (insufficientForShortfall) {
      await enqueueEngineCommandOutboxEvent(tx, {
        messageType: 'CancelOrder',
        tradingPairId: payload.tradingPairId,
        payload: {
          tradingPairId: payload.tradingPairId,
          market: payload.market,
          orderId: order.id,
          userId: order.userId,
          requestedBy: 'SYSTEM',
          requestedAt: new Date().toISOString(),
        },
      });
    }

    this.logger.log(
      `Order ${order.id} amended to price=${newPrice.toString()} qty=${newQuantity.toString()} remaining=${newRemaining.toString()}`,
    );
  }

  async handleAmendOrderRejected(
    payload: AmendOrderRejectedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await this.lockOrderForUpdate(tx, payload.orderId, {
      id: true,
      userId: true,
      status: true,
      lockedAmount: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (this.isTerminalStatus(order.status)) {
      this.logger.warn(
        `AmendOrderRejected ignored for terminal order ${order.id} (status=${order.status})`,
      );
      return;
    }

    const preLocked = new Prisma.Decimal(payload.preLockedDelta || '0');
    const refund = Prisma.Decimal.min(preLocked, order.remainingLockedAmount);
    if (refund.greaterThan(0)) {
      await tx.order.update({
        where: { id: order.id },
        data: {
          lockedAmount: Prisma.Decimal.max(
            new Prisma.Decimal(0),
            order.lockedAmount.minus(refund),
          ),
          remainingLockedAmount: { decrement: refund },
        },
      });
      await this.unlockOrderLockedAmount(
        tx,
        order.userId,
        order.lockedAssetId,
        order.id,
        refund,
      );
    }

    this.logger.warn(
      `AmendOrderRejected for order ${order.id} (reason=${payload.reasonCode}), refunded=${refund.toString()}`,
    );
  }

  private async unlockAndCloseOrder(
    orderId: string,
    terminalStatus: OrderStatus,
    tx: PrismaTx,
    reasonCode?: string,
  ): Promise<void> {
    const order = await this.lockOrderForUpdate(tx, orderId, {
      id: true,
      userId: true,
      status: true,
      filledQuantity: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (this.isTerminalStatus(order.status)) {
      this.logger.warn(
        `Order ${order.id} is already in terminal state ${order.status}, ignoring ${terminalStatus} event`,
      );
      return;
    }

    if (
      terminalStatus === OrderStatus.REJECTED &&
      order.filledQuantity.greaterThan(0)
    ) {
      this.logger.warn(
        `Order ${order.id} has filledQuantity=${order.filledQuantity.toString()}, skipping REJECTED transition`,
      );
      return;
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        status: terminalStatus,
        remainingLockedAmount: new Prisma.Decimal(0),
      },
    });

    if (order.remainingLockedAmount.greaterThan(0)) {
      await this.unlockOrderLockedAmount(
        tx,
        order.userId,
        order.lockedAssetId,
        order.id,
        order.remainingLockedAmount,
      );
    }

    const suffix = reasonCode ? ` (reason: ${reasonCode})` : '';
    this.logger.log(
      `Order ${order.id} transitioned to ${terminalStatus}${suffix}, unlocked ${order.remainingLockedAmount.toString()}`,
    );
  }

  private async findLockedWalletOrThrow(
    tx: PrismaTx,
    userId: string,
    assetId: string,
  ): Promise<{ id: string }> {
    return tx.wallet.findUniqueOrThrow({
      where: {
        userId_assetId: {
          userId,
          assetId,
        },
      },
      select: { id: true },
    });
  }

  private async unlockOrderLockedAmount(
    tx: PrismaTx,
    userId: string,
    lockedAssetId: string,
    orderId: string,
    amount: Prisma.Decimal,
  ): Promise<void> {
    const wallet = await this.findLockedWalletOrThrow(
      tx,
      userId,
      lockedAssetId,
    );

    await this.walletBalance.moveLockedToAvailable(tx, {
      walletId: wallet.id,
      amount,
      operationId: uuidv7(),
      referenceType: ReferenceType.ORDER,
      referenceId: orderId,
    });
  }

  async handleCancelOrderRejected(
    payload: CancelOrderRejectedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await this.lockOrderForUpdate(tx, payload.orderId, {
      id: true,
      status: true,
      filledQuantity: true,
    });

    if (order.status !== OrderStatus.CANCEL_PENDING) {
      this.logger.warn(
        `CancelOrderRejected for order ${payload.orderId} but status is ${order.status}, skipping`,
      );
      return;
    }

    const newStatus = order.filledQuantity.greaterThan(0)
      ? OrderStatus.PARTIALLY_FILLED
      : OrderStatus.OPEN;

    await tx.order.update({
      where: { id: order.id },
      data: { status: newStatus },
    });

    this.logger.log(
      `CancelOrderRejected for order ${order.id}: reverted to ${newStatus} (reason: ${payload.reasonCode})`,
    );
  }
}
