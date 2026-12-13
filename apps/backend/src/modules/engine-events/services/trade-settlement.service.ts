import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx } from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import {
  applyTradeWalletSettlement,
  computeBuyerPriceImprovementSurplus,
  computeTradeAccounting,
  syncLinkedOcoStopOrderRemaining,
} from '../helpers/trade-settlement.helper';
import { TradeCreatedPayload } from '../types';

@Injectable()
export class TradeSettlementService implements OnModuleInit {
  private readonly logger = new Logger(TradeSettlementService.name);
  private readonly treasuryUserId: string;

  constructor(private readonly walletBalance: WalletBalanceService) {
    // BUG-06 fix: validate TREASURY_USER_ID at construction time so the app
    // fails fast on startup instead of crashing only when the first trade occurs.
    const id = process.env['TREASURY_USER_ID'];
    if (!id) {
      throw new Error(
        'TREASURY_USER_ID environment variable is not set. ' +
          'Set it in .env before starting the application.',
      );
    }
    this.treasuryUserId = id;
  }

  onModuleInit(): void {
    this.logger.log(
      `TradeSettlementService ready, treasury=${this.treasuryUserId}`,
    );
  }

  /** Settles a matched trade atomically across trades, orders, user wallets, treasury, and ledger. */
  async settleTrade(
    payload: TradeCreatedPayload,
    messageId: string,
    tx: PrismaTx,
  ): Promise<void> {
    const preParsedQty = new Prisma.Decimal(payload.executedQuantity);
    const preParsedPrice = new Prisma.Decimal(payload.executionPrice);

    if (tx.trade?.findUnique) {
      const existingTrade = await tx.trade.findUnique({
        where: { engineMatchId: payload.engineMatchId },
        select: { id: true, executedQuantity: true, executionPrice: true },
      });
      if (existingTrade) {
        if (
          !existingTrade.executedQuantity.eq(preParsedQty) ||
          !existingTrade.executionPrice.eq(preParsedPrice)
        ) {
          throw new Error(
            `Conflicting duplicate trade for engineMatchId=${payload.engineMatchId}`,
          );
        }
        this.logger.log(
          `Trade ${payload.engineMatchId} already settled, skipping duplicate`,
        );
        return;
      }
    }

    const tradingPair = await tx.tradingPair.findUniqueOrThrow({
      where: { id: payload.tradingPairId },
      select: {
        baseAssetId: true,
        quoteAssetId: true,
        makerFeeRate: true,
        takerFeeRate: true,
      },
    });

    const accounting = computeTradeAccounting(payload, tradingPair);
    const {
      executedQuantity,
      executionPrice,
      quoteAmount,
      makerFeeRate,
      takerFeeRate,
      buyerFeeAmount,
      sellerFeeAmount,
    } = accounting;

    // Pre-lock orders in ascending ID order to prevent lost updates & deadlocks
    const sortedOrderIds = Array.from(
      new Set([payload.buyOrderId, payload.sellOrderId]),
    ).sort((a, b) => a.localeCompare(b));

    await tx.$queryRaw`
      SELECT id FROM orders
      WHERE id IN (${Prisma.join(sortedOrderIds.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id ASC
      FOR UPDATE
    `;

    const [buyOrder, sellOrder] = await Promise.all([
      tx.order.findUniqueOrThrow({
        where: { id: payload.buyOrderId },
        select: {
          id: true,
          userId: true,
          status: true,
          price: true,
          ocoGroupId: true,
          linkedOrderId: true,
          filledQuantity: true,
          remainingQuantity: true,
          remainingLockedAmount: true,
        },
      }),
      tx.order.findUniqueOrThrow({
        where: { id: payload.sellOrderId },
        select: {
          id: true,
          userId: true,
          status: true,
          ocoGroupId: true,
          linkedOrderId: true,
          filledQuantity: true,
          remainingQuantity: true,
        },
      }),
    ]);

    const trade = await tx.trade.create({
      data: {
        id: payload.tradeId || undefined,
        engineMatchId: payload.engineMatchId,
        engineMessageId: messageId,
        tradingPairId: payload.tradingPairId,
        buyOrderId: payload.buyOrderId,
        sellOrderId: payload.sellOrderId,
        buyerUserId: buyOrder.userId,
        sellerUserId: sellOrder.userId,
        makerOrderId: payload.makerOrderId,
        takerOrderId: payload.takerOrderId,
        takerSide: payload.takerSide,
        executionPrice,
        executedQuantity,
        quoteAmount,
        makerFeeRate,
        takerFeeRate,
        buyerFeeAmount,
        sellerFeeAmount,
        sequence: BigInt(payload.tradeSequence),
        matchedAt: new Date(payload.matchedAt),
        settledAt: new Date(),
      },
    });

    const buyNewRemaining = buyOrder.remainingQuantity.minus(executedQuantity);
    const sellNewRemaining =
      sellOrder.remainingQuantity.minus(executedQuantity);

    const resolveOrderStatus = (
      current: OrderStatus,
      nextRemaining: Prisma.Decimal,
    ) =>
      nextRemaining.isZero()
        ? OrderStatus.FILLED
        : current === OrderStatus.CANCEL_PENDING
          ? OrderStatus.CANCEL_PENDING
          : OrderStatus.PARTIALLY_FILLED;

    const buyPriceImprovementSurplus = computeBuyerPriceImprovementSurplus(
      buyOrder,
      executedQuantity,
      quoteAmount,
      buyNewRemaining,
    );
    const buyTotalLockDecrease = quoteAmount.plus(buyPriceImprovementSurplus);

    const orderUpdates = [
      {
        id: buyOrder.id,
        data: {
          filledQuantity: buyOrder.filledQuantity.plus(executedQuantity),
          remainingQuantity: buyNewRemaining,
          remainingLockedAmount: buyNewRemaining.isZero()
            ? new Prisma.Decimal(0)
            : { decrement: buyTotalLockDecrease },
          status: resolveOrderStatus(buyOrder.status, buyNewRemaining),
        },
      },
      {
        id: sellOrder.id,
        data: {
          filledQuantity: sellOrder.filledQuantity.plus(executedQuantity),
          remainingQuantity: sellNewRemaining,
          remainingLockedAmount: { decrement: executedQuantity },
          status: resolveOrderStatus(sellOrder.status, sellNewRemaining),
        },
      },
    ].sort((a, b) => a.id.localeCompare(b.id));

    for (const update of orderUpdates) {
      await tx.order.update({
        where: { id: update.id },
        data: update.data,
      });
    }

    await syncLinkedOcoStopOrderRemaining(tx, buyOrder, buyNewRemaining);
    await syncLinkedOcoStopOrderRemaining(tx, sellOrder, sellNewRemaining);

    await applyTradeWalletSettlement(tx, this.walletBalance, {
      tradeId: trade.id,
      buyOrderId: buyOrder.id,
      buyerUserId: buyOrder.userId,
      sellerUserId: sellOrder.userId,
      baseAssetId: tradingPair.baseAssetId,
      quoteAssetId: tradingPair.quoteAssetId,
      treasuryUserId: this.treasuryUserId,
      executedQuantity,
      quoteAmount,
      buyerFeeAmount,
      sellerFeeAmount,
      buyPriceImprovementSurplus,
    });

    this.logger.log(
      `Settled trade ${payload.engineMatchId}: ${payload.executedQuantity} @ ${payload.executionPrice}`,
    );
  }
}
