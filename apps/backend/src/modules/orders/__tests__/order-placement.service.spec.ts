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
import { ValidationException, hashOrderPayload } from '../../../common';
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

function createPlacementHarness(opts?: {
  pair?: typeof BASE_PAIR;
  walletRow?: Record<string, unknown>;
  orderFindUnique?: jest.Mock;
  orderCreate?: jest.Mock;
  redisGet?: jest.Mock;
}) {
  const lockedCalls: Array<{ amount: Prisma.Decimal }> = [];
  const moveAvailableToLocked = jest.fn(
    (_tx: unknown, params: { amount: Prisma.Decimal }) => {
      lockedCalls.push(params);
      return Promise.resolve({});
    },
  );
  const outboxCalls: Array<{
    data: { messageType: string; payload: Record<string, unknown> };
  }> = [];
  const outboxCreate = jest.fn(
    (args: {
      data: { messageType: string; payload: Record<string, unknown> };
    }) => {
      outboxCalls.push(args);
      return Promise.resolve({});
    },
  );
  const orderCreate =
    opts?.orderCreate ??
    jest.fn().mockResolvedValue({
      id: '01900000-0000-7000-8000-000000000001',
      status: OrderStatus.PENDING,
    });

  const tx = {
    order: {
      findUnique: opts?.orderFindUnique ?? jest.fn().mockResolvedValue(null),
      create: orderCreate,
    },
    wallet: {
      findUnique: jest
        .fn()
        .mockResolvedValue(opts?.walletRow ?? { id: 'wallet-usdt' }),
    },
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ nextval: 1n }])
      .mockResolvedValueOnce([{ nextval: 5n }]),
    outboxEvent: { create: outboxCreate },
  };
  const prisma = {
    tradingPair: {
      findUnique: jest.fn().mockResolvedValue(opts?.pair ?? BASE_PAIR),
    },
    $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  } as unknown as PrismaService;
  const redis = opts?.redisGet
    ? ({ get: opts.redisGet } as unknown as Redis)
    : undefined;
  const service = new OrderPlacementService(
    prisma,
    { moveAvailableToLocked } as unknown as WalletBalanceService,
    redis,
  );
  return {
    service,
    tx,
    moveAvailableToLocked,
    lockedCalls,
    outboxCreate,
    outboxCalls,
    orderCreate,
  };
}

describe('OrderPlacementService (LIMIT, MARKET, STOP_LIMIT, TRAILING_STOP)', () => {
  it('rejects order placement if base or quote asset is INACTIVE or tradingEnabled=false', async () => {
    const { service } = createPlacementHarness({
      pair: {
        ...BASE_PAIR,
        baseAsset: { ...BASE_PAIR.baseAsset, tradingEnabled: false },
      },
    });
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
    const { service, moveAvailableToLocked, outboxCalls } =
      createPlacementHarness({
        redisGet: jest
          .fn()
          .mockResolvedValue(
            JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
          ),
      });

    const res = await service.placeOrder('user-1', 'idem-mkt-1', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quoteAmount: '120',
    });

    expect(res.status).toBe(OrderStatus.PENDING);
    expect(moveAvailableToLocked).toHaveBeenCalledTimes(1);
    expect(outboxCalls[0]?.data.messageType).toBe('PlaceOrder');
    expect(outboxCalls[0]?.data.payload).toMatchObject({
      type: 'MARKET',
      maxQuoteBudget: '120.000000000000000000',
      quoteBudgetMode: true,
    });
  });

  it('places MARKET BUY by base quantity with 5% slippage buffer lock', async () => {
    const { service, lockedCalls, outboxCalls } = createPlacementHarness({
      walletRow: {
        id: 'wallet-usdt',
        availableBalance: new Prisma.Decimal('10000'),
      },
      redisGet: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
        ),
    });

    await service.placeOrder('user-1', 'idem-mkt-qty', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quantity: '0.1',
    });

    expect(lockedCalls[0]?.amount).toEqual(new Prisma.Decimal('6300'));
    expect(outboxCalls[0]?.data.payload).toMatchObject({
      type: 'MARKET',
      quoteBudgetMode: false,
      maxQuoteBudget: '6300.000000000000000000',
    });
  });

  it('rejects MARKET orders with POST_ONLY time-in-force', async () => {
    const { service } = createPlacementHarness();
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
    const { service } = createPlacementHarness();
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
    const { service, outboxCalls } = createPlacementHarness();
    await service.placeOrder('user-1', 'idem-limit-po', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
      timeInForce: TimeInForce.POST_ONLY,
      price: '59000',
      quantity: '0.1',
    });
    expect(outboxCalls[0]?.data.payload.timeInForce).toBe('POST_ONLY');
  });

  it('places STOP_LIMIT BUY order with stopPrice and pre-locks quote amount', async () => {
    const { service, tx, moveAvailableToLocked, orderCreate, outboxCalls } =
      createPlacementHarness();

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
    expect(outboxCalls[0]?.data.payload).toMatchObject({
      type: 'STOP_LIMIT',
      stopPrice: '61000.000000000000000000',
    });
  });

  it('retries quoteAmount MARKET BUY idempotently even when best ask price shifts between calls', async () => {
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

    const { service, moveAvailableToLocked, outboxCreate } =
      createPlacementHarness({
        orderFindUnique: findOrder,
        orderCreate,
        redisGet: jest
          .fn()
          .mockResolvedValueOnce(
            JSON.stringify({ asks: [['60000', '1.0']], bids: [] }),
          )
          .mockResolvedValueOnce(
            JSON.stringify({ asks: [['61500', '1.0']], bids: [] }),
          ),
      });

    const payload = {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
      quoteAmount: '120',
    };
    const first = await service.placeOrder('user-1', 'idem-qbm-retry', payload);
    const retry = await service.placeOrder('user-1', 'idem-qbm-retry', payload);

    expect(first).toEqual({
      orderId: 'ord-qbm-idem',
      status: OrderStatus.PENDING,
    });
    expect(retry).toEqual(first);
    expect(moveAvailableToLocked).toHaveBeenCalledTimes(1);
    expect(outboxCreate).toHaveBeenCalledTimes(1);
  });

  it('rejects SELL TRAILING_STOP whose estimated notional is below minNotional', async () => {
    const { service } = createPlacementHarness();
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

  it('handles concurrent P2002 Idempotency-Key collision without throwing 500', async () => {
    const payloadHash = hashOrderPayload(
      'BTC_USDT',
      OrderSide.BUY,
      OrderType.LIMIT,
      new Prisma.Decimal('60000'),
      new Prisma.Decimal('0.01'),
      null,
      TimeInForce.GTC,
      null,
      null,
      null,
    );
    const p2002Error = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      { code: 'P2002', clientVersion: 'test' },
    );
    const prisma = {
      tradingPair: { findUnique: jest.fn().mockResolvedValue(BASE_PAIR) },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'existing-race-order',
          status: OrderStatus.OPEN,
          idempotencyPayloadHash: payloadHash,
        }),
      },
      $transaction: jest.fn().mockRejectedValue(p2002Error),
    } as unknown as PrismaService;

    const svc = new OrderPlacementService(
      prisma,
      {} as unknown as WalletBalanceService,
    );
    const res = await svc.placeOrder('user-1', 'race-idem', {
      symbol: 'BTC_USDT',
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
      price: '60000',
      quantity: '0.01',
    });
    expect(res).toEqual({
      orderId: 'existing-race-order',
      status: OrderStatus.OPEN,
    });
  });
});
