import { ConflictException } from '@nestjs/common';
import { Redis } from 'ioredis';
import {
  AssetStatus,
  OrderSide,
  OrderStatus,
  Prisma,
  TradingPairStatus,
} from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { OrderAmendService } from '../services/order-amend.service';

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

describe('OrderAmendService', () => {
  it('pre-locks extra BUY collateral and emits AmendOrder outbox command', async () => {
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

    const service = new OrderAmendService(prisma, {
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

  it('rejects concurrent amend when pending AmendOrder outbox event exists', async () => {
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

    const service = new OrderAmendService(prisma, {
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await expect(
      service.amendOrder('user-1', 'ord-open-1', { price: '59000' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(moveAvailableToLocked).not.toHaveBeenCalled();
    expect(outboxCreate).not.toHaveBeenCalled();
  });

  it('rejects when Redis in-flight lock is held and releases lock if tx fails', async () => {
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
    const svcLocked = new OrderAmendService(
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
    const svcRollback = new OrderAmendService(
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
});
