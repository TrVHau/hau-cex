import type {
  OrderSide,
  OrderStatus,
  OrderType,
  TimeInForce,
} from './enums.js';

export type TradeSideLike = OrderSide;

export interface CreateOrderRequestDto {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  timeInForce?: TimeInForce;
  price?: string;
  stopPrice?: string;
  quantity?: string;
  quoteAmount?: string;
  callbackRate?: string;
  activationPrice?: string;
}

export interface CreateOcoOrderRequestDto {
  symbol: string;
  side: OrderSide;
  quantity: string;
  limitPrice: string;
  stopPrice: string;
  stopLimitPrice: string;
  timeInForce?: TimeInForce;
}

export interface OcoOrderResponseDto {
  ocoGroupId: string;
  limitOrderId: string;
  stopOrderId: string;
  status: string;
}

export interface AmendOrderRequestDto {
  price?: string;
  quantity?: string;
}

export interface OrderResponseDto {
  orderId: string;
  id?: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  timeInForce: TimeInForce;
  status: OrderStatus;
  price: string | null;
  stopPrice?: string | null;
  quoteBudget?: string | null;
  ocoGroupId?: string | null;
  linkedOrderId?: string | null;
  callbackRate?: string | null;
  activationPrice?: string | null;
  trailingExtremePrice?: string | null;
  quantity: string;
  filledQuantity: string;
  remainingQuantity: string;
  lockedAmount: string;
  remainingLockedAmount: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderTradeItemDto {
  id: string;
  orderId?: string;
  symbol?: string;
  side?: OrderSide;
  price: string;
  quantity: string;
  quoteAmount: string;
  fee: string;
  role: 'MAKER' | 'TAKER';
  takerSide: string;
  matchedAt: string;
}

export interface CancelAllOrdersResponseDto {
  cancelledCount: number;
  orderIds: string[];
}

export interface CursorPaginatedDto<T> {
  items: T[];
  nextCursor: string | null;
}
