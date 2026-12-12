import type { OrderSide, TradingPairStatus } from './enums.js';

export interface MarketTickerSummaryDto {
  volume24h: string;
  quoteVolume24h: string;
  priceChange24h: string;
  high24h: string;
  low24h: string;
}

export interface MarketDetailDto {
  id: string;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional: string;
  makerFeeRate: string;
  takerFeeRate: string;
  status: TradingPairStatus;
  lastPrice: string | null;
  bestBid: string | null;
  bestAsk: string | null;
  ticker?: MarketTickerSummaryDto;
}

export interface MarketTickerDto {
  symbol?: string;
  lastPrice: string | null;
  bestBid: string | null;
  bestAsk: string | null;
  baseVolume24h: string;
  volume24h?: string;
  high24h?: string | null;
  low24h?: string | null;
  priceChange24h?: string | null;
  quoteVolume24h?: string | null;
}

export interface KlineCandleDto {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export interface OrderBookLevelDto {
  price: string;
  quantity: string;
}

export interface OrderBookSnapshotDto {
  symbol: string;
  bookSequence: string;
  bids: [string, string][];
  asks: [string, string][];
  updatedAt: string | null;
}

export interface RecentTradeDto {
  id: string;
  price: string;
  quantity: string;
  quoteAmount: string;
  takerSide: string;
  matchedAt: string;
}

export interface WsOrderBookUpdateEvent {
  symbol: string;
  bookSequence: string;
  bids: [string, string][];
  asks: [string, string][];
  changedAt: string;
}

export interface WsTradeCreatedEvent {
  tradeId?: string;
  id?: string;
  engineMatchId?: string;
  symbol: string;
  price: string;
  quantity: string;
  quoteAmount?: string;
  takerSide: OrderSide | string;
  matchedAt: string;
}
