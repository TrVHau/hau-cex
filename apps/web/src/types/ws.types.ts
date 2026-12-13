import type {
  WsDepositUpdatedEvent,
  WsOrderUpdatedEvent,
  WsTradeCreatedEvent,
  WsWalletUpdatedEvent,
  WsWithdrawalUpdatedEvent,
} from '@hau-cex/shared-types';
import type { OrderBookLevel } from './market.types.ts';
import type { OrderSide } from './order.types.ts';

export interface WsOrderBookUpdate {
  symbol: string;
  bids: Array<OrderBookLevel | [string, string]>;
  asks: Array<OrderBookLevel | [string, string]>;
  changedAt?: string;
  timestamp?: number;
  bookSequence?: string;
}

export type WsTradeCreated = WsTradeCreatedEvent & {
  side?: OrderSide;
  createdAt?: string;
};

export type WsDepositUpdated = WsDepositUpdatedEvent;
export type WsOrderUpdated = WsOrderUpdatedEvent;
export type WsWalletUpdated = WsWalletUpdatedEvent;
export type WsWithdrawalUpdated = WsWithdrawalUpdatedEvent;
