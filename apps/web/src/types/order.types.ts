import type {
  AmendOrderRequestDto,
  CreateOcoOrderRequestDto,
  CreateOrderRequestDto,
  OcoOrderResponseDto,
  OrderResponseDto,
  OrderSide as SharedOrderSide,
  OrderStatus as SharedOrderStatus,
  OrderType as SharedOrderType,
  TimeInForce as SharedTimeInForce,
  WebhookEventType as SharedWebhookEventType,
} from '@hau-cex/shared-types';

export type { OrderResponseDto };

export type OrderSide = SharedOrderSide;
export type OrderType = SharedOrderType;
export type TimeInForce = SharedTimeInForce;
export type OrderStatus = SharedOrderStatus;

export interface Order
  extends Omit<
    OrderResponseDto,
    | 'orderId'
    | 'timeInForce'
    | 'stopPrice'
    | 'quoteBudget'
    | 'ocoGroupId'
    | 'linkedOrderId'
    | 'callbackRate'
    | 'activationPrice'
    | 'trailingExtremePrice'
    | 'filledQuantity'
    | 'remainingQuantity'
    | 'lockedAmount'
    | 'remainingLockedAmount'
  > {
  id: string;
  timeInForce?: TimeInForce;
  stopPrice?: string | null;
  quoteBudget?: string | null;
  ocoGroupId?: string | null;
  linkedOrderId?: string | null;
  callbackRate?: string | null;
  activationPrice?: string | null;
  trailingExtremePrice?: string | null;
  filledQty: string;
  remainingQty: string;
}

export type PlaceOrderRequest = CreateOrderRequestDto;
export type PlaceOcoOrderRequest = CreateOcoOrderRequestDto;
export type OcoOrderResponse = OcoOrderResponseDto;
export type AmendOrderRequest = AmendOrderRequestDto;

export type WebhookEventType = SharedWebhookEventType;

export interface WebhookDelivery {
  id: string;
  eventType: string;
  statusCode: number | null;
  attemptCount: number;
  lastError: string | null;
  deliveredAt: string;
}

export interface WebhookSubscription {
  id: string;
  url: string;
  secretMasked: string;
  secret?: string;
  events: WebhookEventType[];
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
  recentDeliveries?: WebhookDelivery[];
}
