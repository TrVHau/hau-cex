import type { Logger } from '@nestjs/common';
import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx } from '../../../common';
import { isTerminalOrderStatus } from './order-event-db.helper';

/**
 * Cancels the resting OCO LIMIT leg when its paired STOP_LIMIT leg triggers and
 * transfers remaining locked collateral directly without unlocking to available balance.
 */
export async function transferOcoLockOnTrigger(
  tx: PrismaTx,
  logger: Logger,
  limitOrderId: string,
  fallbackClose: () => Promise<void>,
): Promise<void> {
  const target = await tx.order.findUnique({
    where: { id: limitOrderId },
    select: { id: true, linkedOrderId: true },
  });
  if (!target?.linkedOrderId) {
    await fallbackClose();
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
  if (isTerminalOrderStatus(limitOrder.status)) {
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

  logger.log(
    `OCO stop triggered: cancelled limit=${limitOrder.id} and transferred lock ${transferAmount.toString()} -> stop=${target.linkedOrderId}`,
  );
}
