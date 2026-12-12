import { Injectable, Logger } from '@nestjs/common';
import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx } from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import {
  isTerminalOrderStatus,
  lockOrderForUpdate,
  transferOcoLockOnTrigger,
  unlockOrderLockedAmount,
} from '../helpers';
import {
  CancelOrderRejectedPayload,
  OrderCancelledPayload,
  OrderRejectedPayload,
  OrderTriggeredPayload,
  OrderTriggerPendingPayload,
} from '../types';

@Injectable()
export class OrderLifecycleHandlerService {
  private readonly logger = new Logger(OrderLifecycleHandlerService.name);

  constructor(private readonly walletBalance: WalletBalanceService) {}

  /** Moves a conditional/trailing stop order into TRIGGER_PENDING once registered in engine. */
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

  /** Transitions a triggered conditional order to OPEN while preserving CANCEL_PENDING races. */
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

  /** Handles engine cancellation or OCO trigger-side collateral transfer. */
  async handleOrderCancelled(
    payload: OrderCancelledPayload,
    tx: PrismaTx,
  ): Promise<void> {
    if (payload.reasonCode === 'OCO_STOP_TRIGGERED') {
      await transferOcoLockOnTrigger(tx, this.logger, payload.orderId, () =>
        this.unlockAndCloseOrder(
          payload.orderId,
          OrderStatus.CANCELLED,
          tx,
          'OCO_STOP_TRIGGERED',
        ),
      );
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

  /** Rejects an unaccepted order and unlocks any remaining collateral. */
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

  /** Reverts CANCEL_PENDING status back to OPEN or PARTIALLY_FILLED when engine refuses cancel. */
  async handleCancelOrderRejected(
    payload: CancelOrderRejectedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await lockOrderForUpdate(tx, payload.orderId, {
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

  private async unlockAndCloseOrder(
    orderId: string,
    terminalStatus: OrderStatus,
    tx: PrismaTx,
    reasonCode?: string,
  ): Promise<void> {
    const order = await lockOrderForUpdate(tx, orderId, {
      id: true,
      userId: true,
      status: true,
      filledQuantity: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (isTerminalOrderStatus(order.status)) {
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
      await unlockOrderLockedAmount(tx, this.walletBalance, {
        userId: order.userId,
        lockedAssetId: order.lockedAssetId,
        orderId: order.id,
        amount: order.remainingLockedAmount,
      });
    }

    const suffix = reasonCode ? ` (reason: ${reasonCode})` : '';
    this.logger.log(
      `Order ${order.id} transitioned to ${terminalStatus}${suffix}, unlocked ${order.remainingLockedAmount.toString()}`,
    );
  }
}
