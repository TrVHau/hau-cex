import { v7 as uuidv7 } from 'uuid';
import {
  LedgerEntryType,
  OrderStatus,
  Prisma,
} from '../../../generated/prisma';
import {
  findOrCreateTreasuryWallet,
  findWalletByAssetIdOrThrow,
  PrismaTx,
  quantize18,
  ReferenceType,
} from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { TradeCreatedPayload } from '../types';

export interface ComputedTradeAccounting {
  executedQuantity: Prisma.Decimal;
  executionPrice: Prisma.Decimal;
  quoteAmount: Prisma.Decimal;
  makerFeeRate: Prisma.Decimal;
  takerFeeRate: Prisma.Decimal;
  buyerFeeAmount: Prisma.Decimal;
  sellerFeeAmount: Prisma.Decimal;
}

/** Computes quantized quote amount and per-side maker/taker fees for a settled trade. */
export function computeTradeAccounting(
  payload: TradeCreatedPayload,
  tradingPair: {
    makerFeeRate: Prisma.Decimal;
    takerFeeRate: Prisma.Decimal;
  },
): ComputedTradeAccounting {
  const executedQuantity = new Prisma.Decimal(payload.executedQuantity);
  const executionPrice = new Prisma.Decimal(payload.executionPrice);
  const quoteAmount = quantize18(executedQuantity.mul(executionPrice));

  const isTakerBuy = payload.takerSide === 'BUY';
  const buyerFeeRate = isTakerBuy
    ? tradingPair.takerFeeRate
    : tradingPair.makerFeeRate;
  const sellerFeeRate = isTakerBuy
    ? tradingPair.makerFeeRate
    : tradingPair.takerFeeRate;

  return {
    executedQuantity,
    executionPrice,
    quoteAmount,
    makerFeeRate: isTakerBuy
      ? tradingPair.makerFeeRate
      : tradingPair.takerFeeRate,
    takerFeeRate: isTakerBuy
      ? tradingPair.takerFeeRate
      : tradingPair.makerFeeRate,
    buyerFeeAmount: quantize18(executedQuantity.mul(buyerFeeRate)),
    sellerFeeAmount: quantize18(quoteAmount.mul(sellerFeeRate)),
  };
}

/** Computes price-improvement surplus released back to buyer when execution price is below limit price. */
export function computeBuyerPriceImprovementSurplus(
  buyOrder: {
    price: Prisma.Decimal | null;
    remainingLockedAmount: Prisma.Decimal;
  },
  executedQuantity: Prisma.Decimal,
  quoteAmount: Prisma.Decimal,
  buyNewRemaining: Prisma.Decimal,
): Prisma.Decimal {
  const reservedAtLimit = buyOrder.price
    ? quantize18(buyOrder.price.mul(executedQuantity))
    : quoteAmount;
  // Release all remainingLockedAmount on final fill so no rounding dust stays locked
  const targetLockDecrease = buyNewRemaining.isZero()
    ? buyOrder.remainingLockedAmount
    : Prisma.Decimal.min(reservedAtLimit, buyOrder.remainingLockedAmount);
  const surplus = targetLockDecrease.minus(quoteAmount);
  return surplus.greaterThan(0) ? surplus : new Prisma.Decimal(0);
}

/** Keeps a paired OCO STOP_LIMIT leg's remainingQuantity synchronized after partial fill of the active leg. */
export async function syncLinkedOcoStopOrderRemaining(
  tx: PrismaTx,
  order: { ocoGroupId?: string | null; linkedOrderId?: string | null },
  newRemaining: Prisma.Decimal,
): Promise<void> {
  if (!order.ocoGroupId || !order.linkedOrderId || !newRemaining.gt(0)) {
    return;
  }
  await tx.order.updateMany({
    where: {
      id: order.linkedOrderId,
      status: { in: [OrderStatus.TRIGGER_PENDING, OrderStatus.CANCEL_PENDING] },
    },
    // Untriggered OCO stop leg has filledQuantity=0, so quantity must match remainingQuantity
    // to satisfy chk_orders_quantity_invariant (filled_quantity + remaining_quantity = quantity).
    data: { quantity: newRemaining, remainingQuantity: newRemaining },
  });
}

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
    findWalletByAssetIdOrThrow(tx, buyerUserId, quoteAssetId),
    findWalletByAssetIdOrThrow(tx, buyerUserId, baseAssetId),
    findWalletByAssetIdOrThrow(tx, sellerUserId, baseAssetId),
    findWalletByAssetIdOrThrow(tx, sellerUserId, quoteAssetId),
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

  for (const fee of [
    { wallet: treasuryBaseWallet, amount: buyerFeeAmount },
    { wallet: treasuryQuoteWallet, amount: sellerFeeAmount },
  ]) {
    if (fee.wallet && fee.amount.greaterThan(0)) {
      await walletBalance.creditAvailable(tx, {
        walletId: fee.wallet.id,
        amount: fee.amount,
        operationId,
        entryType: LedgerEntryType.TRADING_FEE,
        ...tradeRef,
      });
    }
  }
}
