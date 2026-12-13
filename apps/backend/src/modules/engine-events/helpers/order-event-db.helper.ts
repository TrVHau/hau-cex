import { v7 as uuidv7 } from 'uuid';
import { OrderStatus, Prisma } from '../../../generated/prisma';
import {
  findWalletByAssetIdOrThrow,
  PrismaTx,
  ReferenceType,
} from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';

/** Returns true when an order has reached a terminal state (FILLED, CANCELLED, or REJECTED). */
export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return (
    status === OrderStatus.FILLED ||
    status === OrderStatus.CANCELLED ||
    status === OrderStatus.REJECTED
  );
}

/** Acquires a row-level PostgreSQL `FOR UPDATE` lock on an order and fetches selected columns. */
export async function lockOrderForUpdate<TSelect extends Prisma.OrderSelect>(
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

/** Moves locked collateral for an order back to available balance in the user's wallet. */
export async function unlockOrderLockedAmount(
  tx: PrismaTx,
  walletBalance: WalletBalanceService,
  params: {
    userId: string;
    lockedAssetId: string;
    orderId: string;
    amount: Prisma.Decimal;
  },
): Promise<void> {
  const wallet = await findWalletByAssetIdOrThrow(
    tx,
    params.userId,
    params.lockedAssetId,
  );
  await walletBalance.moveLockedToAvailable(tx, {
    walletId: wallet.id,
    amount: params.amount,
    operationId: uuidv7(),
    referenceType: ReferenceType.ORDER,
    referenceId: params.orderId,
  });
}
