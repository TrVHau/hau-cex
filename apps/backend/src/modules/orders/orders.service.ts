import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WalletBalanceService } from '../wallets/wallet-balance.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateOcoOrderDto } from './dto/create-oco-order.dto';
import { AmendOrderDto } from './dto/amend-order.dto';
import {
  AssetStatus,
  OrderSide,
  OrderStatus,
  OrderType,
  OutboxStatus,
  Prisma,
  TimeInForce,
  TradingPairStatus,
} from '../../generated/prisma';
import {
  enqueueEngineCommandOutboxEvent,
  findWalletByAssetIdOrThrow,
  hashOcoOrderPayload,
  hashOrderPayload,
  IdempotencyConflictException,
  MarketNotFoundException,
  MarketNotReadyException,
  MarketSuspendedException,
  nextOrderSequence,
  OrderNotCancellableException,
  OrderNotFoundException,
  PrismaTx,
  readCachedOrderBook,
  ReferenceType,
  ValidationException,
} from '../../common';
import { v7 as uuidv7 } from 'uuid';
import { CancelAllOrdersResult, CancelOrderRow } from './types';

interface CachedOrderBookSnapshot {
  bids?: Array<[string, string] | [string, string, string]>;
  asks?: Array<[string, string] | [string, string, string]>;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  private floorToStep(
    val: Prisma.Decimal,
    step: Prisma.Decimal,
  ): Prisma.Decimal {
    if (step.lte(0)) return val;
    return val.div(step).floor().mul(step);
  }

  private validateQuantityConstraints(
    qty: Prisma.Decimal | null,
    pair: {
      stepSize: Prisma.Decimal;
      minQuantity: Prisma.Decimal;
    },
  ): Prisma.Decimal {
    if (!qty || qty.lte(0)) {
      throw new ValidationException('Quantity must be greater than zero');
    }
    if (!qty.mod(pair.stepSize).isZero()) {
      throw new ValidationException(
        `Quantity must be a multiple of step size (${pair.stepSize.toString()})`,
      );
    }
    if (qty.lt(pair.minQuantity)) {
      throw new ValidationException(
        `Quantity must be at least min quantity (${pair.minQuantity.toString()})`,
      );
    }
    return qty;
  }

  private async findLatestTradePrice(
    tx: PrismaTx,
    tradingPairId: string,
  ): Promise<Prisma.Decimal | null> {
    const lastTrade = await tx.trade?.findFirst?.({
      where: { tradingPairId, settledAt: { not: null } },
      orderBy: { matchedAt: 'desc' },
      select: { executionPrice: true },
    });
    return lastTrade?.executionPrice ?? null;
  }

  private async computeQuoteBudgetOrderSizing(
    tx: PrismaTx,
    pair: {
      id: string;
      symbol: string;
      tickSize: Prisma.Decimal;
      stepSize: Prisma.Decimal;
      minQuantity: Prisma.Decimal;
      minNotional: Prisma.Decimal;
    },
    rawQuoteAmount: Prisma.Decimal,
    asks: Array<[string, string] | [string, string, string]>,
    overrideRefPrice?: Prisma.Decimal | null,
  ): Promise<{
    quantity: Prisma.Decimal;
    quoteBudget: Prisma.Decimal;
    lockedAmount: Prisma.Decimal;
  }> {
    if (rawQuoteAmount.lte(0)) {
      throw new ValidationException('Quote amount must be greater than zero');
    }
    if (rawQuoteAmount.lt(pair.minNotional)) {
      throw new ValidationException(
        `Order notional must be at least min notional (${pair.minNotional.toString()})`,
      );
    }

    let refPrice: Prisma.Decimal | null =
      overrideRefPrice ??
      (asks.length > 0 ? new Prisma.Decimal(asks[0][0]) : null);
    if (!refPrice) {
      refPrice = await this.findLatestTradePrice(tx, pair.id);
    }
    if (!refPrice || refPrice.lte(0)) {
      throw new ValidationException(
        `No reference market price available for ${pair.symbol}`,
      );
    }

    // Đặt giới hạn base qty đủ lớn (floor price = 50% giá tham chiếu) để Go Engine khớp hết budget
    const floorPrice = Prisma.Decimal.max(refPrice.mul('0.5'), pair.tickSize);
    const upperQty = this.floorToStep(
      rawQuoteAmount.div(floorPrice),
      pair.stepSize,
    );
    if (upperQty.lt(pair.minQuantity)) {
      throw new ValidationException(
        `Budget too small for min quantity (${pair.minQuantity.toString()})`,
      );
    }

    const quoteBudget = rawQuoteAmount.toDecimalPlaces(
      18,
      Prisma.Decimal.ROUND_DOWN,
    );
    return {
      quantity: upperQty,
      quoteBudget,
      lockedAmount: quoteBudget,
    };
  }

  private async enqueueCancelOrderCommand(
    tx: PrismaTx,
    tradingPairId: string,
    market: string,
    orderId: string,
    userId: string,
  ): Promise<void> {
    await enqueueEngineCommandOutboxEvent(tx, {
      messageType: 'CancelOrder',
      tradingPairId,
      payload: {
        tradingPairId,
        market,
        orderId,
        userId,
        requestedBy: 'USER',
        requestedAt: new Date().toISOString(),
      },
    });
  }

  private validateLimitConstraints(
    price: Prisma.Decimal | null,
    qty: Prisma.Decimal | null,
    pair: {
      tickSize: Prisma.Decimal;
      stepSize: Prisma.Decimal;
      minQuantity: Prisma.Decimal;
      minNotional: Prisma.Decimal;
    },
    stopPrice?: Prisma.Decimal | null,
  ): { price: Prisma.Decimal; qty: Prisma.Decimal } {
    if (!price || price.lte(0)) {
      throw new ValidationException('Price must be greater than zero');
    }
    if (!price.mod(pair.tickSize).isZero()) {
      throw new ValidationException(
        `Price must be a multiple of tick size (${pair.tickSize.toString()})`,
      );
    }
    if (stopPrice !== undefined && stopPrice !== null) {
      if (stopPrice.lte(0)) {
        throw new ValidationException('Stop price must be greater than zero');
      }
      if (!stopPrice.mod(pair.tickSize).isZero()) {
        throw new ValidationException(
          `Stop price must be a multiple of tick size (${pair.tickSize.toString()})`,
        );
      }
    }
    const validQty = this.validateQuantityConstraints(qty, pair);
    const quantizedNotional = validQty
      .mul(price)
      .toDecimalPlaces(18, Prisma.Decimal.ROUND_DOWN);
    if (quantizedNotional.lte(0)) {
      throw new ValidationException('Order notional must exceed zero');
    }
    if (validQty.mul(price).lt(pair.minNotional)) {
      throw new ValidationException(
        `Order notional (price * quantity) must be at least min notional (${pair.minNotional.toString()})`,
      );
    }
    return { price, qty: validQty };
  }

  private async validatePairReady(normalizedSymbol: string) {
    const pairMeta = await this.prismaService.tradingPair.findUnique({
      where: { symbol: normalizedSymbol },
      include: {
        baseAsset: {
          select: {
            id: true,
            symbol: true,
            status: true,
            tradingEnabled: true,
          },
        },
        quoteAsset: {
          select: {
            id: true,
            symbol: true,
            status: true,
            tradingEnabled: true,
          },
        },
      },
    });
    if (!pairMeta) throw new MarketNotFoundException();
    if (pairMeta.status === TradingPairStatus.SUSPENDED)
      throw new MarketSuspendedException();
    if (pairMeta.status !== TradingPairStatus.READY)
      throw new MarketNotReadyException();

    if (
      pairMeta.baseAsset.status !== AssetStatus.ACTIVE ||
      !pairMeta.baseAsset.tradingEnabled ||
      pairMeta.quoteAsset.status !== AssetStatus.ACTIVE ||
      !pairMeta.quoteAsset.tradingEnabled
    ) {
      throw new ValidationException(
        `Trading is currently disabled for ${normalizedSymbol}`,
      );
    }

    return pairMeta;
  }

  // đặt lệnh (LIMIT, MARKET, STOP_LIMIT & TRAILING_STOP)
  async placeOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOrderDto,
  ) {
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

    const pairMeta = await this.validatePairReady(normalizedSymbol);
    const cachedBook =
      isMarket || isTrailingStop
        ? await readCachedOrderBook<CachedOrderBookSnapshot>(
            this.redis,
            pairMeta.symbol,
            pairMeta.id,
          )
        : null;

    return this.prismaService.$transaction(
      async (tx) => {
        const pair = pairMeta;
        const limitPrice =
          !isMarket && dto.price ? new Prisma.Decimal(dto.price) : null;
        const stopPrice =
          isStopLimit && dto.stopPrice
            ? new Prisma.Decimal(dto.stopPrice)
            : null;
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
        let quoteBudgetMode = Boolean(isMarket && isBuy && rawQuoteAmount);

        let quantity: Prisma.Decimal;
        let lockedAmount: Prisma.Decimal;
        let quoteBudget: Prisma.Decimal | null = null;

        if (isTrailingStop) {
          if (!callbackRate || callbackRate.lte(0) || callbackRate.gt(20)) {
            throw new ValidationException(
              'Callback rate must be > 0 and <= 20 (%) for TRAILING_STOP orders',
            );
          }
          if (activationPrice) {
            if (activationPrice.lte(0)) {
              throw new ValidationException(
                'Activation price must be greater than zero',
              );
            }
            if (!activationPrice.mod(pair.tickSize).isZero()) {
              throw new ValidationException(
                `Activation price must be a multiple of tick size (${pair.tickSize.toString()})`,
              );
            }
          }

          if (!isBuy) {
            const validQty = this.validateQuantityConstraints(rawQty, pair);
            if (limitPrice) {
              this.validateLimitConstraints(limitPrice, validQty, pair);
            } else {
              const refSellPrice =
                activationPrice ??
                (cachedBook?.bids?.length
                  ? new Prisma.Decimal(cachedBook.bids[0][0])
                  : await this.findLatestTradePrice(tx, pair.id));
              if (
                refSellPrice &&
                validQty.mul(refSellPrice).lt(pair.minNotional)
              ) {
                throw new ValidationException(
                  `Estimated order notional must be at least min notional (${pair.minNotional.toString()})`,
                );
              }
            }
            quantity = validQty;
            lockedAmount = validQty;
          } else if (limitPrice) {
            const validated = this.validateLimitConstraints(
              limitPrice,
              rawQty,
              pair,
            );
            quantity = validated.qty;
            lockedAmount = validated.price.mul(quantity);
          } else if (rawQuoteAmount) {
            const sized = await this.computeQuoteBudgetOrderSizing(
              tx,
              pair,
              rawQuoteAmount,
              cachedBook?.asks ?? [],
              activationPrice,
            );
            quoteBudgetMode = true;
            quantity = sized.quantity;
            quoteBudget = sized.quoteBudget;
            lockedAmount = sized.lockedAmount;
          } else {
            throw new ValidationException(
              'BUY TRAILING_STOP requires either quoteAmount or limit price + quantity',
            );
          }
        } else if (!isMarket) {
          if (isStopLimit && !stopPrice) {
            throw new ValidationException(
              'Stop price is required for STOP_LIMIT orders',
            );
          }
          const validated = this.validateLimitConstraints(
            limitPrice,
            rawQty,
            pair,
            isStopLimit ? stopPrice : undefined,
          );
          quantity = validated.qty;
          lockedAmount = isBuy ? validated.price.mul(quantity) : quantity;
        } else {
          // MARKET order
          if (isBuy && rawQuoteAmount) {
            const asks = cachedBook?.asks ?? [];
            if (cachedBook && asks.length === 0) {
              throw new ValidationException(
                `No sell liquidity available in ${pair.symbol} orderbook`,
              );
            }
            const sized = await this.computeQuoteBudgetOrderSizing(
              tx,
              pair,
              rawQuoteAmount,
              asks,
            );
            quantity = sized.quantity;
            quoteBudget = sized.quoteBudget;
            lockedAmount = sized.lockedAmount;
          } else {
            quantity = this.validateQuantityConstraints(rawQty, pair);

            if (isBuy) {
              const asks = cachedBook?.asks ?? [];
              if (cachedBook && asks.length === 0) {
                throw new ValidationException(
                  `No sell liquidity available in ${pair.symbol} orderbook`,
                );
              }

              let remainingToPrice = quantity;
              let estimatedCost = new Prisma.Decimal(0);
              let worstSeenAsk: Prisma.Decimal | null = null;

              for (const lvl of asks) {
                const lvlPrice = new Prisma.Decimal(lvl[0]);
                const lvlQty = new Prisma.Decimal(lvl[1]);
                worstSeenAsk = lvlPrice;
                const take = Prisma.Decimal.min(remainingToPrice, lvlQty);
                estimatedCost = estimatedCost.plus(take.mul(lvlPrice));
                remainingToPrice = remainingToPrice.minus(take);
                if (remainingToPrice.lte(0)) break;
              }

              if (!worstSeenAsk) {
                worstSeenAsk = await this.findLatestTradePrice(tx, pair.id);
              }

              if (!worstSeenAsk || worstSeenAsk.lte(0)) {
                throw new ValidationException(
                  `No reference market price available for ${pair.symbol}`,
                );
              }

              if (remainingToPrice.gt(0)) {
                estimatedCost = estimatedCost.plus(
                  remainingToPrice.mul(worstSeenAsk),
                );
              }

              if (estimatedCost.lt(pair.minNotional)) {
                throw new ValidationException(
                  `Estimated order notional must be at least min notional (${pair.minNotional.toString()})`,
                );
              }

              const bufferedCost = estimatedCost
                .mul('1.05')
                .toDecimalPlaces(18, Prisma.Decimal.ROUND_UP);

              const quoteWallet = await tx.wallet.findUnique({
                where: {
                  userId_assetId: { userId, assetId: pair.quoteAssetId },
                },
                select: { availableBalance: true },
              });
              if (
                quoteWallet &&
                quoteWallet.availableBalance.gte(estimatedCost) &&
                quoteWallet.availableBalance.lt(bufferedCost)
              ) {
                quoteBudget = quoteWallet.availableBalance;
              } else {
                quoteBudget = bufferedCost;
              }
              lockedAmount = quoteBudget;
            } else {
              // MARKET SELL
              const bids = cachedBook?.bids ?? [];
              if (cachedBook && bids.length === 0) {
                throw new ValidationException(
                  `No buy liquidity available in ${pair.symbol} orderbook`,
                );
              }
              const refBidPrice =
                bids.length > 0
                  ? new Prisma.Decimal(bids[0][0])
                  : await this.findLatestTradePrice(tx, pair.id);
              if (
                refBidPrice &&
                quantity.mul(refBidPrice).lt(pair.minNotional)
              ) {
                throw new ValidationException(
                  `Estimated notional must be at least min notional (${pair.minNotional.toString()})`,
                );
              }
              lockedAmount = quantity;
            }
          }
        }

        const existing = await tx.order.findUnique({
          where: {
            userId_idempotencyKey: {
              userId,
              idempotencyKey,
            },
          },
        });

        const payLoadHash = hashOrderPayload(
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

        if (existing) {
          if (existing.idempotencyPayloadHash !== payLoadHash) {
            throw new IdempotencyConflictException();
          }
          return {
            orderId: existing.id,
            status: existing.status,
          };
        }

        const lockedAssetId = isBuy ? pair.quoteAssetId : pair.baseAssetId;

        const wallet = await findWalletByAssetIdOrThrow(
          tx,
          userId,
          lockedAssetId,
        );

        await this.walletBalanceService.moveAvailableToLocked(tx, {
          walletId: wallet.id,
          amount: lockedAmount,
          operationId: orderId,
          referenceType: ReferenceType.ORDER,
          referenceId: orderId,
        });

        const orderSeq = await nextOrderSequence(tx, pair.id);

        const order = await tx.order.create({
          data: {
            id: orderId,
            userId,
            tradingPairId: pair.id,
            side: dto.side,
            type: dto.type,
            timeInForce,
            status: OrderStatus.PENDING,
            price: limitPrice,
            stopPrice,
            quoteBudget,
            callbackRate,
            activationPrice,
            quantity,
            filledQuantity: new Prisma.Decimal(0),
            remainingQuantity: quantity,
            lockedAssetId,
            lockedAmount,
            remainingLockedAmount: lockedAmount,
            orderSequence: orderSeq,
            idempotencyKey,
            idempotencyPayloadHash: payLoadHash,
          },
        });

        await enqueueEngineCommandOutboxEvent(tx, {
          messageType: 'PlaceOrder',
          tradingPairId: pair.id,
          payload: {
            tradingPairId: pair.id,
            market: pair.symbol,
            orderId: order.id,
            userId,
            side: dto.side,
            type: dto.type,
            timeInForce,
            price: (limitPrice ?? new Prisma.Decimal(0)).toFixed(18),
            ...(stopPrice ? { stopPrice: stopPrice.toFixed(18) } : {}),
            ...(callbackRate ? { callbackRate: callbackRate.toFixed(4) } : {}),
            ...(activationPrice
              ? { activationPrice: activationPrice.toFixed(18) }
              : {}),
            quantity: quantity.toFixed(18),
            maxQuoteBudget: (quoteBudget ?? new Prisma.Decimal(0)).toFixed(18),
            quoteBudgetMode,
            orderSequence: orderSeq.toString(),
            createdAt: new Date().toISOString(),
          },
        });

        return { orderId: order.id, status: order.status };
      },
      { timeout: 10_000 },
    );
  }

  async placeOcoOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOcoOrderDto,
  ) {
    const normalizedSymbol = dto.symbol.trim().toUpperCase();
    const pairMeta = await this.validatePairReady(normalizedSymbol);
    const isBuy = dto.side === OrderSide.BUY;
    const limitTIF = dto.timeInForce ?? TimeInForce.GTC;

    return this.prismaService.$transaction(
      async (tx) => {
        const quantity = new Prisma.Decimal(dto.quantity);
        const limitPrice = new Prisma.Decimal(dto.limitPrice);
        const stopPrice = new Prisma.Decimal(dto.stopPrice);
        const stopLimitPrice = new Prisma.Decimal(dto.stopLimitPrice);

        this.validateLimitConstraints(limitPrice, quantity, pairMeta);
        this.validateLimitConstraints(
          stopLimitPrice,
          quantity,
          pairMeta,
          stopPrice,
        );

        if (!isBuy && limitPrice.lte(stopPrice)) {
          throw new ValidationException(
            'SELL OCO requires limitPrice > stopPrice',
          );
        }
        if (isBuy && limitPrice.gte(stopPrice)) {
          throw new ValidationException(
            'BUY OCO requires limitPrice < stopPrice',
          );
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

        const existing = await tx.order.findUnique({
          where: {
            userId_idempotencyKey: {
              userId,
              idempotencyKey,
            },
          },
        });
        if (existing) {
          if (existing.idempotencyPayloadHash !== payloadHash) {
            throw new IdempotencyConflictException();
          }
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
    );
  }

  async cancelOrder(userId: string, orderId: string) {
    return this.prismaService.$transaction(async (tx: PrismaTx) => {
      const rows = await tx.$queryRaw<CancelOrderRow[]>`
        SELECT o.id, o.user_id, o.status, o.trading_pair_id,
               tp.symbol as market
        FROM orders o
        JOIN trading_pairs tp ON tp.id = o.trading_pair_id
        WHERE o.id = ${orderId}::uuid
        FOR UPDATE OF o
      `;

      const order = rows[0];
      if (!order || order.user_id !== userId)
        throw new OrderNotFoundException();

      const cancellableStatuses: OrderStatus[] = [
        OrderStatus.PENDING,
        OrderStatus.TRIGGER_PENDING,
        OrderStatus.OPEN,
        OrderStatus.PARTIALLY_FILLED,
      ];
      const statusUpper = order.status.toUpperCase() as OrderStatus;
      if (!cancellableStatuses.includes(statusUpper))
        throw new OrderNotCancellableException();

      await tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.CANCEL_PENDING },
      });

      await this.enqueueCancelOrderCommand(
        tx,
        order.trading_pair_id,
        order.market,
        orderId,
        userId,
      );
      return { orderId, status: OrderStatus.CANCEL_PENDING };
    });
  }

  async cancelAllOrders(
    userId: string,
    symbol?: string,
  ): Promise<CancelAllOrdersResult> {
    const normalizedSymbol = symbol?.trim().toUpperCase();

    return this.prismaService.$transaction(
      async (tx: PrismaTx) => {
        const rows = normalizedSymbol
          ? await tx.$queryRaw<CancelOrderRow[]>`
              SELECT o.id, o.user_id, o.status, o.trading_pair_id, o.oco_group_id, tp.symbol as market
              FROM orders o
              JOIN trading_pairs tp ON tp.id = o.trading_pair_id
              WHERE o.user_id = ${userId}::uuid
                AND tp.symbol = ${normalizedSymbol}
                AND o.status IN ('PENDING', 'TRIGGER_PENDING', 'OPEN', 'PARTIALLY_FILLED')
              ORDER BY o.trading_pair_id ASC, o.id ASC
              FOR UPDATE OF o
            `
          : await tx.$queryRaw<CancelOrderRow[]>`
              SELECT o.id, o.user_id, o.status, o.trading_pair_id, o.oco_group_id, tp.symbol as market
              FROM orders o
              JOIN trading_pairs tp ON tp.id = o.trading_pair_id
              WHERE o.user_id = ${userId}::uuid
                AND o.status IN ('PENDING', 'TRIGGER_PENDING', 'OPEN', 'PARTIALLY_FILLED')
              ORDER BY o.trading_pair_id ASC, o.id ASC
              FOR UPDATE OF o
            `;

        if (rows.length === 0) {
          return { cancelledCount: 0, orderIds: [] };
        }

        const orderIds = rows.map((r) => r.id);

        await tx.order.updateMany({
          where: { id: { in: orderIds } },
          data: { status: OrderStatus.CANCEL_PENDING },
        });

        for (const row of rows) {
          await this.enqueueCancelOrderCommand(
            tx,
            row.trading_pair_id,
            row.market,
            row.id,
            userId,
          );
        }

        this.logger.log(
          `Queued CancelAll (${rows.length} order(s)) for user ${userId}${normalizedSymbol ? ` symbol=${normalizedSymbol}` : ''}`,
        );

        return { cancelledCount: rows.length, orderIds };
      },
      { timeout: 15_000 },
    );
  }

  private async releaseAmendLockIfOwned(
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
      const current = await this.redis.get(lockKey);
      if (current === lockToken) {
        await this.redis.del(lockKey);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to release amend lock ${lockKey}`,
        error as Error,
      );
    }
  }

  async amendOrder(userId: string, orderId: string, dto: AmendOrderDto) {
    if (!dto.price && !dto.quantity) {
      throw new ValidationException(
        'At least one of price or quantity must be provided',
      );
    }

    const acquiredAmendLock: { key: string | null; token: string | null } = {
      key: null,
      token: null,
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
        if (order.tradingPair.status === TradingPairStatus.SUSPENDED) {
          throw new MarketSuspendedException();
        }
        if (order.tradingPair.status !== TradingPairStatus.READY) {
          throw new MarketNotReadyException();
        }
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

        this.validateLimitConstraints(newPrice, newQuantity, order.tradingPair);

        const newRemaining = newQuantity.minus(order.filledQuantity);
        const isBuy = order.side === OrderSide.BUY;
        let requiredLock: Prisma.Decimal;
        if (!isBuy) {
          requiredLock = newRemaining;
        } else {
          const targetAtNoFill = newPrice.mul(newRemaining);
          const targetAtMaxFill =
            newPrice.lt(oldPrice) && newQuantity.gt(order.quantity)
              ? oldPrice
                  .mul(order.remainingQuantity)
                  .plus(newPrice.mul(newQuantity.minus(order.quantity)))
              : targetAtNoFill;
          requiredLock = Prisma.Decimal.max(targetAtNoFill, targetAtMaxFill);
        }

        const preLockedDelta = requiredLock.gt(order.remainingLockedAmount)
          ? requiredLock.minus(order.remainingLockedAmount)
          : new Prisma.Decimal(0);

        if (this.redis) {
          const lockKey = `amend:inflight:${order.id}`;
          const lockToken = uuidv7();
          const locked = await this.redis.set(
            lockKey,
            lockToken,
            'EX',
            30,
            'NX',
          );
          if (locked !== 'OK') {
            throw new ConflictException(
              'An amend request for this order is already pending',
            );
          }
          acquiredAmendLock.key = lockKey;
          acquiredAmendLock.token = lockToken;
        }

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
        await this.releaseAmendLockIfOwned(
          acquiredAmendLock.key,
          acquiredAmendLock.token,
        );
      }
      throw error;
    }
  }
}
