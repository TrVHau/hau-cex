import {
  LedgerBalanceType,
  LedgerEntryType,
  Prisma,
} from '../../../generated/prisma';
import { PrismaTx, WalletNotFoundException } from '../../../common';
import type { WalletMutationParams, WalletRawRow } from '../types';

/** Locks a wallet row `FOR UPDATE` and parses its decimal balances. */
export async function lockWalletWithBalances(
  tx: PrismaTx,
  walletId: string,
): Promise<{
  walletRow: WalletRawRow;
  locked: Prisma.Decimal;
  available: Prisma.Decimal;
}> {
  const rows = await tx.$queryRaw<WalletRawRow[]>`
    SELECT id,
    user_id as "userId",
     asset_id as "assetId",
      available_balance as "availableBalance",
       locked_balance as "lockedBalance"
    FROM wallets
    WHERE id = ${walletId}::uuid
    FOR UPDATE
  `;

  if (!rows[0]) {
    throw new WalletNotFoundException(walletId);
  }

  const walletRow = rows[0];
  return {
    walletRow,
    locked: new Prisma.Decimal(walletRow.lockedBalance),
    available: new Prisma.Decimal(walletRow.availableBalance),
  };
}

/** Builds an append-only LedgerEntry payload from a wallet mutation. */
export function buildWalletLedgerEntry(
  wallet: WalletRawRow,
  p: WalletMutationParams,
  balanceType: LedgerBalanceType,
  entryType: LedgerEntryType,
  amount: Prisma.Decimal,
  beforeBalance: Prisma.Decimal,
  afterBalance: Prisma.Decimal,
) {
  return {
    walletId: wallet.id,
    userId: wallet.userId,
    assetId: wallet.assetId,
    entryType,
    balanceType,
    amount,
    beforeBalance,
    afterBalance,
    referenceType: p.referenceType,
    referenceId: p.referenceId,
    operationId: p.operationId,
  };
}
