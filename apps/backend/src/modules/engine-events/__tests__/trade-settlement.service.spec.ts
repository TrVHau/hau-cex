import { OrderStatus, Prisma } from '../../../generated/prisma';
import { PrismaTx, ReferenceType } from '../../../common';
import { WalletBalanceService } from '../../wallets/services/wallet-balance.service';
import { syncLinkedOcoStopOrderRemaining } from '../helpers/trade-settlement.helper';
import { TradeSettlementService } from '../services/trade-settlement.service';

describe('TradeSettlementService (P0-3)', () => {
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
        findUnique: jest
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
        findUnique: jest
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

  it('syncLinkedOcoStopOrderRemaining updates both quantity and remainingQuantity to preserve DB CHECK invariant', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { order: { updateMany } } as unknown as PrismaTx;

    await syncLinkedOcoStopOrderRemaining(
      tx,
      { ocoGroupId: 'oco-1', linkedOrderId: 'stop-leg-1' },
      new Prisma.Decimal('0.6'),
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'stop-leg-1',
        status: {
          in: [OrderStatus.TRIGGER_PENDING, OrderStatus.CANCEL_PENDING],
        },
      },
      data: {
        quantity: new Prisma.Decimal('0.6'),
        remainingQuantity: new Prisma.Decimal('0.6'),
      },
    });
  });
});
