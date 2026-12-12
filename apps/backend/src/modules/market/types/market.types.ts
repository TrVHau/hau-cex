import type {
  KlineCandleDto,
  MarketDetailDto,
  MarketTickerDto,
  OrderBookSnapshotDto,
  RecentTradeDto,
} from '@hau-cex/shared-types';

export interface CachedOrderBook {
  symbol: string;
  tradingPairId: string;
  bookSequence: string;
  bids: [string, string, string][]; // [price, quantity, count]
  asks: [string, string, string][];
  changedAt: string;
}

export interface BestBidAsk {
  bestBid: string | null;
  bestAsk: string | null;
}

export type MarketDetailResult = MarketDetailDto;
export type MarketTickerResult = MarketTickerDto;
export type KlineItem = KlineCandleDto;
export type OrderBookResult = OrderBookSnapshotDto;
export type RecentTradeItem = RecentTradeDto;

export interface MarketSubscribePayload {
  symbol?: string;
  market?: string;
}

export interface MarketSubscribeResponse {
  event: string;
  data: {
    symbol?: string;
    room?: string;
    message?: string;
  };
}

export type RedisStreamReadResult = [string, [string, string[]][]][] | null;
