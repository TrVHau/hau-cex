import apiClient from './client';
import type {
  AmendOrderRequest,
  CursorPaginatedResponse,
  OcoOrderResponse,
  Order,
  OrderTrade,
  PlaceOcoOrderRequest,
  PlaceOrderRequest,
} from '../types';

export interface RawOrderResponse {
  id?: string;
  orderId?: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: Order['type'];
  timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'POST_ONLY';
  status: Order['status'];
  price: string | null;
  stopPrice?: string | null;
  quoteBudget?: string | null;
  ocoGroupId?: string | null;
  linkedOrderId?: string | null;
  callbackRate?: string | null;
  activationPrice?: string | null;
  trailingExtremePrice?: string | null;
  quantity: string;
  filledQuantity?: string;
  filledQty?: string;
  remainingQuantity?: string;
  remainingQty?: string;
  lockedAmount?: string;
  remainingLockedAmount?: string;
  createdAt: string;
  updatedAt: string;
}

export function normalizeOrder(raw: RawOrderResponse | Record<string, unknown>): Order {
  const r = raw as RawOrderResponse;
  const id = r.id || r.orderId || '';
  return {
    id,
    symbol: r.symbol || '',
    side: r.side || 'BUY',
    type: r.type || 'LIMIT',
    timeInForce: r.timeInForce || 'GTC',
    status: r.status || 'PENDING',
    price: r.price !== undefined && r.price !== null ? String(r.price) : null,
    stopPrice:
      r.stopPrice !== undefined && r.stopPrice !== null
        ? String(r.stopPrice)
        : null,
    quoteBudget:
      r.quoteBudget !== undefined && r.quoteBudget !== null
        ? String(r.quoteBudget)
        : null,
    ocoGroupId: r.ocoGroupId ?? null,
    linkedOrderId: r.linkedOrderId ?? null,
    callbackRate:
      r.callbackRate !== undefined && r.callbackRate !== null
        ? String(r.callbackRate)
        : null,
    activationPrice:
      r.activationPrice !== undefined && r.activationPrice !== null
        ? String(r.activationPrice)
        : null,
    trailingExtremePrice:
      r.trailingExtremePrice !== undefined && r.trailingExtremePrice !== null
        ? String(r.trailingExtremePrice)
        : null,
    quantity: String(r.quantity ?? '0'),
    filledQty: String(r.filledQty ?? r.filledQuantity ?? '0'),
    remainingQty: String(r.remainingQty ?? r.remainingQuantity ?? '0'),
    createdAt: r.createdAt || new Date().toISOString(),
    updatedAt: r.updatedAt || new Date().toISOString(),
  };
}

function extractOrdersList(
  rawData: { items?: RawOrderResponse[]; data?: RawOrderResponse[] } | RawOrderResponse[],
): RawOrderResponse[] {
  return Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData?.items)
      ? rawData.items
      : Array.isArray(rawData?.data)
        ? rawData.data
        : [];
}

export const ordersApi = {
  async getOrdersPaginated(params?: {
    symbol?: string;
    limit?: number;
    cursor?: string;
  }): Promise<CursorPaginatedResponse<Order>> {
    const res = await apiClient.get<
      | CursorPaginatedResponse<RawOrderResponse>
      | { items?: RawOrderResponse[]; nextCursor?: string | null; hasMore?: boolean }
      | RawOrderResponse[]
    >('/orders', { params });
    const rawData = res.data;
    const list = extractOrdersList(rawData);
    const paginated = Array.isArray(rawData) ? null : rawData;
    return {
      items: list.map(normalizeOrder),
      nextCursor: paginated?.nextCursor ?? null,
      hasMore: Boolean(paginated?.hasMore),
    };
  },

  async getOrders(params?: { symbol?: string; limit?: number; cursor?: string }): Promise<Order[]> {
    const res = await ordersApi.getOrdersPaginated(params);
    return res.items;
  },

  async getActiveOrders(symbol?: string): Promise<Order[]> {
    const res = await apiClient.get<{ items?: RawOrderResponse[]; data?: RawOrderResponse[] } | RawOrderResponse[]>('/orders/active', {
      params: symbol ? { symbol } : undefined,
    });
    return extractOrdersList(res.data).map(normalizeOrder);
  },

  async getOrderTrades(orderId: string): Promise<OrderTrade[]> {
    const res = await apiClient.get<OrderTrade[]>(`/orders/${orderId}/trades`);
    return Array.isArray(res.data) ? res.data : [];
  },

  async getUserTradesPaginated(params?: {
    symbol?: string;
    limit?: number;
    cursor?: string;
  }): Promise<CursorPaginatedResponse<OrderTrade>> {
    const res = await apiClient.get<CursorPaginatedResponse<OrderTrade>>('/orders/trades/me', {
      params,
    });
    const raw = res.data;
    return {
      items: Array.isArray(raw?.items) ? raw.items : [],
      nextCursor: raw?.nextCursor ?? null,
      hasMore: Boolean(raw?.hasMore),
    };
  },

  async getMyExecutedTrades(symbol?: string): Promise<OrderTrade[]> {
    const page = await ordersApi.getUserTradesPaginated({ symbol, limit: 50 });
    return page.items;
  },

  async placeOrder(data: PlaceOrderRequest, idempotencyKey: string): Promise<Order> {
    const res = await apiClient.post<RawOrderResponse>('/orders', data, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return normalizeOrder(res.data);
  },

  async placeOcoOrder(
    data: PlaceOcoOrderRequest,
    idempotencyKey: string,
  ): Promise<OcoOrderResponse> {
    const res = await apiClient.post<OcoOrderResponse>('/orders/oco', data, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return res.data;
  },

  async cancelOrder(orderId: string): Promise<void> {
    await apiClient.post(`/orders/${orderId}/cancel`);
  },

  async cancelAllOrders(symbol?: string): Promise<{ cancelledCount: number; orderIds: string[] }> {
    const res = await apiClient.delete<{ cancelledCount: number; orderIds: string[] }>('/orders', {
      params: symbol ? { symbol } : undefined,
    });
    return res.data;
  },

  async amendOrder(orderId: string, data: AmendOrderRequest): Promise<Order> {
    const res = await apiClient.patch<RawOrderResponse>(`/orders/${orderId}`, data);
    return normalizeOrder(res.data);
  },
};
