import { Injectable } from '@nestjs/common';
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
  hashOcoOrderPayload,
  nextOrderSequence,
  ReferenceType,
  ValidationException,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { CreateOcoOrderDto } from '../dto/create-oco-order.dto';
import {
  checkOrderIdempotency,
  runWithOrderIdempotencyFallback,
  validateLimitConstraints,
  validatePairReady,
} from '../helpers/order-validation.helper';

@Injectable()
export class OrderOcoService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
  ) {}

  /** Places an OCO pair (LIMIT leg + STOP_LIMIT leg) sharing one locked collateral pool. */
  async placeOcoOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOcoOrderDto,
  ) {
    const normalizedSymbol = dto.symbol.trim().toUpperCase();
    const pairMeta = await validatePairReady(
      this.prismaService,
      normalizedSymbol,
    );
    const isBuy = dto.side === OrderSide.BUY;
    const limitTIF = dto.timeInForce ?? TimeInForce.GTC;

    const quantity = new Prisma.Decimal(dto.quantity);
    const limitPrice = new Prisma.Decimal(dto.limitPrice);
    const stopPrice = new Prisma.Decimal(dto.stopPrice);
    const stopLimitPrice = new Prisma.Decimal(dto.stopLimitPrice);

    validateLimitConstraints(limitPrice, quantity, pairMeta);
    validateLimitConstraints(stopLimitPrice, quantity, pairMeta, stopPrice);

    if (!isBuy && limitPrice.lte(stopPrice)) {
      throw new ValidationException('SELL OCO requires limitPrice > stopPrice');
    }
    if (isBuy && limitPrice.gte(stopPrice)) {
      throw new ValidationException('BUY OCO requires limitPrice < stopPrice');
    }

    const payloadHash = hashOcoOrderPayload(
      normalizedSymbol,
      dto.side.toString(),
      quantity,
      limitPrice,
      stopPrice,
      stopLimitPrice,
      limitTIF,
    );

    return runWithOrderIdempotencyFallback(
      this.prismaService,
      userId,
      idempotencyKey,
      payloadHash,
      () =>
        this.prismaService.$transaction(
          async (tx) => {
            const existing = await checkOrderIdempotency(
              tx,
              userId,
              idempotencyKey,
              payloadHash,
            );
            if (existing) {
              return {
                ocoGroupId: existing.ocoGroupId ?? existing.id,
                limitOrderId: existing.id,
                stopOrderId: existing.linkedOrderId ?? '',
                status: existing.status,
              };
            }

            const ocoGroupId = uuidv7();
            const limitOrderId = uuidv7();
            const stopOrderId = uuidv7();
            const lockedAssetId = isBuy
              ? pairMeta.quoteAssetId
              : pairMeta.baseAssetId;
            const totalLockedAmount = isBuy
              ? Prisma.Decimal.max(limitPrice, stopLimitPrice).mul(quantity)
              : quantity;

            const wallet = await findWalletByAssetIdOrThrow(
              tx,
              userId,
              lockedAssetId,
            );

            await this.walletBalanceService.moveAvailableToLocked(tx, {
              walletId: wallet.id,
              amount: totalLockedAmount,
              operationId: ocoGroupId,
              referenceType: ReferenceType.ORDER,
              referenceId: limitOrderId,
            });

            const limitOrderSeq = await nextOrderSequence(tx, pairMeta.id);
            const stopOrderSeq = await nextOrderSequence(tx, pairMeta.id);

            await tx.order.create({
              data: {
                id: limitOrderId,
                userId,
                tradingPairId: pairMeta.id,
                side: dto.side,
                type: OrderType.LIMIT,
                timeInForce: limitTIF,
                status: OrderStatus.PENDING,
                price: limitPrice,
                ocoGroupId,
                linkedOrderId: stopOrderId,
                quantity,
                filledQuantity: new Prisma.Decimal(0),
                remainingQuantity: quantity,
                lockedAssetId,
                lockedAmount: totalLockedAmount,
                remainingLockedAmount: totalLockedAmount,
                orderSequence: limitOrderSeq,
                idempotencyKey,
                idempotencyPayloadHash: payloadHash,
              },
            });

            await tx.order.create({
              data: {
                id: stopOrderId,
                userId,
                tradingPairId: pairMeta.id,
                side: dto.side,
                type: OrderType.STOP_LIMIT,
                timeInForce: TimeInForce.GTC,
                status: OrderStatus.PENDING,
                price: stopLimitPrice,
                stopPrice,
                ocoGroupId,
                linkedOrderId: limitOrderId,
                quantity,
                filledQuantity: new Prisma.Decimal(0),
                remainingQuantity: quantity,
                lockedAssetId,
                lockedAmount: new Prisma.Decimal(0),
                remainingLockedAmount: new Prisma.Decimal(0),
                orderSequence: stopOrderSeq,
                idempotencyKey: `${idempotencyKey}:stop`,
                idempotencyPayloadHash: payloadHash,
              },
            });

            await enqueueEngineCommandOutboxEvent(tx, {
              messageType: 'PlaceOco',
              tradingPairId: pairMeta.id,
              correlationId: ocoGroupId,
              payload: {
                tradingPairId: pairMeta.id,
                market: pairMeta.symbol,
                ocoGroupId,
                userId,
                side: dto.side,
                quantity: quantity.toFixed(18),
                limitOrderId,
                limitPrice: limitPrice.toFixed(18),
                limitTimeInForce: limitTIF,
                limitOrderSequence: limitOrderSeq.toString(),
                stopOrderId,
                stopPrice: stopPrice.toFixed(18),
                stopLimitPrice: stopLimitPrice.toFixed(18),
                stopOrderSequence: stopOrderSeq.toString(),
                createdAt: new Date().toISOString(),
              },
            });

            return {
              ocoGroupId,
              limitOrderId,
              stopOrderId,
              status: OrderStatus.PENDING,
            };
          },
          { timeout: 10_000 },
        ),
      (existing) => ({
        ocoGroupId: existing.ocoGroupId ?? existing.id,
        limitOrderId: existing.id,
        stopOrderId: existing.linkedOrderId ?? '',
        status: existing.status,
      }),
    );
  }
}
