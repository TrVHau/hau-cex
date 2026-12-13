import Decimal from 'decimal.js';
import type { Market, Order, WalletBalance } from '../types';

export function getUsdtPriceMap(markets: Market[]): Map<string, Decimal> {
  const map = new Map<string, Decimal>();
  for (const m of markets) {
    const rawPrice = m.lastPrice ?? m.ticker?.lastPrice;
    if (m.quoteAsset === 'USDT' && rawPrice) {
      try {
        const dec = new Decimal(rawPrice);
        if (dec.gt(0)) map.set(m.baseAsset, dec);
      } catch {
        // ignore invalid market price
      }
    }
  }
  return map;
}

export function getAssetUsdtPrice(
  asset: string,
  priceMap: Map<string, Decimal>,
): Decimal | null {
  if (asset === 'USDT' || asset === 'USDC') return new Decimal(1);
  return priceMap.get(asset) ?? null;
}

export function estimateAssetUsdValue(
  amountStr: string,
  assetSymbol: string,
  priceMap: Map<string, Decimal>,
): Decimal {
  try {
    const amount = new Decimal(amountStr);
    if (amount.isZero()) return new Decimal(0);
    const price = getAssetUsdtPrice(assetSymbol, priceMap);
    return price ? amount.mul(price) : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

export function computeMarkets24hVolumeUsd(markets: Market[], includeUsdc = false): Decimal {
  let total = new Decimal(0);
  for (const m of markets) {
    const qVol = m.ticker?.quoteVolume24h;
    if (qVol && (m.quoteAsset === 'USDT' || (includeUsdc && m.quoteAsset === 'USDC'))) {
      try {
        total = total.add(new Decimal(qVol));
      } catch {
        // ignore invalid market volume
      }
    }
  }
  return total;
}

export interface PortfolioAllocation {
  asset: string;
  usdValue: Decimal;
  pct: number;
  index: number;
}

export function computePortfolioValuation(
  balances: WalletBalance[],
  markets: Market[],
  btcDecimals = 6,
): {
  totalUsd: Decimal;
  availableUsd: Decimal;
  lockedUsd: Decimal;
  totalBtc: string;
  availableBtc: string;
  lockedBtc: string;
  btcPrice: Decimal | null;
  allocations: PortfolioAllocation[];
} {
  const priceMap = getUsdtPriceMap(markets);
  let totalUsd = new Decimal(0);
  let availableUsd = new Decimal(0);
  let lockedUsd = new Decimal(0);
  const allocations: PortfolioAllocation[] = [];

  balances.forEach((b, index) => {
    try {
      const price = getAssetUsdtPrice(b.asset, priceMap);
      if (!price) return;
      const totVal = new Decimal(b.total).mul(price);
      const availVal = new Decimal(b.available).mul(price);
      const lockVal = new Decimal(b.locked).mul(price);
      totalUsd = totalUsd.add(totVal);
      availableUsd = availableUsd.add(availVal);
      lockedUsd = lockedUsd.add(lockVal);

      if (totVal.gt(0)) {
        allocations.push({ asset: b.asset, usdValue: totVal, pct: 0, index });
      }
    } catch {
      // ignore invalid decimal
    }
  });

  if (totalUsd.gt(0)) {
    for (const item of allocations) {
      item.pct = item.usdValue.div(totalUsd).mul(100).toNumber();
    }
    allocations.sort((a, b) => b.pct - a.pct);
  }

  const btcPrice = priceMap.get('BTC') ?? null;
  const zeroBtc = new Decimal(0).toFixed(btcDecimals);
  const divBtc = (usd: Decimal): string =>
    btcPrice && btcPrice.gt(0) ? usd.div(btcPrice).toFixed(btcDecimals) : zeroBtc;

  return {
    totalUsd,
    availableUsd,
    lockedUsd,
    totalBtc: divBtc(totalUsd),
    availableBtc: divBtc(availableUsd),
    lockedBtc: divBtc(lockedUsd),
    btcPrice,
    allocations,
  };
}

export function getMarketPrecision(
  markets: Market[],
  symbol?: string,
  defaults: { tickSize?: string; basePrec?: number } = {},
): {
  tickSize: string;
  basePrec: number;
  quotePrec: number;
  quoteAsset: string;
} {
  const matched = markets.find((m) => m.symbol === symbol);
  return {
    tickSize: matched?.tickSize ?? defaults.tickSize ?? '0.01',
    basePrec: matched?.basePrecision ?? defaults.basePrec ?? 8,
    quotePrec: matched?.quotePrecision ?? 2,
    quoteAsset: matched?.quoteAsset ?? (symbol?.split('_')[1] || 'USDT'),
  };
}

export const CANCELLABLE_ORDER_STATUSES = new Set([
  'PENDING',
  'TRIGGER_PENDING',
  'OPEN',
  'PARTIALLY_FILLED',
]);

export function computeOrderMetrics(
  order: Pick<Order, 'price' | 'quantity' | 'filledQty' | 'quoteBudget' | 'status' | 'type' | 'ocoGroupId'>,
  quotePrec: number,
): {
  total: string;
  filledPct: string;
  canCancel: boolean;
  canAmend: boolean;
} {
  let total = '—';
  let filledPct = '0%';
  try {
    if (order.price) {
      total = new Decimal(order.price).mul(new Decimal(order.quantity)).toFixed(quotePrec);
    } else if (order.quoteBudget) {
      total = new Decimal(order.quoteBudget).toFixed(quotePrec);
    }
    const qtyDec = new Decimal(order.quantity);
    if (qtyDec.gt(0)) {
      filledPct = `${new Decimal(order.filledQty).div(qtyDec).mul(100).toFixed(0)}%`;
    }
  } catch {
    // ignore invalid decimal
  }

  return {
    total,
    filledPct,
    canCancel: CANCELLABLE_ORDER_STATUSES.has(order.status),
    canAmend:
      order.type === 'LIMIT' &&
      !order.ocoGroupId &&
      (order.status === 'OPEN' || order.status === 'PARTIALLY_FILLED'),
  };
}
