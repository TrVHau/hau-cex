import type { Order, WsOrderBookUpdate, WsOrderUpdated } from '../../types/index.ts';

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
