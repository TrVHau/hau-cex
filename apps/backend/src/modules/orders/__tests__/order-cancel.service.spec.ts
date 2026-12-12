import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { OrderLifecycleHandlerService } from '../../engine-events/services/order-lifecycle-handler.service';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { OrderCancelService } from '../services/order-cancel.service';

jest.mock('uuid', () => ({
  v7: () => '01900000-0000-7000-8000-000000000001',
}));

describe('OrderCancelService & OrderCancellationService', () => {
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

    const service = new OrderCancelService(prisma);
    const res = await service.cancelAllOrders('user-1', 'BTC_USDT');

    expect(res).toEqual({ cancelledCount: 2, orderIds: ['ord-1', 'ord-2'] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ord-1', 'ord-2'] } },
      data: { status: OrderStatus.CANCEL_PENDING },
    });
    expect(outboxCreate).toHaveBeenCalledTimes(2);
  });

  it('OrderLifecycleHandlerService transitions MARKET_BUDGET_SPENT to FILLED and unlocks residual dust', async () => {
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

    const svc = new OrderLifecycleHandlerService({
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
});
