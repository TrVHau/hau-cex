import { OrderType, PaginatedResponseDto } from '../../../common';
import { OrderSide, TimeInForce } from '../../../generated/prisma';

export type OrderResponseDto = {
  orderId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  timeInForce: TimeInForce;
  status: string;
  price: string | null;
  stopPrice: string | null;
  quoteBudget: string | null;
  ocoGroupId: string | null;
  linkedOrderId: string | null;
  callbackRate: string | null;
  activationPrice: string | null;
  trailingExtremePrice: string | null;
  quantity: string;
  filledQuantity: string;
  remainingQuantity: string;
  lockedAmount: string;
  remainingLockedAmount: string;
  createdAt: string;
  updatedAt: string;
};

export type OrderListResponseDto = PaginatedResponseDto<OrderResponseDto>;
