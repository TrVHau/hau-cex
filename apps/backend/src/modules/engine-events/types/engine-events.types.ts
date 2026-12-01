// ─── Payload types from Go matching engine events ───────────────────────────

export interface TradeCreatedPayload {
  tradeId: string;
  engineMatchId: string;
  tradingPairId: string;
  market: string;
  tradeSequence: string;
  matchIndex: number;
  buyOrderId: string;
  sellOrderId: string;
  makerOrderId: string;
  takerOrderId: string;
  takerSide: 'BUY' | 'SELL';
  executionPrice: string;
  executedQuantity: string;
  buyOrderRemainingQuantity: string;
  sellOrderRemainingQuantity: string;
  matchedAt: string;
}

export interface OrderCancelledPayload {
  orderId: string;
  tradingPairId: string;
  market: string;
  cancelledQuantity: string;
  reasonCode?: string;
  cancelledAt: string;
}

export interface CancelOrderRejectedPayload {
  orderId: string;
  tradingPairId: string;
  market: string;
  reasonCode: string;
  reason: string;
  rejectedAt: string;
}

export interface OrderRejectedPayload {
  orderId: string;
  tradingPairId: string;
  market: string;
  reasonCode: string;
  reason: string;
  rejectedAt: string;
}

export interface OrderBookChangedPayload {
  tradingPairId: string;
  market: string;
  bookSequence: string;
  bids: [string, string, string][];
  asks: [string, string, string][];
  changedAt: string;
}

export interface OrderTriggerPendingPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  stopPrice: string;
  triggerDirection: string;
  ocoGroupId?: string;
  trailingExtremePrice?: string;
  createdAt: string;
}

export interface OrderTriggeredPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  triggerPrice: string;
  ocoGroupId?: string;
  synchronizedQuantity?: string;
  trailingExtremePrice?: string;
  triggeredAt: string;
}

export interface OrderAmendedPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  newPrice: string;
  newQuantity: string;
  newRemainingQuantity: string;
  oldPrice: string;
  oldQuantity: string;
  preLockedDelta?: string;
  amendedAt: string;
}

export interface AmendOrderRejectedPayload {
  tradingPairId: string;
  market: string;
  orderId: string;
  reasonCode: string;
  reason: string;
  preLockedDelta?: string;
  rejectedAt: string;
}
