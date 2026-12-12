import { ConflictException } from '@nestjs/common';
import { Redis } from 'ioredis';
import {
  AssetStatus,
  OrderSide,
  OrderStatus,
  OrderType,
  Prisma,
  TimeInForce,
  TradingPairStatus,
} from '../../generated/prisma';
import { PrismaTx, ValidationException } from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WalletBalanceService } from '../wallets/wallet-balance.service';
import { OrdersService } from './orders.service';
import { OrderCancellationService } from '../engine-events/order-cancellation.service';

jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

const BASE_PAIR = {
  id: 'pair-btc-usdt',
  symbol: 'BTC_USDT',
  baseAssetId: 'asset-btc',
  quoteAssetId: 'asset-usdt',
  tickSize: new Prisma.Decimal('0.01'),
  stepSize: new Prisma.Decimal('0.0001'),
  minQuantity: new Prisma.Decimal('0.0001'),
  minNotional: new Prisma.Decimal('10'),
  status: TradingPairStatus.READY,
  baseAsset: {
    id: 'asset-btc',
    symbol: 'BTC',
    status: AssetStatus.ACTIVE,
    tradingEnabled: true,
  },
  quoteAsset: {
    id: 'asset-usdt',
    symbol: 'USDT',
    status: AssetStatus.ACTIVE,
    tradingEnabled: true,
  },
};

describe('OrdersService P2 (MARKET orders, Asset guards, Cancel All)', () => {
  it('rejects order placement if base or quote asset is INACTIVE or tradingEnabled=false', async () => {
    const prisma = {
      tradingPair: {
        findUnique: jest.fn().mockResolvedValue({
          ...BASE_PAIR,
          baseAsset: { ...BASE_PAIR.baseAsset, tradingEnabled: false },
        }),
      },
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {} as WalletBalanceService);
    await expect(
      service.placeOrder('user-1', 'idem-1', {
        symbol: 'BTC_USDT',
        side: OrderSide.BUY,
        type: OrderType.LIMIT,
        price: '60000',
        quantity: '0.01',
      }),
    ).rejects.toThrow(ValidationException);
  });

  it('places MARKET BUY by quoteAmount locking exact budget and setting quoteBudgetMode=true', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const outboxCreateCalls: Array<{
      data: {
        messageType: string;
        payload: {
          type: string;
          maxQuoteBudget: string;
          quoteBudgetMode: boolean;
        };
      };
    }> = [];
    const outboxCreate = jest.fn(
      (args: {
        data: {
          messageType: string;
          payload: {
            type: string;
            maxQuoteBudget: string;
            quoteBudgetMode: boolean;
          };
        };
      }) => {
        outboxCreateCalls.push(args);
        return Promise.resolve({});
      },
    );
    const orderCreate = jest.fn().mockResolvedValue({
      id: '01900000-0000-7000-8000-000000000001',
      status: OrderStatus.PENDING,
    });

    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 1n }])
        .mockResolvedValueOnce([{ nextval: 5n }]),
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const redis = {
      get: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
        ),
    } as unknown as Redis;

    const service = new OrdersService(
      prisma,
      { moveAvailableToLocked } as unknown as WalletBalanceService,
      redis,
    );

    const res = await service.placeOrder('user-1', 'idem-mkt-1', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quoteAmount: '120',
    });

    expect(res.status).toBe(OrderStatus.PENDING);
    expect(moveAvailableToLocked).toHaveBeenCalledTimes(1);
    expect(outboxCreateCalls[0]?.data.messageType).toBe('PlaceOrder');
    expect(outboxCreateCalls[0]?.data.payload).toMatchObject({
      type: 'MARKET',
      maxQuoteBudget: '120.000000000000000000',
      quoteBudgetMode: true,
    });
  });

  it('OrderCancellationService transitions MARKET_BUDGET_SPENT to FILLED and unlocks residual dust', async () => {
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ord-1' }]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-1',
          userId: 'user-1',
          status: OrderStatus.PARTIALLY_FILLED,
          filledQuantity: new Prisma.Decimal('0.002'),
          remainingLockedAmount: new Prisma.Decimal('0.45'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
    } as unknown as PrismaTx;

    const svc = new OrderCancellationService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    await svc.handleOrderCancelled(
      {
        orderId: 'ord-1',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        cancelledQuantity: '0.001',
        reasonCode: 'MARKET_BUDGET_SPENT',
        cancelledAt: new Date().toISOString(),
      },
      tx,
    );

    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-1' },
      data: {
        status: OrderStatus.FILLED,
        remainingLockedAmount: new Prisma.Decimal(0),
      },
    });
    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ amount: new Prisma.Decimal('0.45') }),
    );
  });

  it('places MARKET BUY by base quantity with 5% slippage buffer lock', async () => {
    const moveAvailableToLockedCalls: Array<{ amount: Prisma.Decimal }> = [];
    const moveAvailableToLocked = jest.fn(
      (_tx: unknown, params: { amount: Prisma.Decimal }) => {
        moveAvailableToLockedCalls.push(params);
        return Promise.resolve({});
      },
    );
    const outboxCreateCalls: Array<{
      data: {
        payload: {
          type: string;
          quoteBudgetMode: boolean;
          maxQuoteBudget: string;
        };
      };
    }> = [];
    const outboxCreate = jest.fn(
      (args: {
        data: {
          payload: {
            type: string;
            quoteBudgetMode: boolean;
            maxQuoteBudget: string;
          };
        };
      }) => {
        outboxCreateCalls.push(args);
        return Promise.resolve({});
      },
    );
    const orderCreate = jest.fn().mockResolvedValue({
      id: '01900000-0000-7000-8000-000000000001',
      status: OrderStatus.PENDING,
    });

    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'wallet-usdt',
          availableBalance: new Prisma.Decimal('10000'),
        }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 2n }])
        .mockResolvedValueOnce([{ nextval: 6n }]),
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const redis = {
      get: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
        ),
    } as unknown as Redis;

    const service = new OrdersService(
      prisma,
      { moveAvailableToLocked } as unknown as WalletBalanceService,
      redis,
    );

    await service.placeOrder('user-1', 'idem-mkt-qty', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quantity: '0.1',
    });

    // 0.1 * 60000 = 6000; +5% buffer = 6300
    expect(moveAvailableToLockedCalls[0]?.amount).toEqual(
      new Prisma.Decimal('6300'),
    );
    expect(outboxCreateCalls[0]?.data.payload).toMatchObject({
      type: 'MARKET',
      quoteBudgetMode: false,
      maxQuoteBudget: '6300.000000000000000000',
    });
  });

  it('cancelAllOrders sets CANCEL_PENDING and emits CancelOrder outbox events', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const outboxCreate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([
          {
            id: 'ord-1',
            user_id: 'user-1',
            trading_pair_id: 'pair-1',
            status: 'OPEN',
            market: 'BTC_USDT',
          },
          {
            id: 'ord-2',
            user_id: 'user-1',
            trading_pair_id: 'pair-1',
            status: 'PARTIALLY_FILLED',
            market: 'BTC_USDT',
          },
        ])
        .mockResolvedValueOnce([{ nextval: 10n }])
        .mockResolvedValueOnce([{ nextval: 11n }]),
      order: { updateMany },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {} as WalletBalanceService);
    const res = await service.cancelAllOrders('user-1', 'BTC_USDT');

    expect(res).toEqual({ cancelledCount: 2, orderIds: ['ord-1', 'ord-2'] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ord-1', 'ord-2'] } },
      data: { status: OrderStatus.CANCEL_PENDING },
    });
    expect(outboxCreate).toHaveBeenCalledTimes(2);
  });

  it('rejects MARKET orders with POST_ONLY time-in-force', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {} as WalletBalanceService);
    await expect(
      service.placeOrder('user-1', 'idem-mkt-postonly', {
        symbol: 'BTC_USDT',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
        timeInForce: TimeInForce.POST_ONLY,
        quoteAmount: '50',
      }),
    ).rejects.toThrow(ValidationException);
  });

  it('rejects MARKET orders with FOK or GTC time-in-force', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {} as WalletBalanceService);
    await expect(
      service.placeOrder('user-1', 'idem-mkt-fok', {
        symbol: 'BTC_USDT',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
        timeInForce: TimeInForce.FOK,
        quoteAmount: '50',
      }),
    ).rejects.toThrow(ValidationException);
    await expect(
      service.placeOrder('user-1', 'idem-mkt-gtc', {
        symbol: 'BTC_USDT',
        side: OrderSide.SELL,
        type: OrderType.MARKET,
        timeInForce: TimeInForce.GTC,
        quantity: '0.1',
      }),
    ).rejects.toThrow(ValidationException);
  });

  it('forwards explicit TimeInForce (POST_ONLY) for LIMIT orders into DB & outbox', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const outboxPayloads: Array<{ timeInForce?: string }> = [];
    const outboxCreate = jest.fn(
      (args: { data: { payload: { timeInForce?: string } } }) => {
        outboxPayloads.push(args.data.payload);
        return Promise.resolve({});
      },
    );
    const orderCreate = jest.fn().mockResolvedValue({
      id: '01900000-0000-7000-8000-000000000001',
      status: OrderStatus.PENDING,
    });

    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: { findUnique: jest.fn().mockResolvedValue({ id: 'w-usdt' }) },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 3n }])
        .mockResolvedValueOnce([{ nextval: 7n }]),
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await service.placeOrder('user-1', 'idem-limit-po', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
      timeInForce: TimeInForce.POST_ONLY,
      price: '59000',
      quantity: '0.1',
    });

    expect(outboxPayloads[0]?.timeInForce).toBe('POST_ONLY');
  });

  it('places STOP_LIMIT BUY order with stopPrice and pre-locks quote amount', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const orderCreate = jest.fn().mockResolvedValue({
      id: '01900000-0000-7000-8000-000000000001',
      status: OrderStatus.PENDING,
    });
    const outboxPayloads: Array<{ type?: string; stopPrice?: string }> = [];
    const outboxCreate = jest.fn(
      (args: { data: { payload: { type?: string; stopPrice?: string } } }) => {
        outboxPayloads.push(args.data.payload);
        return Promise.resolve({});
      },
    );

    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: orderCreate,
      },
      wallet: { findUnique: jest.fn().mockResolvedValue({ id: 'w-usdt' }) },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 4n }])
        .mockResolvedValueOnce([{ nextval: 8n }]),
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await service.placeOrder('user-1', 'idem-stop-1', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.STOP_LIMIT,
      stopPrice: '61000',
      price: '61500',
      quantity: '0.1',
    });

    expect(moveAvailableToLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ amount: new Prisma.Decimal('6150') }),
    );
    expect(orderCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'STOP_LIMIT',
          stopPrice: new Prisma.Decimal('61000'),
        }) as unknown,
      }),
    );
    expect(outboxPayloads[0]).toMatchObject({
      type: 'STOP_LIMIT',
      stopPrice: '61000.000000000000000000',
    });
  });

  it('amendOrder pre-locks extra BUY collateral and emits AmendOrder outbox command', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const outboxPayloads: Array<{
      price?: string;
      quantity?: string;
      preLockedDelta?: string;
    }> = [];
    const outboxCreate = jest.fn(
      (args: {
        data: {
          messageType: string;
          payload: {
            price?: string;
            quantity?: string;
            preLockedDelta?: string;
          };
        };
      }) => {
        outboxPayloads.push(args.data.payload);
        return Promise.resolve({});
      },
    );

    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ nextval: 9n }])
        .mockResolvedValueOnce([{ nextval: 12n }]),
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-open-1',
          userId: 'user-1',
          tradingPairId: 'pair-1',
          side: OrderSide.BUY,
          type: 'LIMIT',
          status: OrderStatus.OPEN,
          price: new Prisma.Decimal('60000'),
          quantity: new Prisma.Decimal('0.1'),
          filledQuantity: new Prisma.Decimal('0'),
          remainingQuantity: new Prisma.Decimal('0.1'),
          lockedAssetId: 'asset-usdt',
          lockedAmount: new Prisma.Decimal('6000'),
          remainingLockedAmount: new Prisma.Decimal('6000'),
          tradingPair: {
            ...BASE_PAIR,
            symbol: 'BTC_USDT',
            status: 'READY',
          },
        }),
        update: orderUpdate,
      },
      wallet: { findUnique: jest.fn().mockResolvedValue({ id: 'w-usdt' }) },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    const res = await service.amendOrder('user-1', 'ord-open-1', {
      price: '65000',
    });

    expect(res).toEqual({ orderId: 'ord-open-1', status: OrderStatus.OPEN });
    expect(moveAvailableToLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ amount: new Prisma.Decimal('500') }),
    );
    expect(outboxPayloads[0]).toMatchObject({
      price: '65000.000000000000000000',
      quantity: '0.100000000000000000',
      preLockedDelta: '500.000000000000000000',
    });
  });

  it('amendOrder rejects concurrent amend when pending AmendOrder outbox event exists', async () => {
    const moveAvailableToLocked = jest.fn();
    const outboxCreate = jest.fn();
    const outboxFindFirst = jest
      .fn()
      .mockResolvedValue({ id: 'outbox-pending-amend' });

    const tx = {
      $queryRaw: jest.fn().mockResolvedValueOnce([]),
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-open-1',
          userId: 'user-1',
          tradingPairId: 'pair-1',
          side: OrderSide.BUY,
          type: 'LIMIT',
          status: OrderStatus.OPEN,
          price: new Prisma.Decimal('60000'),
          quantity: new Prisma.Decimal('0.1'),
          filledQuantity: new Prisma.Decimal('0'),
          remainingQuantity: new Prisma.Decimal('0.1'),
          lockedAssetId: 'asset-usdt',
          lockedAmount: new Prisma.Decimal('6000'),
          remainingLockedAmount: new Prisma.Decimal('6000'),
          tradingPair: {
            ...BASE_PAIR,
            symbol: 'BTC_USDT',
            status: 'READY',
          },
        }),
      },
      outboxEvent: { findFirst: outboxFindFirst, create: outboxCreate },
    };

    const prisma = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await expect(
      service.amendOrder('user-1', 'ord-open-1', { price: '59000' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(moveAvailableToLocked).not.toHaveBeenCalled();
    expect(outboxCreate).not.toHaveBeenCalled();
  });

  it('amendOrder rejects when Redis in-flight lock is held and releases lock if tx fails', async () => {
    const buildTx = () => ({
      $queryRaw: jest.fn().mockResolvedValueOnce([]),
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-open-1',
          userId: 'user-1',
          tradingPairId: 'pair-1',
          side: OrderSide.BUY,
          type: 'LIMIT',
          status: OrderStatus.OPEN,
          price: new Prisma.Decimal('60000'),
          quantity: new Prisma.Decimal('0.1'),
          filledQuantity: new Prisma.Decimal('0'),
          remainingQuantity: new Prisma.Decimal('0.1'),
          lockedAssetId: 'asset-usdt',
          lockedAmount: new Prisma.Decimal('6000'),
          remainingLockedAmount: new Prisma.Decimal('6000'),
          tradingPair: {
            ...BASE_PAIR,
            symbol: 'BTC_USDT',
            status: 'READY',
          },
        }),
      },
      wallet: { findUnique: jest.fn().mockResolvedValue({ id: 'w-usdt' }) },
      outboxEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    });

    const prisma1 = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) =>
        cb(buildTx()),
      ),
    } as unknown as PrismaService;
    const lockedSet = jest.fn().mockResolvedValue(null);
    const redisLocked = {
      set: lockedSet,
      get: jest.fn(),
      del: jest.fn(),
    } as unknown as Redis;
    const svcLocked = new OrdersService(
      prisma1,
      { moveAvailableToLocked: jest.fn() } as unknown as WalletBalanceService,
      redisLocked,
    );

    await expect(
      svcLocked.amendOrder('user-1', 'ord-open-1', { price: '59000' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(lockedSet).toHaveBeenCalledWith(
      'amend:inflight:ord-open-1',
      expect.any(String),
      'EX',
      30,
      'NX',
    );

    const prisma2 = {
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) =>
        cb(buildTx()),
      ),
    } as unknown as PrismaService;
    const rollbackDel = jest.fn().mockResolvedValue(1);
    const redisRollback = {
      set: jest.fn().mockResolvedValue('OK'),
      get: jest.fn().mockResolvedValue('01900000-0000-7000-8000-000000000001'),
      del: rollbackDel,
    } as unknown as Redis;
    const svcRollback = new OrdersService(
      prisma2,
      {
        moveAvailableToLocked: jest
          .fn()
          .mockRejectedValue(new Error('wallet balance failed')),
      } as unknown as WalletBalanceService,
      redisRollback,
    );

    await expect(
      svcRollback.amendOrder('user-1', 'ord-open-1', { price: '65000' }),
    ).rejects.toThrow('wallet balance failed');
    expect(rollbackDel).toHaveBeenCalledWith('amend:inflight:ord-open-1');
  });

  it('retries quoteAmount MARKET BUY idempotently even when best ask price shifts between calls', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const outboxCreate = jest.fn().mockResolvedValue({});
    let savedHash = '';
    const orderCreate = jest.fn(
      (args: { data: { idempotencyPayloadHash: string } }) => {
        savedHash = args.data.idempotencyPayloadHash;
        return Promise.resolve({
          id: 'ord-qbm-idem',
          status: OrderStatus.PENDING,
        });
      },
    );
    const findOrder = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(() =>
        Promise.resolve({
          id: 'ord-qbm-idem',
          status: OrderStatus.PENDING,
          idempotencyPayloadHash: savedHash,
        }),
      );

    const tx = {
      order: { findUnique: findOrder, create: orderCreate },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ nextval: 1n }])
        .mockResolvedValueOnce([{ nextval: 2n }]),
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const redis = {
      get: jest
        .fn()
        .mockResolvedValueOnce(
          JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
        )
        .mockResolvedValueOnce(
          JSON.stringify({ asks: [['61500', '1.0']], bids: [] }),
        ),
    } as unknown as Redis;

    const service = new OrdersService(
      prisma,
      { moveAvailableToLocked } as unknown as WalletBalanceService,
      redis,
    );

    const first = await service.placeOrder('user-1', 'idem-qbm-retry', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quoteAmount: '120',
    });
    const retry = await service.placeOrder('user-1', 'idem-qbm-retry', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quoteAmount: '120',
    });

    expect(first).toEqual({
      orderId: 'ord-qbm-idem',
      status: OrderStatus.PENDING,
    });
    expect(retry).toEqual(first);
    expect(moveAvailableToLocked).toHaveBeenCalledTimes(1);
    expect(outboxCreate).toHaveBeenCalledTimes(1);
  });

  it('rejects SELL TRAILING_STOP whose estimated notional is below minNotional', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb({})),
    } as unknown as PrismaService;

    const service = new OrdersService(prisma, {} as WalletBalanceService);
    await expect(
      service.placeOrder('user-1', 'idem-trail-small', {
        symbol: 'BTC_USDT',
        side: OrderSide.SELL,
        type: OrderType.TRAILING_STOP,
        quantity: '0.0001',
        callbackRate: '2',
        activationPrice: '60000',
      }),
    ).rejects.toThrow(ValidationException);
  });
});
