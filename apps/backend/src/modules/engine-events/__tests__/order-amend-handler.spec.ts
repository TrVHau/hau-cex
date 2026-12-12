import { OrderSide, OrderStatus, Prisma } from '../../../generated/prisma';
import { InsufficientBalanceException, PrismaTx } from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { OrderAmendHandlerService } from '../services/order-amend-handler.service';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('OrderAmendHandlerService', () => {
  it('handleOrderAmended refunds excess locked collateral and updates price/qty', async () => {
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-amend-1',
          userId: 'user-1',
          side: OrderSide.BUY,
          status: OrderStatus.OPEN,
          lockedAmount: new Prisma.Decimal('6000'),
          remainingLockedAmount: new Prisma.Decimal('6000'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
    } as unknown as PrismaTx;

    const handler = new OrderAmendHandlerService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    await handler.handleOrderAmended(
      {
        orderId: 'ord-amend-1',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        newPrice: '55000',
        newQuantity: '0.1',
        newRemainingQuantity: '0.1',
        oldPrice: '60000',
        oldQuantity: '0.1',
        amendedAt: '2026-11-30T00:00:00.000Z',
      },
      tx,
    );

    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'wallet-usdt',
        amount: new Prisma.Decimal('500'),
      }),
    );
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-amend-1' },
      data: expect.objectContaining({
        price: new Prisma.Decimal('55000'),
        remainingLockedAmount: new Prisma.Decimal('5500'),
      }) as unknown,
    });
  });

  it('handleAmendOrderRejected refunds preLockedDelta to user wallet', async () => {
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-amend-2',
          userId: 'user-1',
          status: OrderStatus.OPEN,
          lockedAmount: new Prisma.Decimal('6500'),
          remainingLockedAmount: new Prisma.Decimal('6500'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
    } as unknown as PrismaTx;

    const handler = new OrderAmendHandlerService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    await handler.handleAmendOrderRejected(
      {
        orderId: 'ord-amend-2',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        reasonCode: 'POST_ONLY_WOULD_TAKE',
        reason: 'POST_ONLY_WOULD_TAKE',
        preLockedDelta: '500.000000000000000000',
        rejectedAt: '2026-11-30T00:00:00.000Z',
      },
      tx,
    );

    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ amount: new Prisma.Decimal('500') }),
    );
  });

  it('handleOrderAmended locks shortfall when concurrent reject caused locked deficit', async () => {
    const moveAvailableToLocked = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-race',
          userId: 'user-1',
          side: OrderSide.BUY,
          status: OrderStatus.OPEN,
          lockedAmount: new Prisma.Decimal('200'),
          remainingLockedAmount: new Prisma.Decimal('200'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'w-usdt' }),
      },
    } as unknown as PrismaTx;

    const handler = new OrderAmendHandlerService({
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await handler.handleOrderAmended(
      {
        orderId: 'ord-race',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        newPrice: '110',
        newQuantity: '2',
        newRemainingQuantity: '2',
        oldPrice: '100',
        oldQuantity: '2',
        preLockedDelta: '0',
        amendedAt: '2026-12-01T00:00:00.000Z',
      },
      tx,
    );

    expect(moveAvailableToLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ amount: new Prisma.Decimal('20') }),
    );
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-race' },
      data: expect.objectContaining({
        lockedAmount: new Prisma.Decimal('220'),
        remainingLockedAmount: new Prisma.Decimal('220'),
      }) as unknown,
    });
  });

  it('handleOrderAmended schedules SYSTEM CancelOrder instead of throwing on InsufficientBalanceException', async () => {
    const moveAvailableToLocked = jest
      .fn()
      .mockRejectedValue(new InsufficientBalanceException());
    const orderUpdate = jest.fn().mockResolvedValue({});
    const outboxCreate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ nextval: 7n }]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-race-insuff',
          userId: 'user-1',
          side: OrderSide.BUY,
          status: OrderStatus.OPEN,
          lockedAmount: new Prisma.Decimal('200'),
          remainingLockedAmount: new Prisma.Decimal('200'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'w-usdt' }),
      },
      outboxEvent: {
        create: outboxCreate,
      },
    } as unknown as PrismaTx;

    const handler = new OrderAmendHandlerService({
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await expect(
      handler.handleOrderAmended(
        {
          orderId: 'ord-race-insuff',
          tradingPairId: 'pair-1',
          market: 'BTC_USDT',
          newPrice: '110',
          newQuantity: '2',
          newRemainingQuantity: '2',
          oldPrice: '100',
          oldQuantity: '2',
          preLockedDelta: '0',
          amendedAt: '2026-12-01T00:00:00.000Z',
        },
        tx,
      ),
    ).resolves.toBeUndefined();

    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-race-insuff' },
      data: expect.objectContaining({
        status: OrderStatus.CANCEL_PENDING,
        lockedAmount: new Prisma.Decimal('200'),
        remainingLockedAmount: new Prisma.Decimal('200'),
      }) as unknown,
    });
    expect(outboxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        messageType: 'CancelOrder',
        payload: expect.objectContaining({
          orderId: 'ord-race-insuff',
          requestedBy: 'SYSTEM',
        }) as unknown,
      }) as unknown,
    });
  });
});
