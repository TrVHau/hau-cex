jest.mock('uuid', () => {
  let seq = 1;
  return {
    v7: () => `01900000-0000-7000-8000-${String(seq++).padStart(12, '0')}`,
  };
});

import {
  OrderSide,
  OrderStatus,
  OrderType as PrismaOrderType,
  Prisma,
  TradingPairStatus,
} from '../../generated/prisma';
import { ValidationException, type PrismaTx } from '../../common';
import { OrderCancellationService } from '../engine-events/order-cancellation.service';
import type { WalletBalanceService } from '../wallets/wallet-balance.service';
import { OrdersService } from './orders.service';

describe('OCO & Trailing Stop Backend Accounting (P4-7A & P4-7B)', () => {
  const pairFixture = {
    id: 'pair-btc-usdt',
    symbol: 'BTC_USDT',
    status: TradingPairStatus.READY,
    baseAssetId: 'asset-btc',
    quoteAssetId: 'asset-usdt',
    tickSize: new Prisma.Decimal('0.01'),
    stepSize: new Prisma.Decimal('0.00001'),
    minQuantity: new Prisma.Decimal('0.0001'),
    minNotional: new Prisma.Decimal('5'),
    baseAsset: {
      id: 'asset-btc',
      symbol: 'BTC',
      status: 'ACTIVE',
      tradingEnabled: true,
    },
    quoteAsset: {
      id: 'asset-usdt',
      symbol: 'USDT',
      status: 'ACTIVE',
      tradingEnabled: true,
    },
  };

  it('places BUY OCO with single shared pool lock = max(limitPrice, stopLimitPrice) * qty', async () => {
    const orderCreate = jest.fn().mockResolvedValue({});
    const outboxCreate = jest.fn().mockResolvedValue({});
    const moveAvailableToLocked = jest.fn().mockResolvedValue(undefined);

    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 10n }])
        .mockResolvedValueOnce([{ nextval: 11n }])
        .mockResolvedValueOnce([{ nextval: 42n }]),
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({ id: 'wallet-usdt-1' }),
      },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(pairFixture) },
      $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    };

    const svc = new OrdersService(
      prisma as never,
      { moveAvailableToLocked } as unknown as WalletBalanceService,
    );

    const res = await svc.placeOcoOrder('user-1', 'oco-idem-1', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      quantity: '0.5',
      limitPrice: '55000',
      stopPrice: '62000',
      stopLimitPrice: '63000',
    });

    expect(res.status).toBe(OrderStatus.PENDING);
    // Max(55000, 63000) * 0.5 = 31500 locked ONCE
    expect(moveAvailableToLocked).toHaveBeenCalledTimes(1);
    expect(moveAvailableToLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'wallet-usdt-1',
        amount: new Prisma.Decimal('31500'),
      }),
    );

    // Primary LIMIT leg holds 31500 lock; secondary STOP_LIMIT leg starts with 0 lock
    expect(orderCreate).toHaveBeenCalledTimes(2);
    const firstCall = (
      orderCreate.mock.calls[0] as [{ data: Record<string, unknown> }]
    )[0].data;
    const secondCall = (
      orderCreate.mock.calls[1] as [{ data: Record<string, unknown> }]
    )[0].data;
    expect(firstCall.lockedAmount).toEqual(new Prisma.Decimal('31500'));
    expect(secondCall.lockedAmount).toEqual(new Prisma.Decimal(0));
    expect(firstCall.ocoGroupId).toBe(secondCall.ocoGroupId);

    expect(outboxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ messageType: 'PlaceOco' }) as unknown,
      }),
    );
  });

  it('rejects SELL OCO when limitPrice <= stopPrice', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(pairFixture) },
      $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn({})),
    };
    const svc = new OrdersService(prisma as never, {} as WalletBalanceService);

    await expect(
      svc.placeOcoOrder('user-1', 'oco-bad', {
        symbol: 'BTC_USDT',
        side: OrderSide.SELL,
        quantity: '0.1',
        limitPrice: '58000',
        stopPrice: '60000',
        stopLimitPrice: '59500',
      }),
    ).rejects.toThrow(ValidationException);
  });

  it('transfers OCO locked balance directly from limit leg to triggered stop leg without unlocking', async () => {
    const moveLockedToAvailable = jest.fn();
    const cancelSvc = new OrderCancellationService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'limit-leg',
          linkedOrderId: 'stop-leg',
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'limit-leg',
          status: OrderStatus.OPEN,
          remainingLockedAmount: new Prisma.Decimal('12000'),
        }),
        update: orderUpdate,
      },
    } as unknown as PrismaTx;

    await cancelSvc.handleOrderCancelled(
      {
        orderId: 'limit-leg',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        cancelledQuantity: '0.2',
        reasonCode: 'OCO_STOP_TRIGGERED',
        cancelledAt: new Date().toISOString(),
      },
      tx,
    );

    expect(moveLockedToAvailable).not.toHaveBeenCalled();
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'limit-leg' },
      data: {
        status: OrderStatus.CANCELLED,
        remainingLockedAmount: new Prisma.Decimal(0),
      },
    });
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'stop-leg' },
      data: {
        lockedAmount: { increment: new Prisma.Decimal('12000') },
        remainingLockedAmount: { increment: new Prisma.Decimal('12000') },
      },
    });
  });

  it('places SELL TRAILING_STOP order and rejects invalid callbackRate > 20%', async () => {
    const orderCreate = jest.fn().mockResolvedValue({
      id: 'ord-trail',
      status: OrderStatus.PENDING,
    });
    const outboxCreate = jest.fn().mockResolvedValue({});
    const moveAvailableToLocked = jest.fn().mockResolvedValue(undefined);

    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 15n }])
        .mockResolvedValueOnce([{ nextval: 99n }]),
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({ id: 'wallet-btc-1' }),
      },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(pairFixture) },
      $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    };

    const svc = new OrdersService(
      prisma as never,
      { moveAvailableToLocked } as unknown as WalletBalanceService,
    );

    await expect(
      svc.placeOrder('user-1', 'trail-bad', {
        symbol: 'BTC_USDT',
        side: OrderSide.SELL,
        type: PrismaOrderType.TRAILING_STOP as never,
        quantity: '0.2',
        callbackRate: '25',
      }),
    ).rejects.toThrow(ValidationException);

    const ok = await svc.placeOrder('user-1', 'trail-ok', {
      symbol: 'BTC_USDT',
      side: OrderSide.SELL,
      type: PrismaOrderType.TRAILING_STOP as never,
      quantity: '0.2',
      callbackRate: '2.5',
      activationPrice: '65000',
    });

    expect(ok.status).toBe(OrderStatus.PENDING);
    expect(moveAvailableToLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'wallet-btc-1',
        amount: new Prisma.Decimal('0.2'),
      }),
    );
    expect(orderCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: PrismaOrderType.TRAILING_STOP,
          callbackRate: new Prisma.Decimal('2.5'),
          activationPrice: new Prisma.Decimal('65000'),
        }) as unknown,
      }),
    );
  });
});
