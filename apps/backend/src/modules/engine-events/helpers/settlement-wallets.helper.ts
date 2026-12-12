import { v7 as uuidv7 } from 'uuid';
import { LedgerEntryType, Prisma } from '../../../generated/prisma';
import {
  findOrCreateTreasuryWallet,
  PrismaTx,
  ReferenceType,
} from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { findOrderWalletOrThrow } from './order-event-db.helper';

/** Locks involved buyer/seller/treasury wallets in ascending UUID order and applies settlement entries. */
export async function applyTradeWalletSettlement(
  tx: PrismaTx,
  walletBalance: WalletBalanceService,
  params: {
    tradeId: string;
    buyOrderId: string;
    buyerUserId: string;
    sellerUserId: string;
    baseAssetId: string;
    quoteAssetId: string;
    treasuryUserId: string;
    executedQuantity: Prisma.Decimal;
    quoteAmount: Prisma.Decimal;
    buyerFeeAmount: Prisma.Decimal;
    sellerFeeAmount: Prisma.Decimal;
    buyPriceImprovementSurplus: Prisma.Decimal;
  },
): Promise<void> {
  const {
    tradeId,
    buyOrderId,
    buyerUserId,
    sellerUserId,
    baseAssetId,
    quoteAssetId,
    treasuryUserId,
    executedQuantity,
    quoteAmount,
    buyerFeeAmount,
    sellerFeeAmount,
    buyPriceImprovementSurplus,
  } = params;

  const [
    buyerQuoteWallet,
    buyerBaseWallet,
    sellerBaseWallet,
    sellerQuoteWallet,
  ] = await Promise.all([
    findOrderWalletOrThrow(tx, buyerUserId, quoteAssetId),
    findOrderWalletOrThrow(tx, buyerUserId, baseAssetId),
    findOrderWalletOrThrow(tx, sellerUserId, baseAssetId),
    findOrderWalletOrThrow(tx, sellerUserId, quoteAssetId),
  ]);

  const treasuryBaseWallet = buyerFeeAmount.greaterThan(0)
    ? await findOrCreateTreasuryWallet(tx, baseAssetId, treasuryUserId)
    : null;

  const treasuryQuoteWallet = sellerFeeAmount.greaterThan(0)
    ? await findOrCreateTreasuryWallet(tx, quoteAssetId, treasuryUserId)
    : null;

  const allWalletIds = Array.from(
    new Set(
      [
        buyerQuoteWallet.id,
        buyerBaseWallet.id,
        sellerBaseWallet.id,
        sellerQuoteWallet.id,
        treasuryBaseWallet?.id,
        treasuryQuoteWallet?.id,
      ].filter((id): id is string => Boolean(id)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  await tx.$queryRaw`
    SELECT id FROM wallets
    WHERE id IN (${Prisma.join(allWalletIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id ASC
    FOR UPDATE
  `;

  const operationId = uuidv7();
  const tradeRef = {
    referenceType: ReferenceType.TRADE,
    referenceId: tradeId,
  } as const;

  if (quoteAmount.greaterThan(0)) {
    await walletBalance.debitLocked(tx, {
      walletId: buyerQuoteWallet.id,
      amount: quoteAmount,
      operationId,
      ...tradeRef,
    });
  }

  if (buyPriceImprovementSurplus.greaterThan(0)) {
    await walletBalance.moveLockedToAvailable(tx, {
      walletId: buyerQuoteWallet.id,
      amount: buyPriceImprovementSurplus,
      operationId: uuidv7(),
      referenceType: ReferenceType.ORDER,
      referenceId: buyOrderId,
    });
  }

  await walletBalance.creditAvailable(tx, {
    walletId: buyerBaseWallet.id,
    amount: executedQuantity.minus(buyerFeeAmount),
    operationId,
    entryType: LedgerEntryType.TRADE_SETTLEMENT,
    ...tradeRef,
  });

  await walletBalance.debitLocked(tx, {
    walletId: sellerBaseWallet.id,
    amount: executedQuantity,
    operationId,
    ...tradeRef,
  });

  const sellerQuoteProceeds = quoteAmount.minus(sellerFeeAmount);
  if (sellerQuoteProceeds.greaterThan(0)) {
    await walletBalance.creditAvailable(tx, {
      walletId: sellerQuoteWallet.id,
      amount: sellerQuoteProceeds,
      operationId,
      entryType: LedgerEntryType.TRADE_SETTLEMENT,
      ...tradeRef,
    });
  }

  if (buyerFeeAmount.greaterThan(0) && treasuryBaseWallet) {
    await walletBalance.creditAvailable(tx, {
      walletId: treasuryBaseWallet.id,
      amount: buyerFeeAmount,
      operationId,
      entryType: LedgerEntryType.TRADING_FEE,
      ...tradeRef,
    });
  }

  if (sellerFeeAmount.greaterThan(0) && treasuryQuoteWallet) {
    await walletBalance.creditAvailable(tx, {
      walletId: treasuryQuoteWallet.id,
      amount: sellerFeeAmount,
      operationId,
      entryType: LedgerEntryType.TRADING_FEE,
      ...tradeRef,
    });
  }
}
