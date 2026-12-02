import Decimal from 'decimal.js';
import type {
  Order,
  PlaceOcoOrderRequest,
  PlaceOrderRequest,
  TimeInForce,
  WsOrderBookUpdate,
  WsOrderUpdated,
} from '../types/index.ts';

export const ACTIVE_ORDER_STATUSES = new Set([
  'PENDING',
  'TRIGGER_PENDING',
  'OPEN',
  'PARTIALLY_FILLED',
  'CANCEL_PENDING',
]);

/** Parse matching-engine `changedAt` ISO timestamp (fallback to numeric `timestamp` or `now`). */
export function parseOrderBookUpdateTimestamp(
  data: Pick<WsOrderBookUpdate, 'changedAt' | 'timestamp'>,
  now: number = Date.now(),
): number {
  const parsed = data.changedAt
    ? Date.parse(data.changedAt)
    : (data.timestamp ?? now);
  return Number.isFinite(parsed) ? parsed : now;
}

/**
 * Apply an `order.updated` WS event to the active-orders query cache while
 * preserving OCO (`ocoGroupId`, `linkedOrderId`) and trailing-stop fields.
 */
export function applyOrderUpdatedEvent(
  old: Order[] | undefined,
  data: WsOrderUpdated,
): Order[] | undefined {
  if (!old) return old;
  const existing = old.find((o) => o.id === data.orderId);
  if (!ACTIVE_ORDER_STATUSES.has(data.status)) {
    return old.filter((o) => o.id !== data.orderId);
  }
  const nextOrder: Order = {
    id: data.orderId,
    symbol: data.symbol,
    side: data.side,
    type: data.type,
    timeInForce: data.timeInForce,
    status: data.status,
    price: data.price,
    stopPrice: data.stopPrice ?? null,
    quoteBudget: existing?.quoteBudget ?? null,
    ocoGroupId: data.ocoGroupId ?? existing?.ocoGroupId ?? null,
    linkedOrderId: data.linkedOrderId ?? existing?.linkedOrderId ?? null,
    callbackRate: data.callbackRate ?? existing?.callbackRate ?? null,
    activationPrice: data.activationPrice ?? existing?.activationPrice ?? null,
    trailingExtremePrice:
      data.trailingExtremePrice ?? existing?.trailingExtremePrice ?? null,
    quantity: data.quantity,
    filledQty: data.filledQuantity,
    remainingQty: data.remainingQuantity,
    createdAt: existing?.createdAt ?? data.updatedAt,
    updatedAt: data.updatedAt,
  };
  if (existing) {
    return old.map((o) => (o.id === data.orderId ? nextOrder : o));
  }
  return [nextOrder, ...old];
}

/** Compute conservative BUY OCO price reference (`max(limitPrice, stopLimitPrice)`). */
export function computeBuyOcoRefPrice(
  limitPrice?: string | null,
  stopLimitPrice?: string | null,
): Decimal {
  const lp = new Decimal(limitPrice || '0');
  const slp = new Decimal(stopLimitPrice || '0');
  return Decimal.max(lp, slp);
}

export function estimateBuyTotal(params: {
  orderType: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
  marketBuyMode: 'QUOTE' | 'BASE';
  buyPrice?: string;
  buyOcoStopLimitPrice?: string;
  buyQty?: string;
  marketRefPrice?: string | null;
  quotePrec: number;
}): string | null {
  try {
    const { orderType, marketBuyMode, buyPrice, buyOcoStopLimitPrice, buyQty, marketRefPrice, quotePrec } = params;
    if (!buyQty) return null;
    if (orderType === 'OCO' && (buyPrice || buyOcoStopLimitPrice)) {
      const maxPrice = computeBuyOcoRefPrice(buyPrice, buyOcoStopLimitPrice);
      if (maxPrice.gt(0)) {
        return maxPrice.mul(new Decimal(buyQty)).toFixed(quotePrec);
      }
      return null;
    }
    if ((orderType === 'LIMIT' || orderType === 'STOP_LIMIT') && buyPrice) {
      return new Decimal(buyPrice).mul(new Decimal(buyQty)).toFixed(quotePrec);
    }
    if (orderType === 'MARKET' && marketBuyMode === 'BASE' && marketRefPrice) {
      return new Decimal(buyQty).mul(new Decimal(marketRefPrice)).toFixed(quotePrec);
    }
  } catch {
    // ignore
  }
  return null;
}

export function estimateSellTotal(params: {
  orderType: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
  sellPrice?: string;
  sellQty?: string;
  marketRefPrice?: string | null;
  quotePrec: number;
}): string | null {
  try {
    const { orderType, sellPrice, sellQty, marketRefPrice, quotePrec } = params;
    if (!sellQty) return null;
    if ((orderType === 'LIMIT' || orderType === 'STOP_LIMIT' || orderType === 'OCO') && sellPrice) {
      return new Decimal(sellPrice).mul(new Decimal(sellQty)).toFixed(quotePrec);
    }
    if (orderType === 'MARKET' && marketRefPrice) {
      return new Decimal(sellQty).mul(new Decimal(marketRefPrice)).toFixed(quotePrec);
    }
  } catch {
    // ignore
  }
  return null;
}

export function floorToStep(val: Decimal, step: string): Decimal {
  try {
    const s = new Decimal(step || '0.0001');
    if (s.lte(0)) return val;
    return val.toNearest(s, Decimal.ROUND_DOWN);
  } catch {
    return val;
  }
}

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
