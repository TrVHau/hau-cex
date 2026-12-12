import { Injectable, Logger } from '@nestjs/common';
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
} from '../../../common';
import { buildWalletLedgerEntry, lockWalletWithBalances } from '../helpers';
import {
  CreditParams,
  DebitLockedParams,
  WalletMutationParams,
} from '../types';

@Injectable()
export class WalletBalanceService {
  private readonly logger = new Logger(WalletBalanceService.name);

  /** Moves balance from `availableBalance` to `lockedBalance` when reserving order collateral. */
  async moveAvailableToLocked(
    tx: PrismaTx,
    p: WalletMutationParams,
  ): Promise<Wallet> {
    this.validateAmount(p.amount);
    const { walletRow, available, locked } = await lockWalletWithBalances(
      tx,
      p.walletId,
    );
    if (available.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: {
        lockedBalance: { increment: p.amount },
        availableBalance: { decrement: p.amount },
      },
    });

    await tx.ledgerEntry.createMany({
      data: [
        buildWalletLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.AVAILABLE,
          LedgerEntryType.ORDER_LOCK,
          p.amount.negated(),
          available,
          available.minus(p.amount),
        ),
        buildWalletLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.LOCKED,
          LedgerEntryType.ORDER_LOCK,
          p.amount,
          locked,
          locked.plus(p.amount),
        ),
      ],
    });

    return updated;
  }

  /** Releases reserved `lockedBalance` back to `availableBalance` on order cancel or refund. */
  async moveLockedToAvailable(
    tx: PrismaTx,
    p: WalletMutationParams,
  ): Promise<Wallet> {
    this.validateAmount(p.amount);
    const { walletRow, available, locked } = await lockWalletWithBalances(
      tx,
      p.walletId,
    );
    if (locked.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: {
        lockedBalance: { decrement: p.amount },
        availableBalance: { increment: p.amount },
      },
    });

    await tx.ledgerEntry.createMany({
      data: [
        buildWalletLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.AVAILABLE,
          LedgerEntryType.ORDER_UNLOCK,
          p.amount,
          available,
          available.plus(p.amount),
        ),
        buildWalletLedgerEntry(
          walletRow,
          p,
          LedgerBalanceType.LOCKED,
          LedgerEntryType.ORDER_UNLOCK,
          p.amount.negated(),
          locked,
          locked.minus(p.amount),
        ),
      ],
    });

    return updated;
  }

  /** Credits `availableBalance` (deposits, trade proceeds, fee collection, transfers, refunds). */
  async creditAvailable(tx: PrismaTx, p: CreditParams): Promise<Wallet> {
    this.validateAmount(p.amount);
    const { walletRow, available } = await lockWalletWithBalances(
      tx,
      p.walletId,
    );

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: {
        availableBalance: { increment: p.amount },
      },
    });

    await tx.ledgerEntry.create({
      data: buildWalletLedgerEntry(
        walletRow,
        p,
        LedgerBalanceType.AVAILABLE,
        p.entryType,
        p.amount,
        available,
        available.plus(p.amount),
      ),
    });

    return updated;
  }

  /** Debits `lockedBalance` (trade settlement or withdrawal deduction). */
  async debitLocked(tx: PrismaTx, p: DebitLockedParams): Promise<Wallet> {
    this.validateAmount(p.amount);
    const { walletRow, locked } = await lockWalletWithBalances(tx, p.walletId);

    if (locked.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: {
        lockedBalance: { decrement: p.amount },
      },
    });

    await tx.ledgerEntry.create({
      data: buildWalletLedgerEntry(
        walletRow,
        p,
        LedgerBalanceType.LOCKED,
        p.entryType ?? LedgerEntryType.TRADE_SETTLEMENT,
        p.amount.negated(),
        locked,
        locked.minus(p.amount),
      ),
    });

    return updated;
  }

  /** Debits `availableBalance` directly (withdrawals and internal transfers). */
  async debitAvailable(tx: PrismaTx, p: CreditParams): Promise<Wallet> {
    this.validateAmount(p.amount);
    const { walletRow, available } = await lockWalletWithBalances(
      tx,
      p.walletId,
    );

    if (available.lessThan(p.amount)) {
      throw new InsufficientBalanceException();
    }

    const updated = await tx.wallet.update({
      where: { id: p.walletId },
      data: {
        availableBalance: { decrement: p.amount },
      },
    });

    await tx.ledgerEntry.create({
      data: buildWalletLedgerEntry(
        walletRow,
        p,
        LedgerBalanceType.AVAILABLE,
        p.entryType,
        p.amount.negated(),
        available,
        available.minus(p.amount),
      ),
    });

    return updated;
  }

  private validateAmount(amount: Prisma.Decimal): void {
    if (amount.lessThanOrEqualTo(0)) {
      throw new InvalidAmountException();
    }
  }
}
