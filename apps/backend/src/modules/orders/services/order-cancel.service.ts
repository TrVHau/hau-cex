import { Injectable, Logger } from '@nestjs/common';
import { OrderStatus } from '../../../generated/prisma';
import {
  enqueueEngineCommandOutboxEvent,
  OrderNotCancellableException,
  OrderNotFoundException,
  PrismaTx,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import type { CancelAllOrdersResult, CancelOrderRow } from '../types';

const CANCELLABLE_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.TRIGGER_PENDING,
  OrderStatus.OPEN,
  OrderStatus.PARTIALLY_FILLED,
];

@Injectable()
export class OrderCancelService {
  private readonly logger = new Logger(OrderCancelService.name);

  constructor(private readonly prismaService: PrismaService) {}

  /** Marks an active order as CANCEL_PENDING and emits a CancelOrder engine command. */
  async cancelOrder(userId: string, orderId: string) {
    return this.prismaService.$transaction(async (tx: PrismaTx) => {
      const rows = await tx.$queryRaw<CancelOrderRow[]>`
        SELECT o.id, o.user_id, o.status, o.trading_pair_id,
               tp.symbol as market
        FROM orders o
        JOIN trading_pairs tp ON tp.id = o.trading_pair_id
        WHERE o.id = ${orderId}::uuid
        FOR UPDATE OF o
      `;

      const order = rows[0];
      if (!order || order.user_id !== userId) {
        throw new OrderNotFoundException();
      }

      const statusUpper = order.status.toUpperCase() as OrderStatus;
      if (!CANCELLABLE_STATUSES.includes(statusUpper)) {
        throw new OrderNotCancellableException();
      }

      await tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.CANCEL_PENDING },
      });

      await this.enqueueCancelOrderCommand(
        tx,
        order.trading_pair_id,
        order.market,
        orderId,
        userId,
      );
      return { orderId, status: OrderStatus.CANCEL_PENDING };
    });
  }

  /** Marks all active orders for a user (optionally scoped by symbol) as CANCEL_PENDING. */
  async cancelAllOrders(
    userId: string,
    symbol?: string,
  ): Promise<CancelAllOrdersResult> {
    const normalizedSymbol = symbol?.trim().toUpperCase();

    return this.prismaService.$transaction(
      async (tx: PrismaTx) => {
        const rows = normalizedSymbol
          ? await tx.$queryRaw<CancelOrderRow[]>`
              SELECT o.id, o.user_id, o.status, o.trading_pair_id, o.oco_group_id, tp.symbol as market
              FROM orders o
              JOIN trading_pairs tp ON tp.id = o.trading_pair_id
              WHERE o.user_id = ${userId}::uuid
                AND tp.symbol = ${normalizedSymbol}
                AND o.status IN ('PENDING', 'TRIGGER_PENDING', 'OPEN', 'PARTIALLY_FILLED')
              ORDER BY o.trading_pair_id ASC, o.id ASC
              FOR UPDATE OF o
            `
          : await tx.$queryRaw<CancelOrderRow[]>`
              SELECT o.id, o.user_id, o.status, o.trading_pair_id, o.oco_group_id, tp.symbol as market
              FROM orders o
              JOIN trading_pairs tp ON tp.id = o.trading_pair_id
              WHERE o.user_id = ${userId}::uuid
                AND o.status IN ('PENDING', 'TRIGGER_PENDING', 'OPEN', 'PARTIALLY_FILLED')
              ORDER BY o.trading_pair_id ASC, o.id ASC
              FOR UPDATE OF o
            `;

        if (rows.length === 0) {
          return { cancelledCount: 0, orderIds: [] };
        }

        const orderIds = rows.map((r) => r.id);

        await tx.order.updateMany({
          where: { id: { in: orderIds } },
          data: { status: OrderStatus.CANCEL_PENDING },
        });

        for (const row of rows) {
          await this.enqueueCancelOrderCommand(
            tx,
            row.trading_pair_id,
            row.market,
            row.id,
            userId,
          );
        }

        this.logger.log(
          `Queued CancelAll (${rows.length} order(s)) for user ${userId}${normalizedSymbol ? ` symbol=${normalizedSymbol}` : ''}`,
        );

        return { cancelledCount: rows.length, orderIds };
      },
      { timeout: 15_000 },
    );
  }

  private async enqueueCancelOrderCommand(
    tx: PrismaTx,
    tradingPairId: string,
    market: string,
    orderId: string,
    userId: string,
  ): Promise<void> {
    await enqueueEngineCommandOutboxEvent(tx, {
      messageType: 'CancelOrder',
      tradingPairId,
      payload: {
        tradingPairId,
        market,
        orderId,
        userId,
        requestedBy: 'USER',
        requestedAt: new Date().toISOString(),
      },
    });
  }
}
