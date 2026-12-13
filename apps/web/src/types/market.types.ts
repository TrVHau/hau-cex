import type {
  KlineCandleDto,
  MarketDetailDto,
  MarketTickerDto,
  OrderBookLevelDto,
  OrderSide as SharedOrderSide,
  OrderTradeItemDto,
  RecentTradeDto,
  TradeRole,
  TradingPairStatus,
} from '@hau-cex/shared-types';

export type { MarketDetailDto, TradeRole, TradingPairStatus };

export interface Market
  extends Omit<
    MarketDetailDto,
    | 'ticker'
    | 'stepSize'
    | 'minQuantity'
    | 'minNotional'
    | 'pricePrecision'
    | 'quantityPrecision'
  > {
  stepSize?: string;
  minQuantity?: string;
  minNotional?: string;
  minOrderQty: string;
  basePrecision: number;
  quotePrecision: number;
  pricePrecision?: number;
  quantityPrecision?: number;
  ticker?: Ticker;
}

export interface Ticker extends Omit<MarketTickerDto, 'symbol' | 'baseVolume24h' | 'volume24h'> {
  symbol: string;
  baseVolume24h?: string | null;
  volume24h: string | null;
  priceChange24h: string | null;
}

export type Kline = KlineCandleDto;

export type OrderBookLevel = OrderBookLevelDto;

export interface OrderBook {
  symbol: string;
  bids: Array<OrderBookLevel | [string, string]>;
  asks: Array<OrderBookLevel | [string, string]>;
  timestamp?: number;
  updatedAt?: string | null;
  bookSequence?: string;
}

export interface Trade extends Omit<RecentTradeDto, 'quoteAmount' | 'takerSide'> {
  quoteAmount?: string;
  tradeId?: string;
  symbol?: string;
  side?: SharedOrderSide;
  takerSide?: SharedOrderSide | string;
  createdAt?: string;
  time?: string;
}

export type OrderTrade = OrderTradeItemDto;
