import type { TradingPair } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import type { MarketDetailResult } from '../types';

export type PairWithAssetSymbols = TradingPair & {
  baseAsset: { symbol: string };
  quoteAsset: { symbol: string };
};

/** Maps a TradingPair row + live market ticker fields into MarketDetailResult. */
export function toMarketDetailResult(
  pair: PairWithAssetSymbols,
  lastPrice: string | null,
  bestBid: string | null,
  bestAsk: string | null,
  ticker?: MarketDetailResult['ticker'],
): MarketDetailResult {
  return {
    id: pair.id,
    symbol: pair.symbol,
    baseAsset: pair.baseAsset.symbol,
    quoteAsset: pair.quoteAsset.symbol,
    pricePrecision: pair.pricePrecision,
    quantityPrecision: pair.quantityPrecision,
    tickSize: formatDecimal(pair.tickSize),
    stepSize: formatDecimal(pair.stepSize),
    minQuantity: formatDecimal(pair.minQuantity),
    minNotional: formatDecimal(pair.minNotional),
    makerFeeRate: formatDecimal(pair.makerFeeRate),
    takerFeeRate: formatDecimal(pair.takerFeeRate),
    status: pair.status,
    lastPrice,
    bestBid,
    bestAsk,
    ...(ticker ? { ticker } : {}),
  };
}
