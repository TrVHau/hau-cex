import { BadRequestException } from '@nestjs/common';
import {
  type Asset,
  AssetStatus,
  LedgerEntryType,
  NotificationType,
  Prisma,
  WithdrawalStatus,
} from '../../generated/prisma';
import {
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  findOrCreateTreasuryWallet,
  findWalletByAssetIdOrThrow,
  formatDecimal,
  InvalidAmountException,
  type PrismaTx,
  ReferenceType,
} from '../../common';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { WalletBalanceService } from './wallet-balance.service';
import { v7 as uuidv7 } from 'uuid';

export type WithdrawalWithAsset = Prisma.WithdrawalGetPayload<{
  include: { asset: { select: { symbol: true } } };
}>;

export type WithdrawalWithUserAndAsset = Prisma.WithdrawalGetPayload<{
  include: {
    user: { select: { email: true } };
    asset: { select: { symbol: true; contractAddress: true } };
  };
}>;

export async function validateActiveAssetAmount(
  prisma: PrismaService,
  rawSymbol: string,
  rawAmount: string,
  options: {
    actionLabel: string;
    requireWithdrawalEnabled?: boolean;
  },
): Promise<{ symbol: string; amount: Prisma.Decimal; asset: Asset }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const amount = new Prisma.Decimal(rawAmount);
  if (amount.lessThanOrEqualTo(0)) {
    throw new InvalidAmountException();
  }

  const asset = await prisma.asset.findUnique({ where: { symbol } });
  if (
    !asset ||
    asset.status !== AssetStatus.ACTIVE ||
    (options.requireWithdrawalEnabled && !asset.withdrawalEnabled)
  ) {
    throw new BadRequestException(
      `Asset ${symbol} is not available for ${options.actionLabel}`,
    );
  }
  if (amount.decimalPlaces() > asset.decimals) {
    throw new BadRequestException(
      `Amount exceeds max ${asset.decimals} decimals for ${symbol}`,
    );
  }

  return { symbol, amount, asset };
}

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

export function formatWithdrawalBase(w: WithdrawalWithAsset) {
  return {
    id: w.id,
    assetSymbol: w.asset.symbol,
    toAddress: w.toAddress,
    amount: formatDecimal(w.amount),
    fee: formatDecimal(w.fee),
    netAmount: formatDecimal(w.amount.minus(w.fee)),
    status: w.status,
    txHash: w.txHash,
    failureReason: w.failureReason,
    processedAt: w.processedAt?.toISOString() ?? null,
    createdAt: w.createdAt.toISOString(),
  };
}
