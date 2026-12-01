import { OrderStatus, Prisma } from '../../../generated/prisma';

export type OrderWithPair = Prisma.OrderGetPayload<{
  include: { tradingPair: { select: { symbol: true } } };
}>;

export interface PlaceOrderResult {
  orderId: string;
  status: OrderStatus;
}

export interface CancelAllOrdersResult {
  cancelledCount: number;
  orderIds: string[];
}

export interface CancelOrderRow {
  id: string;
  user_id: string;
  trading_pair_id: string;
  status: string;
  market: string;
  oco_group_id?: string | null;
}

export interface OrderTradeItem {
  id: string;
  orderId?: string;
  symbol?: string;
  side?: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  quoteAmount: string;
  fee: string;
  role: 'MAKER' | 'TAKER';
  takerSide: string;
  matchedAt: string;
}

export interface PlaceOrderOutboxPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  userId: string;
  side: string;
  type: string;
  timeInForce?: string;
  price: string;
  stopPrice?: string;
  quantity: string;
  maxQuoteBudget?: string;
  quoteBudgetMode?: boolean;
  orderSequence: string;
  createdAt: string;
}

export interface CancelOrderOutboxPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  userId: string;
  cancelledAt: string;
}
