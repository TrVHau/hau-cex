import { Injectable, Logger } from '@nestjs/common';
import { OrderSide, OrderStatus, Prisma } from '../../../generated/prisma';
import {
  enqueueEngineCommandOutboxEvent,
  InsufficientBalanceException,
  PrismaTx,
  ReferenceType,
} from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import {
  findOrderWalletOrThrow,
  isTerminalOrderStatus,
  lockOrderForUpdate,
  unlockOrderLockedAmount,
} from '../helpers';
import { AmendOrderRejectedPayload, OrderAmendedPayload } from '../types';
import { v7 as uuidv7 } from 'uuid';

@Injectable()
export class OrderAmendHandlerService {
  private readonly logger = new Logger(OrderAmendHandlerService.name);

  constructor(private readonly walletBalance: WalletBalanceService) {}

  /** Applies OrderAmended price/quantity/collateral adjustments and handles shortfall races safely. */
  async handleOrderAmended(
    payload: OrderAmendedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await lockOrderForUpdate(tx, payload.orderId, {
      id: true,
      userId: true,
      side: true,
      status: true,
      lockedAmount: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (isTerminalOrderStatus(order.status)) {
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
      await unlockOrderLockedAmount(tx, this.walletBalance, {
        userId: order.userId,
        lockedAssetId: order.lockedAssetId,
        orderId: order.id,
        amount: refund,
      });
      nextRemainingLocked = targetRemainingLock;
      nextLockedAmount = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        order.lockedAmount.minus(refund),
      );
    } else if (refund.lessThan(0)) {
      const shortfall = refund.abs();
      const wallet = await findOrderWalletOrThrow(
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

  /** Refunds pre-locked collateral delta when the matching engine rejects an amend command. */
  async handleAmendOrderRejected(
    payload: AmendOrderRejectedPayload,
    tx: PrismaTx,
  ): Promise<void> {
    const order = await lockOrderForUpdate(tx, payload.orderId, {
      id: true,
      userId: true,
      status: true,
      lockedAmount: true,
      remainingLockedAmount: true,
      lockedAssetId: true,
    });

    if (isTerminalOrderStatus(order.status)) {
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
      await unlockOrderLockedAmount(tx, this.walletBalance, {
        userId: order.userId,
        lockedAssetId: order.lockedAssetId,
        orderId: order.id,
        amount: refund,
      });
    }

    this.logger.warn(
      `AmendOrderRejected for order ${order.id} (reason=${payload.reasonCode}), refunded=${refund.toString()}`,
    );
  }
}
