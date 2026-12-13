import Decimal from 'decimal.js';

/** Compute conservative BUY OCO price reference (`max(limitPrice, stopLimitPrice)`). */
export function computeBuyOcoRefPrice(
  limitPrice?: string | null,
  stopLimitPrice?: string | null,
): Decimal {
  const lp = new Decimal(limitPrice || '0');
  const slp = new Decimal(stopLimitPrice || '0');
  return Decimal.max(lp, slp);
}

export function estimateBuyTotal(params: {
  orderType: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
  marketBuyMode: 'QUOTE' | 'BASE';
  buyPrice?: string;
  buyOcoStopLimitPrice?: string;
  buyQty?: string;
  marketRefPrice?: string | null;
  quotePrec: number;
}): string | null {
  try {
    const { orderType, marketBuyMode, buyPrice, buyOcoStopLimitPrice, buyQty, marketRefPrice, quotePrec } = params;
    if (!buyQty) return null;
    if (orderType === 'OCO' && (buyPrice || buyOcoStopLimitPrice)) {
      const maxPrice = computeBuyOcoRefPrice(buyPrice, buyOcoStopLimitPrice);
      if (maxPrice.gt(0)) {
        return maxPrice.mul(new Decimal(buyQty)).toFixed(quotePrec);
      }
      return null;
    }
    if ((orderType === 'LIMIT' || orderType === 'STOP_LIMIT') && buyPrice) {
      return new Decimal(buyPrice).mul(new Decimal(buyQty)).toFixed(quotePrec);
    }
    if (orderType === 'MARKET' && marketBuyMode === 'BASE' && marketRefPrice) {
      return new Decimal(buyQty).mul(new Decimal(marketRefPrice)).toFixed(quotePrec);
    }
  } catch {
    // ignore
  }
  return null;
}

export function estimateSellTotal(params: {
  orderType: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
  sellPrice?: string;
  sellQty?: string;
  marketRefPrice?: string | null;
  quotePrec: number;
}): string | null {
  try {
    const { orderType, sellPrice, sellQty, marketRefPrice, quotePrec } = params;
    if (!sellQty) return null;
    if ((orderType === 'LIMIT' || orderType === 'STOP_LIMIT' || orderType === 'OCO') && sellPrice) {
      return new Decimal(sellPrice).mul(new Decimal(sellQty)).toFixed(quotePrec);
    }
    if (orderType === 'MARKET' && marketRefPrice) {
      return new Decimal(sellQty).mul(new Decimal(marketRefPrice)).toFixed(quotePrec);
    }
  } catch {
    // ignore
  }
  return null;
}

export function floorToStep(val: Decimal, step: string): Decimal {
  try {
    const s = new Decimal(step || '0.0001');
    if (s.lte(0)) return val;
    return val.toNearest(s, Decimal.ROUND_DOWN);
  } catch {
    return val;
  }
}

export function computeOrderPercentField(params: {
  side: 'BUY' | 'SELL';
  pct: number;
  orderType: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
  marketBuyMode: 'QUOTE' | 'BASE';
  availBase: string;
  availQuote: string;
  basePrecision: number;
  quotePrecision: number;
  qtyStep: string;
  buyPrice?: string;
  buyOcoStopLimitPrice?: string;
  lastPrice?: string | null;
  bestAsk?: string | null;
}): { field: 'buyQty' | 'buyQuoteAmount' | 'sellQty'; value: string } | null {
  try {
    const ratio = new Decimal(params.pct).div(100);
    if (params.side === 'SELL') {
      const avail = new Decimal(params.availBase);
      if (avail.lte(0)) return null;
      const stepped = floorToStep(avail.mul(ratio), params.qtyStep);
      return { field: 'sellQty', value: stepped.toFixed(params.basePrecision) };
    }

    const avail = new Decimal(params.availQuote);
    if (avail.lte(0)) return null;
    if (
      params.orderType === 'TRAILING_STOP' ||
      (params.orderType === 'MARKET' && params.marketBuyMode === 'QUOTE')
    ) {
      const quoteDec = avail.mul(ratio).toDecimalPlaces(params.quotePrecision, Decimal.ROUND_DOWN);
      return { field: 'buyQuoteAmount', value: quoteDec.toFixed() };
    }

    const refPrice =
      params.orderType === 'OCO'
        ? computeBuyOcoRefPrice(
            params.buyPrice || params.lastPrice || '0',
            params.buyOcoStopLimitPrice,
          )
        : new Decimal(
            params.orderType !== 'MARKET'
              ? params.buyPrice || params.lastPrice || '0'
              : params.bestAsk || params.lastPrice || '0',
          );
    if (refPrice.lte(0)) return null;
    const stepped = floorToStep(avail.mul(ratio).div(refPrice), params.qtyStep);
    return { field: 'buyQty', value: stepped.toFixed(params.basePrecision) };
  } catch {
    return null;
  }
}
