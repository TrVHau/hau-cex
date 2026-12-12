import { WithdrawalStatus } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { completeWithdrawalTx, refundAndCloseWithdrawalTx } from '../helpers';
import { WalletBalanceService } from '../services/wallet-balance.service';
import { v7 as uuidv7 } from 'uuid';

/** Persists a broadcasted withdrawal txHash atomically before waiting for confirmation. */
export async function persistBroadcastTxHash(
  prisma: PrismaService,
  withdrawalId: string,
  txHash: string,
): Promise<void> {
  await prisma.withdrawal.updateMany({
    where: {
      id: withdrawalId,
      status: WithdrawalStatus.PROCESSING,
      txHash: null,
    },
    data: { txHash },
  });
}

/** Finalizes a PROCESSING withdrawal as COMPLETED after on-chain execution succeeds. */
export async function markWithdrawalCompleted(
  prisma: PrismaService,
  walletBalanceService: WalletBalanceService,
  withdrawalId: string,
  txHash: string | null,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        userId: string;
        status: WithdrawalStatus;
      }>
    >`
      SELECT id, user_id as "userId", status
      FROM withdrawals
      WHERE id = ${withdrawalId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row || row.status !== WithdrawalStatus.PROCESSING) return;

    await completeWithdrawalTx(tx, walletBalanceService, {
      withdrawalId,
      userId: row.userId,
      txHash,
      notificationMessage: (w) =>
        `Lệnh rút ${formatDecimal(w.amount)} ${w.asset.symbol} đã được xử lý on-chain${txHash ? ` (TX: ${txHash.slice(0, 14)}...)` : ''}.`,
    });
  });
}

/** Marks a pre-broadcast/reverted PROCESSING withdrawal as FAILED and refunds user balance. */
export async function markWithdrawalFailedAndRefund(
  prisma: PrismaService,
  walletBalanceService: WalletBalanceService,
  withdrawalId: string,
  reason: string,
): Promise<void> {
  const operationId = uuidv7();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        userId: string;
        assetId: string;
        status: WithdrawalStatus;
        amount: string;
      }>
    >`
      SELECT id, user_id as "userId", asset_id as "assetId", status, amount::text as "amount"
      FROM withdrawals
      WHERE id = ${withdrawalId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row || row.status !== WithdrawalStatus.PROCESSING) return;

    await refundAndCloseWithdrawalTx(tx, walletBalanceService, {
      withdrawalId: row.id,
      userId: row.userId,
      assetId: row.assetId,
      amount: row.amount,
      operationId,
      nextStatus: WithdrawalStatus.FAILED,
      failureReason: reason.slice(0, 500),
      throwIfWalletMissing: false,
      notificationTitle: (symbol) => `Rút ${symbol} thất bại`,
      notificationMessage: (symbol, refundAmount) =>
        `Giao dịch on-chain thất bại và số dư ${formatDecimal(refundAmount)} ${symbol} đã được hoàn trả.`,
    });
  });
}
