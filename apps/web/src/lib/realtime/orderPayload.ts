import Decimal from 'decimal.js';
import type { PlaceOcoOrderRequest, PlaceOrderRequest, TimeInForce } from '../../types/index.ts';

export type OrderFormOrderType = 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';

export type OrderSubmissionPayload =
  | ({ kind: 'SINGLE' } & PlaceOrderRequest)
  | ({ kind: 'OCO' } & PlaceOcoOrderRequest);

function isPositiveDec(raw: string): boolean {
  if (!raw.trim()) return false;
  try {
    return new Decimal(raw.trim()).gt(0);
  } catch {
    return false;
  }
}

export function buildOrderSubmissionPayload(params: {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  side: 'BUY' | 'SELL';
  orderType: OrderFormOrderType;
  timeInForce: TimeInForce;
  marketBuyMode: 'QUOTE' | 'BASE';
  price: string;
  stopPrice: string;
  ocoStopLimitPrice: string;
  callbackRate: string;
  activationPrice: string;
  quantity: string;
  quoteAmount: string;
}): { payload: OrderSubmissionPayload } | { error: string } {
  const {
    symbol,
    baseAsset,
    quoteAsset,
    side,
    orderType,
    timeInForce,
    marketBuyMode,
    price,
    stopPrice,
    ocoStopLimitPrice,
    callbackRate,
    activationPrice,
    quantity,
    quoteAmount,
  } = params;

  if (orderType === 'OCO') {
    if (!price || !stopPrice || !ocoStopLimitPrice || !quantity) {
      return { error: 'Please enter limit price, stop price, stop-limit price, and quantity.' };
    }
    return {
      payload: {
        kind: 'OCO',
        symbol,
        side,
        quantity: quantity.trim(),
        limitPrice: price.trim(),
        stopPrice: stopPrice.trim(),
        stopLimitPrice: ocoStopLimitPrice.trim(),
        timeInForce: timeInForce === 'POST_ONLY' ? 'POST_ONLY' : 'GTC',
      },
    };
  }

  if (orderType === 'TRAILING_STOP') {
    if (side === 'BUY') {
      if (!callbackRate || !isPositiveDec(quoteAmount)) {
        return { error: `Please enter callback rate (%) and ${quoteAsset} budget.` };
      }
      return {
        payload: {
          kind: 'SINGLE',
          symbol,
          side,
          type: 'TRAILING_STOP',
          callbackRate: callbackRate.trim(),
          ...(activationPrice.trim() ? { activationPrice: activationPrice.trim() } : {}),
          quoteAmount: quoteAmount.trim(),
        },
      };
    }
    if (!callbackRate || !isPositiveDec(quantity)) {
      return { error: `Please enter callback rate (%) and ${baseAsset} quantity.` };
    }
    return {
      payload: {
        kind: 'SINGLE',
        symbol,
        side,
        type: 'TRAILING_STOP',
        callbackRate: callbackRate.trim(),
        ...(activationPrice.trim() ? { activationPrice: activationPrice.trim() } : {}),
        quantity: quantity.trim(),
      },
    };
  }

  if (orderType === 'LIMIT' || orderType === 'STOP_LIMIT') {
    if (!price || !quantity || (orderType === 'STOP_LIMIT' && !stopPrice)) {
      return {
        error:
          orderType === 'STOP_LIMIT'
            ? 'Please enter stop price, limit price, and quantity.'
            : 'Please enter price and quantity.',
      };
    }
    return {
      payload: {
        kind: 'SINGLE',
        symbol,
        side,
        type: orderType,
        timeInForce,
        price: price.trim(),
        ...(orderType === 'STOP_LIMIT' ? { stopPrice: stopPrice.trim() } : {}),
        quantity: quantity.trim(),
      },
    };
  }

  if (side === 'BUY' && marketBuyMode === 'QUOTE') {
    if (!isPositiveDec(quoteAmount)) {
      return { error: `Please enter total ${quoteAsset} budget.` };
    }
    return {
      payload: {
        kind: 'SINGLE',
        symbol,
        side,
        type: 'MARKET',
        quoteAmount: quoteAmount.trim(),
      },
    };
  }

  if (!isPositiveDec(quantity)) {
    return { error: `Please enter ${baseAsset} quantity.` };
  }
  return {
    payload: {
      kind: 'SINGLE',
      symbol,
      side,
      type: 'MARKET',
      quantity: quantity.trim(),
    },
  };
}
