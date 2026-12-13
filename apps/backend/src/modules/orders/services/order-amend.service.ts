import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { v7 as uuidv7 } from 'uuid';
import {
  OrderSide,
  OrderStatus,
  OrderType,
  OutboxStatus,
  Prisma,
} from '../../../generated/prisma';
import {
  AMEND_INFLIGHT_PREFIX,
  enqueueEngineCommandOutboxEvent,
  findWalletByAssetIdOrThrow,
  nextOrderSequence,
  OrderNotFoundException,
  PrismaTx,
  ReferenceType,
  ValidationException,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { AmendOrderDto } from '../dto/amend-order.dto';
import {
  assertPairStatusTradable,
  validateLimitConstraints,
} from '../helpers/order-validation.helper';

@Injectable()
export class OrderAmendService {
  private readonly logger = new Logger(OrderAmendService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  /** Amends an active standalone LIMIT order's price/quantity and pre-locks any collateral increase. */
  async amendOrder(userId: string, orderId: string, dto: AmendOrderDto) {
    if (!dto.price && !dto.quantity) {
      throw new ValidationException(
        'At least one of price or quantity must be provided',
      );
    }

    const acquiredAmendLock = {
      key: null as string | null,
      token: null as string | null,
    };

    try {
      return await this.prismaService.$transaction(async (tx: PrismaTx) => {
        await tx.$queryRaw`
          SELECT id FROM orders
          WHERE id = ${orderId}::uuid
          FOR UPDATE
        `;

        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            tradingPair: {
              select: {
                id: true,
                symbol: true,
                status: true,
                tickSize: true,
                stepSize: true,
                minQuantity: true,
                minNotional: true,
              },
            },
          },
        });

        if (!order || order.userId !== userId) {
          throw new OrderNotFoundException();
        }
        assertPairStatusTradable(order.tradingPair.status);
        if (
          order.type !== OrderType.LIMIT ||
          Boolean(order.ocoGroupId) ||
          (order.status !== OrderStatus.OPEN &&
            order.status !== OrderStatus.PARTIALLY_FILLED)
        ) {
          throw new ValidationException(
            'Only standalone active LIMIT orders (OPEN or PARTIALLY_FILLED) can be amended',
          );
        }

        const pendingAmend = await tx.outboxEvent?.findFirst?.({
          where: {
            correlationId: order.id,
            messageType: 'AmendOrder',
            status: OutboxStatus.PENDING,
          },
          select: { id: true },
        });
        if (pendingAmend) {
          throw new ConflictException(
            'An amend request for this order is already pending',
          );
        }

        const oldPrice = order.price ?? new Prisma.Decimal(0);
        const newPrice = dto.price ? new Prisma.Decimal(dto.price) : oldPrice;
        const newQuantity = dto.quantity
          ? new Prisma.Decimal(dto.quantity)
          : order.quantity;

        if (newQuantity.lte(order.filledQuantity)) {
          throw new ValidationException(
            `Quantity must exceed filled quantity (${order.filledQuantity.toString()})`,
          );
        }

        validateLimitConstraints(newPrice, newQuantity, order.tradingPair);

        const newRemaining = newQuantity.minus(order.filledQuantity);
        const preLockedDelta = this.computePreLockedDelta({
          isBuy: order.side === OrderSide.BUY,
          oldPrice,
          oldQuantity: order.quantity,
          oldRemaining: order.remainingQuantity,
          remainingLockedAmount: order.remainingLockedAmount,
          newPrice,
          newQuantity,
          newRemaining,
        });

        const lock = await this.acquireAmendInflightLock(order.id);
        acquiredAmendLock.key = lock.key;
        acquiredAmendLock.token = lock.token;

        if (preLockedDelta.gt(0)) {
          const wallet = await findWalletByAssetIdOrThrow(
            tx,
            userId,
            order.lockedAssetId,
          );

          await this.walletBalanceService.moveAvailableToLocked(tx, {
            walletId: wallet.id,
            amount: preLockedDelta,
            operationId: uuidv7(),
            referenceType: ReferenceType.ORDER,
            referenceId: order.id,
          });

          await tx.order.update({
            where: { id: order.id },
            data: {
              lockedAmount: { increment: preLockedDelta },
              remainingLockedAmount: { increment: preLockedDelta },
            },
          });
        }

        const newOrderSeq = await nextOrderSequence(tx, order.tradingPairId);

        await enqueueEngineCommandOutboxEvent(tx, {
          messageType: 'AmendOrder',
          tradingPairId: order.tradingPairId,
          correlationId: order.id,
          payload: {
            tradingPairId: order.tradingPairId,
            market: order.tradingPair.symbol,
            orderId: order.id,
            userId,
            price: newPrice.toFixed(18),
            quantity: newQuantity.toFixed(18),
            orderSequence: newOrderSeq.toString(),
            preLockedDelta: preLockedDelta.toFixed(18),
            amendedAt: new Date().toISOString(),
          },
        });

        return { orderId: order.id, status: order.status };
      });
    } catch (error) {
      if (acquiredAmendLock.key && acquiredAmendLock.token) {
        await this.releaseAmendInflightLock(
          acquiredAmendLock.key,
          acquiredAmendLock.token,
        );
      }
      throw error;
    }
  }

  private async acquireAmendInflightLock(orderId: string) {
    if (!this.redis) return { key: null, token: null };
    const lockKey = `${AMEND_INFLIGHT_PREFIX}${orderId}`;
    const lockToken = uuidv7();
    const locked = await this.redis.set(lockKey, lockToken, 'EX', 30, 'NX');
    if (locked !== 'OK') {
      throw new ConflictException(
        'An amend request for this order is already pending',
      );
    }
    return { key: lockKey, token: lockToken };
  }

  private async releaseAmendInflightLock(
    lockKey: string,
    lockToken: string,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      const redisWithEval = this.redis as Redis & {
        eval?: (
          script: string,
          numkeys: number,
          ...args: string[]
        ) => Promise<unknown>;
      };
      if (typeof redisWithEval.eval === 'function') {
        await redisWithEval.eval(
          'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
          1,
          lockKey,
          lockToken,
        );
        return;
      }
      if ((await this.redis.get(lockKey)) === lockToken) {
        await this.redis.del(lockKey);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to release amend lock ${lockKey}`,
        error as Error,
      );
    }
  }

  private computePreLockedDelta(params: {
    isBuy: boolean;
    oldPrice: Prisma.Decimal;
    oldQuantity: Prisma.Decimal;
    oldRemaining: Prisma.Decimal;
    remainingLockedAmount: Prisma.Decimal;
    newPrice: Prisma.Decimal;
    newQuantity: Prisma.Decimal;
    newRemaining: Prisma.Decimal;
  }): Prisma.Decimal {
    const {
      isBuy,
      oldPrice,
      oldQuantity,
      oldRemaining,
      remainingLockedAmount,
      newPrice,
      newQuantity,
      newRemaining,
    } = params;

    let requiredLock: Prisma.Decimal;
    if (!isBuy) {
      requiredLock = newRemaining;
    } else {
      const targetAtNoFill = newPrice.mul(newRemaining);
      const targetAtMaxFill =
        newPrice.lt(oldPrice) && newQuantity.gt(oldQuantity)
          ? oldPrice
              .mul(oldRemaining)
              .plus(newPrice.mul(newQuantity.minus(oldQuantity)))
          : targetAtNoFill;
      requiredLock = Prisma.Decimal.max(targetAtNoFill, targetAtMaxFill);
    }

    return requiredLock.gt(remainingLockedAmount)
      ? requiredLock.minus(remainingLockedAmount)
      : new Prisma.Decimal(0);
  }
}
