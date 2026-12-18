import { Inject, Injectable, Optional } from '@nestjs/common';
import { Redis } from 'ioredis';
import { v7 as uuidv7 } from 'uuid';
import {
  OrderSide,
  OrderStatus,
  OrderType,
  Prisma,
  TimeInForce,
} from '../../../generated/prisma';
import {
  enqueueEngineCommandOutboxEvent,
  findWalletByAssetIdOrThrow,
  hashOrderPayload,
  nextOrderSequence,
  readCachedOrderBook,
  ReferenceType,
  ValidationException,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { CreateOrderDto } from '../dto/create-order.dto';
import { resolveOrderSizing } from '../helpers/order-sizing.helper';
import {
  checkOrderIdempotency,
  runWithOrderIdempotencyFallback,
  validatePairReady,
} from '../helpers/order-validation.helper';
import type { PlaceOrderResult } from '../types';

@Injectable()
export class OrderPlacementService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  /** Places a LIMIT, MARKET, STOP_LIMIT, or TRAILING_STOP order with pre-trade collateral lock and outbox emission. */
  async placeOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOrderDto,
  ): Promise<PlaceOrderResult> {
    const orderId = uuidv7();
    const normalizedSymbol = dto.symbol.trim().toUpperCase();
    const isMarket = dto.type === OrderType.MARKET;
    const isStopLimit = dto.type === OrderType.STOP_LIMIT;
    const isTrailingStop = dto.type === OrderType.TRAILING_STOP;
    const isBuy = dto.side === OrderSide.BUY;
    const timeInForce =
      dto.timeInForce ?? (isMarket ? TimeInForce.IOC : TimeInForce.GTC);

    if (isMarket && timeInForce !== TimeInForce.IOC) {
      throw new ValidationException(
        'MARKET orders only support IOC time-in-force',
      );
    }
    if (isTrailingStop && timeInForce !== TimeInForce.GTC) {
      throw new ValidationException(
        'TRAILING_STOP orders only support GTC timeInForce',
      );
    }

    const pairMeta = await validatePairReady(
      this.prismaService,
      normalizedSymbol,
    );
    const cachedBook =
      isMarket || isTrailingStop
        ? await readCachedOrderBook(this.redis, pairMeta.symbol, pairMeta.id)
        : null;

    const limitPrice =
      !isMarket && dto.price ? new Prisma.Decimal(dto.price) : null;
    const stopPrice =
      isStopLimit && dto.stopPrice ? new Prisma.Decimal(dto.stopPrice) : null;
    const callbackRate =
      isTrailingStop && dto.callbackRate
        ? new Prisma.Decimal(dto.callbackRate)
        : null;
    const activationPrice =
      isTrailingStop && dto.activationPrice
        ? new Prisma.Decimal(dto.activationPrice)
        : null;
    const rawQty = dto.quantity ? new Prisma.Decimal(dto.quantity) : null;
    const rawQuoteAmount = dto.quoteAmount
      ? new Prisma.Decimal(dto.quoteAmount)
      : null;

    const payloadHash = hashOrderPayload(
      normalizedSymbol,
      dto.side.toString(),
      dto.type.toString(),
      limitPrice,
      rawQty,
      rawQuoteAmount,
      timeInForce,
      stopPrice,
      callbackRate,
      activationPrice,
    );

    return runWithOrderIdempotencyFallback(
      this.prismaService,
      userId,
      idempotencyKey,
      payloadHash,
      () =>
        this.prismaService.$transaction(
          async (tx) => {
            const sizing = await resolveOrderSizing(tx, {
              userId,
              pair: pairMeta,
              type: dto.type,
              isBuy,
              limitPrice,
              stopPrice,
              callbackRate,
              activationPrice,
              rawQty,
              rawQuoteAmount,
              cachedBook,
            });

            const existing = await checkOrderIdempotency(
              tx,
              userId,
              idempotencyKey,
              payloadHash,
            );
            if (existing) {
              return {
                orderId: existing.id,
                status: existing.status,
              };
            }

            const lockedAssetId = isBuy
              ? pairMeta.quoteAssetId
              : pairMeta.baseAssetId;
            const wallet = await findWalletByAssetIdOrThrow(
              tx,
              userId,
              lockedAssetId,
            );

            await this.walletBalanceService.moveAvailableToLocked(tx, {
              walletId: wallet.id,
              amount: sizing.lockedAmount,
              operationId: orderId,
              referenceType: ReferenceType.ORDER,
              referenceId: orderId,
            });

            const orderSeq = await nextOrderSequence(tx, pairMeta.id);

            const order = await tx.order.create({
              data: {
                id: orderId,
                userId,
                tradingPairId: pairMeta.id,
                side: dto.side,
                type: dto.type,
                timeInForce,
                status: OrderStatus.PENDING,
                price: limitPrice,
                stopPrice,
                quoteBudget: sizing.quoteBudget,
                callbackRate,
                activationPrice,
                quantity: sizing.quantity,
                filledQuantity: new Prisma.Decimal(0),
                remainingQuantity: sizing.quantity,
                lockedAssetId,
                lockedAmount: sizing.lockedAmount,
                remainingLockedAmount: sizing.lockedAmount,
                orderSequence: orderSeq,
                idempotencyKey,
                idempotencyPayloadHash: payloadHash,
              },
            });

            await enqueueEngineCommandOutboxEvent(tx, {
              messageType: 'PlaceOrder',
              tradingPairId: pairMeta.id,
              payload: {
                tradingPairId: pairMeta.id,
                market: pairMeta.symbol,
                orderId: order.id,
                userId,
                side: dto.side,
                type: dto.type,
                timeInForce,
                price: (limitPrice ?? new Prisma.Decimal(0)).toFixed(18),
                ...(stopPrice ? { stopPrice: stopPrice.toFixed(18) } : {}),
                ...(callbackRate
                  ? { callbackRate: callbackRate.toFixed(4) }
                  : {}),
                ...(activationPrice
                  ? { activationPrice: activationPrice.toFixed(18) }
                  : {}),
                quantity: sizing.quantity.toFixed(18),
                maxQuoteBudget: (
                  sizing.quoteBudget ?? new Prisma.Decimal(0)
                ).toFixed(18),
                quoteBudgetMode: sizing.quoteBudgetMode,
                orderSequence: orderSeq.toString(),
                createdAt: new Date().toISOString(),
              },
            });

            return { orderId: order.id, status: order.status };
          },
          { timeout: 10_000 },
        ),
      (existing) => ({
        orderId: existing.id,
        status: existing.status,
      }),
    );
  }
}
