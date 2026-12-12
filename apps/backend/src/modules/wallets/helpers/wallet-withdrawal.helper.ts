import {
  LedgerEntryType,
  NotificationType,
  Prisma,
  WithdrawalStatus,
} from '../../../generated/prisma';
import {
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  findOrCreateTreasuryWallet,
  findWalletByAssetIdOrThrow,
  formatDecimal,
  type PrismaTx,
  ReferenceType,
} from '../../../common';
import type { WalletBalanceService } from '../services/wallet-balance.service';
import type { WithdrawalWithUserAndAsset } from './wallet-asset.helper';
import { v7 as uuidv7 } from 'uuid';

/** Refunds a user's wallet and closes a withdrawal in CANCELLED or FAILED terminal status. */
export async function refundAndCloseWithdrawalTx(
  tx: PrismaTx,
  walletBalanceService: WalletBalanceService,
  params: {
    withdrawalId: string;
    userId: string;
    assetId: string;
    amount: string | Prisma.Decimal;
    operationId: string;
    nextStatus:
      typeof WithdrawalStatus.CANCELLED | typeof WithdrawalStatus.FAILED;
    failureReason?: string;
    throwIfWalletMissing?: boolean;
    notificationTitle: (symbol: string) => string;
    notificationMessage: (
      symbol: string,
      refundAmount: Prisma.Decimal,
    ) => string;
  },
): Promise<WithdrawalWithUserAndAsset> {
  const {
    withdrawalId,
    userId,
    assetId,
    operationId,
    nextStatus,
    failureReason,
    throwIfWalletMissing = true,
  } = params;

  const wallet = throwIfWalletMissing
    ? await findWalletByAssetIdOrThrow(tx, userId, assetId)
    : await tx.wallet.findUnique({
        where: { userId_assetId: { userId, assetId } },
      });

  const refundAmount =
    params.amount instanceof Prisma.Decimal
      ? params.amount
      : new Prisma.Decimal(params.amount);

  if (wallet) {
    await walletBalanceService.creditAvailable(tx, {
      walletId: wallet.id,
      amount: refundAmount,
      entryType: LedgerEntryType.WITHDRAWAL,
      referenceType: ReferenceType.WITHDRAWAL,
      referenceId: withdrawalId,
      operationId,
    });
  }

  const saved = await tx.withdrawal.update({
    where: { id: withdrawalId },
    data: {
      status: nextStatus,
      ...(failureReason !== undefined ? { failureReason } : {}),
      processedAt: new Date(),
    },
    include: {
      user: { select: { email: true } },
      asset: { select: { symbol: true, contractAddress: true } },
    },
  });

  await tx.notification.create({
    data: {
      userId,
      type: NotificationType.WALLET,
      title: params.notificationTitle(saved.asset.symbol),
      message: params.notificationMessage(saved.asset.symbol, refundAmount),
    },
  });

  await enqueuePrivateOutboxEvent(tx, {
    messageType: 'WithdrawalUpdated',
    userId: saved.userId,
    correlationId: saved.id,
    payload: buildWithdrawalUpdatedPayload(saved),
  });

  if (wallet) {
    await enqueueWalletSnapshotById(tx, wallet.id);
  }

  return saved;
}

/** Completes a withdrawal, credits any retained fee to Treasury, and emits private notifications. */
export async function completeWithdrawalTx(
  tx: PrismaTx,
  walletBalanceService: WalletBalanceService,
  params: {
    withdrawalId: string;
    userId: string;
    txHash: string | null;
    approvedAt?: Date;
    notificationMessage: (saved: WithdrawalWithUserAndAsset) => string;
  },
): Promise<WithdrawalWithUserAndAsset> {
  const saved = await tx.withdrawal.update({
    where: { id: params.withdrawalId },
    data: {
      status: WithdrawalStatus.COMPLETED,
      txHash: params.txHash,
      ...(params.approvedAt ? { approvedAt: params.approvedAt } : {}),
      processedAt: new Date(),
    },
    include: {
      user: { select: { email: true } },
      asset: { select: { symbol: true, contractAddress: true } },
    },
  });

  if (saved.fee.greaterThan(0)) {
    const treasuryWallet = await findOrCreateTreasuryWallet(tx, saved.assetId);
    await walletBalanceService.creditAvailable(tx, {
      walletId: treasuryWallet.id,
      amount: saved.fee,
      entryType: LedgerEntryType.WITHDRAWAL_FEE,
      referenceType: ReferenceType.WITHDRAWAL,
      referenceId: saved.id,
      operationId: uuidv7(),
    });
  }

  await tx.notification.create({
    data: {
      userId: params.userId,
      type: NotificationType.WALLET,
      title: `Rút ${formatDecimal(saved.amount)} ${saved.asset.symbol} hoàn tất`,
      message: params.notificationMessage(saved),
    },
  });

  await enqueuePrivateOutboxEvent(tx, {
    messageType: 'WithdrawalUpdated',
    userId: saved.userId,
    correlationId: saved.id,
    payload: buildWithdrawalUpdatedPayload(saved),
  });

  return saved;
}
