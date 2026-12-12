import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Decimal from 'decimal.js';
import {
  applyOrderUpdatedEvent,
  buildOrderSubmissionPayload,
  computeBuyOcoRefPrice,
  estimateBuyTotal,
  estimateSellTotal,
  floorToStep,
  parseOrderBookUpdateTimestamp,
} from '../src/lib/realtimeOrderHelpers.ts';
import type { Order, WsOrderUpdated } from '../src/types/index.ts';

describe('realtimeOrderHelpers (Batch 3 Web regression suite)', () => {
  it('preserves OCO and Trailing Stop metadata in applyOrderUpdatedEvent and removes terminal orders', () => {
    const initial: Order[] = [
      {
        id: 'limit-1',
        symbol: 'BTC_USDT',
        side: 'BUY',
        type: 'LIMIT',
        timeInForce: 'GTC',
        status: 'OPEN',
        price: '62000',
        ocoGroupId: 'oco-group-1',
        linkedOrderId: 'stop-1',
        quantity: '0.1',
        filledQty: '0',
        remainingQty: '0.1',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const trailingUpdate: WsOrderUpdated = {
      orderId: 'trail-1',
      userId: 'user-1',
      symbol: 'BTC_USDT',
      side: 'SELL',
      type: 'TRAILING_STOP',
      timeInForce: 'GTC',
      status: 'TRIGGER_PENDING',
      price: null,
      stopPrice: '63500',
      callbackRate: '5',
      activationPrice: '64000',
      trailingExtremePrice: '66842',
      quantity: '0.05',
      filledQuantity: '0',
      remainingQuantity: '0.05',
      updatedAt: '2026-12-01T00:01:00.000Z',
    };

    const withTrailing = applyOrderUpdatedEvent(initial, trailingUpdate)!;
    assert.equal(withTrailing.length, 2);
    assert.equal(withTrailing[0]?.id, 'trail-1');
    assert.equal(withTrailing[0]?.callbackRate, '5');
    assert.equal(withTrailing[0]?.activationPrice, '64000');
    assert.equal(withTrailing[0]?.trailingExtremePrice, '66842');

    // Existing OCO order updated without repeating ocoGroupId retains cached metadata
    const partialOcoUpdate: WsOrderUpdated = {
      orderId: 'limit-1',
      userId: 'user-1',
      symbol: 'BTC_USDT',
      side: 'BUY',
      type: 'LIMIT',
      timeInForce: 'GTC',
      status: 'PARTIALLY_FILLED',
      price: '62000',
      quantity: '0.1',
      filledQuantity: '0.04',
      remainingQuantity: '0.06',
      updatedAt: '2026-12-01T00:02:00.000Z',
    };

    const withPartialOco = applyOrderUpdatedEvent(withTrailing, partialOcoUpdate)!;
    const updatedOco = withPartialOco.find((o) => o.id === 'limit-1');
    assert.equal(updatedOco?.ocoGroupId, 'oco-group-1');
    assert.equal(updatedOco?.linkedOrderId, 'stop-1');

    // Terminal status removes order from active list
    const filledUpdate: WsOrderUpdated = {
      ...partialOcoUpdate,
      status: 'FILLED',
      filledQuantity: '0.1',
      remainingQuantity: '0',
    };
    const afterFill = applyOrderUpdatedEvent(withPartialOco, filledUpdate)!;
    assert.equal(afterFill.length, 1);
    assert.equal(afterFill[0]?.id, 'trail-1');
  });

  it('parses changedAt ISO timestamp for orderbook updates with numeric and now fallbacks', () => {
    assert.equal(
      parseOrderBookUpdateTimestamp(
        { changedAt: '2026-12-01T12:00:00.000Z' },
        999,
      ),
      Date.parse('2026-12-01T12:00:00.000Z'),
    );
    assert.equal(parseOrderBookUpdateTimestamp({ timestamp: 12345 }, 999), 12345);
    assert.equal(
      parseOrderBookUpdateTimestamp({ changedAt: 'invalid-date' }, 999),
      999,
    );
  });

  it('computes BUY OCO reference price using max(limitPrice, stopLimitPrice) and hides Est. Total on TRAILING_STOP', () => {
    const refWhenStopHigher = computeBuyOcoRefPrice('60000', '66000');
    assert.equal(refWhenStopHigher.toFixed(), '66000');
    assert.equal(refWhenStopHigher.mul(new Decimal('0.5')).toFixed(2), '33000.00');

    const refWhenLimitHigher = computeBuyOcoRefPrice('68000', '65000');
    assert.equal(refWhenLimitHigher.toFixed(), '68000');

    assert.equal(
      estimateBuyTotal({
        orderType: 'OCO',
        marketBuyMode: 'QUOTE',
        buyPrice: '60000',
        buyOcoStopLimitPrice: '70000',
        buyQty: '0.1',
        quotePrec: 2,
      }),
      '7000.00',
    );
    assert.equal(
      estimateBuyTotal({
        orderType: 'TRAILING_STOP',
        marketBuyMode: 'QUOTE',
        buyPrice: '60000',
        buyQty: '0.1',
        quotePrec: 2,
      }),
      null,
    );
    assert.equal(
      estimateSellTotal({
        orderType: 'TRAILING_STOP',
        sellPrice: '72000',
        sellQty: '0.01',
        quotePrec: 2,
      }),
      null,
    );
  });

  it('quantizes steps with floorToStep and builds unified BUY/SELL order payloads', () => {
    assert.equal(floorToStep(new Decimal('1.23456'), '0.001').toFixed(), '1.234');
    assert.equal(floorToStep(new Decimal('0.99999'), '0').toFixed(), '0.99999');

    const buyTrailing = buildOrderSubmissionPayload({
      symbol: 'BTC_USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      side: 'BUY',
      orderType: 'TRAILING_STOP',
      timeInForce: 'GTC',
      marketBuyMode: 'QUOTE',
      price: '',
      stopPrice: '',
      ocoStopLimitPrice: '',
      callbackRate: '2.5',
      activationPrice: '65000',
      quantity: '',
      quoteAmount: '500',
    });
    assert.deepEqual(buyTrailing, {
      payload: {
        kind: 'SINGLE',
        symbol: 'BTC_USDT',
        side: 'BUY',
        type: 'TRAILING_STOP',
        callbackRate: '2.5',
        activationPrice: '65000',
        quoteAmount: '500',
      },
    });

    const sellInvalid = buildOrderSubmissionPayload({
      symbol: 'BTC_USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      side: 'SELL',
      orderType: 'MARKET',
      timeInForce: 'GTC',
      marketBuyMode: 'QUOTE',
      price: '',
      stopPrice: '',
      ocoStopLimitPrice: '',
      callbackRate: '',
      activationPrice: '',
      quantity: '0',
      quoteAmount: '',
    });
    assert.deepEqual(sellInvalid, { error: 'Please enter BTC quantity.' });
  });
});
