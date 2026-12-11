import { OrderSide, OrderStatus, Prisma } from '../../generated/prisma';
import {
  InsufficientBalanceException,
  PrismaTx,
  ReferenceType,
} from '../../common';
import { WalletBalanceService } from '../wallets/wallet-balance.service';
import { OrderCancellationService } from './order-cancellation.service';
import { TradeSettlementService } from './trade-settlement.service';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('TradeSettlementService & OrderCancellationService (P0-3)', () => {
  const origTreasury = process.env['TREASURY_USER_ID'];

  beforeAll(() => {
    process.env['TREASURY_USER_ID'] = '00000000-0000-7000-8000-000000000099';
  });

  afterAll(() => {
    process.env['TREASURY_USER_ID'] = origTreasury;
  });

  it('refunds BUY price-improvement surplus and clears remainingLockedAmount on full fill', async () => {
    const debitLocked = jest.fn().mockResolvedValue({});
    const creditAvailable = jest.fn().mockResolvedValue({});
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const walletBalance = {
      debitLocked,
      creditAvailable,
      moveLockedToAvailable,
    } as unknown as WalletBalanceService;

    const orderUpdateCalls: Array<{
      where: { id: string };
      data: Record<string, unknown>;
    }> = [];

    const tx = {
      tradingPair: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          baseAssetId: 'asset-btc',
          quoteAssetId: 'asset-usdt',
          makerFeeRate: new Prisma.Decimal('0.001'),
          takerFeeRate: new Prisma.Decimal('0.001'),
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'buy-order-1',
            userId: 'buyer-1',
            status: OrderStatus.OPEN,
            price: new Prisma.Decimal('65000'),
            filledQuantity: new Prisma.Decimal('0'),
            remainingQuantity: new Prisma.Decimal('0.1'),
            remainingLockedAmount: new Prisma.Decimal('6500'),
          })
          .mockResolvedValueOnce({
            id: 'sell-order-1',
            userId: 'seller-1',
            status: OrderStatus.OPEN,
            filledQuantity: new Prisma.Decimal('0'),
            remainingQuantity: new Prisma.Decimal('0.1'),
          }),
        update: jest.fn(
          (args: { where: { id: string }; data: Record<string, unknown> }) => {
            orderUpdateCalls.push(args);
            return Promise.resolve({});
          },
        ),
      },
      trade: {
        create: jest.fn().mockResolvedValue({ id: 'trade-1' }),
      },
      wallet: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce({ id: 'w-buyer-quote' })
          .mockResolvedValueOnce({ id: 'w-buyer-base' })
          .mockResolvedValueOnce({ id: 'w-seller-base' })
          .mockResolvedValueOnce({ id: 'w-seller-quote' }),
        upsert: jest
          .fn()
          .mockResolvedValueOnce({ id: 'w-treasury-base' })
          .mockResolvedValueOnce({ id: 'w-treasury-quote' }),
      },
    } as unknown as PrismaTx;

    const service = new TradeSettlementService(walletBalance);

    await service.settleTrade(
      {
        tradeId: 'trade-1',
        engineMatchId: 'pair-1:2:0',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        tradeSequence: '1',
        matchIndex: 0,
        buyOrderId: 'buy-order-1',
        sellOrderId: 'sell-order-1',
        makerOrderId: 'sell-order-1',
        takerOrderId: 'buy-order-1',
        takerSide: 'BUY',
        executionPrice: '64000',
        executedQuantity: '0.1',
        buyOrderRemainingQuantity: '0',
        sellOrderRemainingQuantity: '0',
        matchedAt: '2026-11-30T00:00:00.000Z',
      },
      'msg-1',
      tx,
    );

    const buyUpdate = orderUpdateCalls.find(
      (u) => u.where.id === 'buy-order-1',
    );
    expect(buyUpdate?.data['status']).toBe(OrderStatus.FILLED);
    expect(
      (buyUpdate?.data['remainingLockedAmount'] as Prisma.Decimal).toString(),
    ).toBe('0');

    expect(debitLocked).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'w-buyer-quote',
        amount: new Prisma.Decimal('6400'),
      }),
    );
    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'w-buyer-quote',
        amount: new Prisma.Decimal('100'),
        referenceType: ReferenceType.ORDER,
        referenceId: 'buy-order-1',
      }),
    );
  });

  it('unlocks partial BUY surplus without releasing unexecuted lock', async () => {
    const debitLocked = jest.fn().mockResolvedValue({});
    const creditAvailable = jest.fn().mockResolvedValue({});
    const moveLockedToAvailable = jest.fn().mockResolvedValue({});
    const walletBalance = {
      debitLocked,
      creditAvailable,
      moveLockedToAvailable,
    } as unknown as WalletBalanceService;

    const orderUpdateCalls: Array<{
      where: { id: string };
      data: Record<string, unknown>;
    }> = [];

    const tx = {
      tradingPair: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          baseAssetId: 'asset-btc',
          quoteAssetId: 'asset-usdt',
          makerFeeRate: new Prisma.Decimal('0.001'),
          takerFeeRate: new Prisma.Decimal('0.001'),
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'buy-order-2',
            userId: 'buyer-1',
            status: OrderStatus.OPEN,
            price: new Prisma.Decimal('65000'),
            filledQuantity: new Prisma.Decimal('0'),
            remainingQuantity: new Prisma.Decimal('1.0'),
            remainingLockedAmount: new Prisma.Decimal('65000'),
          })
          .mockResolvedValueOnce({
            id: 'sell-order-2',
            userId: 'seller-1',
            status: OrderStatus.OPEN,
            filledQuantity: new Prisma.Decimal('0'),
            remainingQuantity: new Prisma.Decimal('0.4'),
          }),
        update: jest.fn(
          (args: { where: { id: string }; data: Record<string, unknown> }) => {
            orderUpdateCalls.push(args);
            return Promise.resolve({});
          },
        ),
      },
      trade: {
        create: jest.fn().mockResolvedValue({ id: 'trade-2' }),
      },
      wallet: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce({ id: 'w-buyer-quote' })
          .mockResolvedValueOnce({ id: 'w-buyer-base' })
          .mockResolvedValueOnce({ id: 'w-seller-base' })
          .mockResolvedValueOnce({ id: 'w-seller-quote' }),
        upsert: jest
          .fn()
          .mockResolvedValueOnce({ id: 'w-treasury-base' })
          .mockResolvedValueOnce({ id: 'w-treasury-quote' }),
      },
    } as unknown as PrismaTx;

    const service = new TradeSettlementService(walletBalance);

    await service.settleTrade(
      {
        tradeId: 'trade-2',
        engineMatchId: 'pair-1:3:0',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        tradeSequence: '2',
        matchIndex: 0,
        buyOrderId: 'buy-order-2',
        sellOrderId: 'sell-order-2',
        makerOrderId: 'sell-order-2',
        takerOrderId: 'buy-order-2',
        takerSide: 'BUY',
        executionPrice: '64000',
        executedQuantity: '0.4',
        buyOrderRemainingQuantity: '0.6',
        sellOrderRemainingQuantity: '0',
        matchedAt: '2026-11-30T00:00:00.000Z',
      },
      'msg-2',
      tx,
    );

    const buyUpdate = orderUpdateCalls.find(
      (u) => u.where.id === 'buy-order-2',
    );
    expect(buyUpdate?.data['status']).toBe(OrderStatus.PARTIALLY_FILLED);
    expect(buyUpdate?.data['remainingLockedAmount']).toEqual({
      decrement: new Prisma.Decimal('26000'),
    });
    expect(moveLockedToAvailable).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        walletId: 'w-buyer-quote',
        amount: new Prisma.Decimal('400'),
      }),
    );
  });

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

    const cancellation = new OrderCancellationService(walletBalance);

    await cancellation.handleOrderRejected(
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
    const cancellation = new OrderCancellationService(
      {} as WalletBalanceService,
    );

    await cancellation.handleOrderTriggerPending(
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

    await cancellation.handleOrderTriggered(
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

    const cancellation = new OrderCancellationService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    await cancellation.handleOrderAmended(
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

    const cancellation = new OrderCancellationService({
      moveLockedToAvailable,
    } as unknown as WalletBalanceService);

    await cancellation.handleAmendOrderRejected(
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

  it('skips settlement idempotently when engineMatchId already exists from pre-ACK replay', async () => {
    const debitLocked = jest.fn();
    const tradeCreate = jest.fn();
    const tx = {
      trade: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'existing-trade',
          executedQuantity: new Prisma.Decimal('0.1'),
          executionPrice: new Prisma.Decimal('64000'),
        }),
        create: tradeCreate,
      },
    } as unknown as PrismaTx;

    const service = new TradeSettlementService({
      debitLocked,
    } as unknown as WalletBalanceService);

    await service.settleTrade(
      {
        tradeId: 'replay-trade-id',
        engineMatchId: 'pair-1:2:0',
        tradingPairId: 'pair-1',
        market: 'BTC_USDT',
        tradeSequence: '1',
        matchIndex: 0,
        buyOrderId: 'buy-1',
        sellOrderId: 'sell-1',
        makerOrderId: 'sell-1',
        takerOrderId: 'buy-1',
        takerSide: 'BUY',
        executionPrice: '64000',
        executedQuantity: '0.1',
        buyOrderRemainingQuantity: '0',
        sellOrderRemainingQuantity: '0',
        matchedAt: '2026-12-01T00:00:00.000Z',
      },
      'new-msg-id',
      tx,
    );

    expect(tradeCreate).not.toHaveBeenCalled();
    expect(debitLocked).not.toHaveBeenCalled();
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

    const cancellation = new OrderCancellationService({
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await cancellation.handleOrderAmended(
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

    const cancellation = new OrderCancellationService({
      moveAvailableToLocked,
    } as unknown as WalletBalanceService);

    await expect(
      cancellation.handleOrderAmended(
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

    const cancellation = new OrderCancellationService(
      {} as WalletBalanceService,
    );

    await cancellation.handleOrderTriggered(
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
