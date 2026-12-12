import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx, ReferenceType } from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { OrderLifecycleHandlerService } from '../services/order-lifecycle-handler.service';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('OrderLifecycleHandlerService', () => {
  it('unlocks locked balance when OrderRejected is handled', async () => {
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const walletBalance = {
      moveLockedToAvailable,
    } as unknown as WalletBalanceService;

    const orderUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-rej-1',
          userId: 'user-1',
          status: OrderStatus.PENDING,
          filledQuantity: new Prisma.Decimal('0'),
          remainingLockedAmount: new Prisma.Decimal('1500'),
          lockedAssetId: 'asset-usdt',
        }),
        update: orderUpdate,
      },
      wallet: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet-usdt' }),
      },
    } as unknown as PrismaTx;

    const handler = new OrderLifecycleHandlerService(walletBalance);

    await handler.handleOrderRejected(
      {
        orderId: 'ord-rej-1',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        reasonCode: 'MARKET_NOT_READY',
        reason: 'MARKET_NOT_READY',
        rejectedAt: '2026-11-30T00:00:00.000Z',
      },
      tx,
    );

    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'ord-rej-1' },
      data: {
        status: OrderStatus.REJECTED,
        remainingLockedAmount: new Prisma.Decimal(0),
      },
    });
    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'wallet-usdt',
        amount: new Prisma.Decimal('1500'),
        referenceType: ReferenceType.ORDER,
        referenceId: 'ord-rej-1',
      }),
    );
  });

  it('transitions STOP_LIMIT order TRIGGER_PENDING -> OPEN via OrderTriggerPending & OrderTriggered', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { order: { updateMany } } as unknown as PrismaTx;
    const handler = new OrderLifecycleHandlerService(
      {} as WalletBalanceService,
    );

    await handler.handleOrderTriggerPending(
      {
        orderId: 'stop-1',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        stopPrice: '61000',
        triggerDirection: 'GTE',
        createdAt: '2026-11-30T00:00:00.000Z',
      },
      tx,
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'stop-1', status: OrderStatus.PENDING },
      data: { status: OrderStatus.TRIGGER_PENDING },
    });

    await handler.handleOrderTriggered(
      {
        orderId: 'stop-1',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        triggerPrice: '61000',
        triggeredAt: '2026-11-30T00:00:01.000Z',
      },
      tx,
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'stop-1',
        status: {
          in: [
            OrderStatus.PENDING,
            OrderStatus.TRIGGER_PENDING,
            OrderStatus.CANCEL_PENDING,
          ],
        },
      },
      data: { status: OrderStatus.OPEN },
    });
  });

  it('handleOrderTriggered preserves CANCEL_PENDING when cancelAll raced with stop trigger', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'stop-race',
          status: OrderStatus.CANCEL_PENDING,
        }),
        updateMany,
      },
    } as unknown as PrismaTx;

    const handler = new OrderLifecycleHandlerService(
      {} as WalletBalanceService,
    );

    await handler.handleOrderTriggered(
      {
        orderId: 'stop-race',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        triggerPrice: '45000',
        ocoGroupId: 'oco-g1',
        synchronizedQuantity: '0.3',
        triggeredAt: '2026-12-01T00:00:00.000Z',
      },
      tx,
    );

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: OrderStatus.CANCEL_PENDING,
          remainingQuantity: new Prisma.Decimal('0.3'),
        }) as unknown,
      }),
    );
  });
});
