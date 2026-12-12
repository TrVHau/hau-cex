import { Redis } from 'ioredis';
import {
  AssetStatus,
  OrderSide,
  OrderStatus,
  OrderType,
  Prisma,
  TimeInForce,
  TradingPairStatus,
} from '../../../generated/prisma';
import { ValidationException } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { OrderPlacementService } from '../services/order-placement.service';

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

describe('OrderPlacementService (LIMIT, MARKET, STOP_LIMIT, TRAILING_STOP)', () => {
  it('rejects order placement if base or quote asset is INACTIVE or tradingEnabled=false', async () => {
    const prisma = {
      tradingPair: {
        findUnique: jest.fn().mockResolvedValue({
          ...BASE_PAIR,
          baseAsset: { ...BASE_PAIR.baseAsset, tradingEnabled: false },
        }),
      },
    } as unknown as PrismaService;

    const service = new OrderPlacementService(
      prisma,
      {} as WalletBalanceService,
    );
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

    const service = new OrderPlacementService(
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

    const service = new OrderPlacementService(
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

    expect(moveAvailableToLockedCalls[0]?.amount).toEqual(
      new Prisma.Decimal('6300'),
    );
    expect(outboxCreateCalls[0]?.data.payload).toMatchObject({
      type: 'MARKET',
      quoteBudgetMode: false,
      maxQuoteBudget: '6300.000000000000000000',
    });
  });

  it('rejects MARKET orders with POST_ONLY time-in-force', async () => {
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
    } as unknown as PrismaService;

    const service = new OrderPlacementService(
      prisma,
      {} as WalletBalanceService,
    );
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

    const service = new OrderPlacementService(
      prisma,
      {} as WalletBalanceService,
    );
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

    const service = new OrderPlacementService(prisma, {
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

    const service = new OrderPlacementService(prisma, {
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

    const service = new OrderPlacementService(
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

    const service = new OrderPlacementService(
      prisma,
      {} as WalletBalanceService,
    );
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
