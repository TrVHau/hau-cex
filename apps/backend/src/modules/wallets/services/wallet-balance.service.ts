import { Injectable } from '@nestjs/common';
import {
  LedgerBalanceType,
  LedgerEntryType,
  Prisma,
  Wallet,
} from '../../../generated/prisma';
import {
  InsufficientBalanceException,
  InvalidAmountException,
  PrismaTx,
  WalletNotFoundException,
} from '../../../common';
import type {
  CreditParams,
  DebitLockedParams,
  WalletMutationParams,
  WalletRawRow,
} from '../types';

function buildLedgerEntry(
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

@Injectable()
export class WalletBalanceService {
  private async lockAndValidate(
    tx: PrismaTx,
    p: WalletMutationParams,
  ): Promise<{
    walletRow: WalletRawRow;
    locked: Prisma.Decimal;
    available: Prisma.Decimal;
  }> {
    if (p.amount.lessThanOrEqualTo(0)) {
      throw new InvalidAmountException();
    }
    const rows = await tx.$queryRaw<WalletRawRow[]>`
      SELECT id,
        user_id as "userId",
        asset_id as "assetId",
        available_balance as "availableBalance",
        locked_balance as "lockedBalance"
      FROM wallets
      WHERE id = ${p.walletId}::uuid
      FOR UPDATE
    `;
    const walletRow = rows[0];
    if (!walletRow) {
      throw new WalletNotFoundException(p.walletId);
    }
    return {
      walletRow,
      locked: new Prisma.Decimal(walletRow.lockedBalance),
      available: new Prisma.Decimal(walletRow.availableBalance),
    };
  }

  private async transferBucket(
    tx: PrismaTx,
    p: WalletMutationParams,
    lock: boolean,
  ): Promise<Wallet> {
    const { walletRow, available, locked } = await this.lockAndValidate(tx, p);
    const source = lock ? available : locked;
    if (source.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: lock
        ? {
            lockedBalance: { increment: p.amount },
            availableBalance: { decrement: p.amount },
          }
        : {
            lockedBalance: { decrement: p.amount },
            availableBalance: { increment: p.amount },
          },
    });

    const entryType = lock
      ? LedgerEntryType.ORDER_LOCK
      : LedgerEntryType.ORDER_UNLOCK;
    const availDelta = lock ? p.amount.negated() : p.amount;
    const lockDelta = lock ? p.amount : p.amount.negated();

    await tx.ledgerEntry.createMany({
      data: [
        buildLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.AVAILABLE,
          entryType,
          availDelta,
          available,
          available.plus(availDelta),
        ),
        buildLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.LOCKED,
          entryType,
          lockDelta,
          locked,
          locked.plus(lockDelta),
        ),
      ],
    });
    return updated;
  }

  private async mutateSingleBucket(
    tx: PrismaTx,
    p: WalletMutationParams,
    balanceType: LedgerBalanceType,
    entryType: LedgerEntryType,
    direction: 'CREDIT' | 'DEBIT',
  ): Promise<Wallet> {
    const { walletRow, available, locked } = await this.lockAndValidate(tx, p);
    const isAvailable = balanceType === LedgerBalanceType.AVAILABLE;
    const before = isAvailable ? available : locked;
    if (direction === 'DEBIT' && before.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const delta = direction === 'CREDIT' ? p.amount : p.amount.negated();
    const change =
      direction === 'CREDIT'
        ? { increment: p.amount }
        : { decrement: p.amount };

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: isAvailable
        ? { availableBalance: change }
        : { lockedBalance: change },
    });

    await tx.ledgerEntry.create({
      data: buildLedgerEntry(
        walletRow,
        p,
        balanceType,
        entryType,
        delta,
        before,
        before.plus(delta),
      ),
    });
    return updated;
  }

  moveAvailableToLocked(
    tx: PrismaTx,
    p: WalletMutationParams,
  ): Promise<Wallet> {
    return this.transferBucket(tx, p, true);
  }

  moveLockedToAvailable(
    tx: PrismaTx,
    p: WalletMutationParams,
  ): Promise<Wallet> {
    return this.transferBucket(tx, p, false);
  }

  creditAvailable(tx: PrismaTx, p: CreditParams): Promise<Wallet> {
    return this.mutateSingleBucket(
      tx,
      p,
      LedgerBalanceType.AVAILABLE,
      p.entryType,
      'CREDIT',
    );
  }

  debitLocked(tx: PrismaTx, p: DebitLockedParams): Promise<Wallet> {
    return this.mutateSingleBucket(
      tx,
      p,
      LedgerBalanceType.LOCKED,
      p.entryType ?? LedgerEntryType.TRADE_SETTLEMENT,
      'DEBIT',
    );
  }

  debitAvailable(tx: PrismaTx, p: CreditParams): Promise<Wallet> {
    return this.mutateSingleBucket(
      tx,
      p,
      LedgerBalanceType.AVAILABLE,
      p.entryType,
      'DEBIT',
    );
  }
}
