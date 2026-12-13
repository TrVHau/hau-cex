import Decimal from 'decimal.js';
import { downloadCsv } from './utils';
import type { LedgerEntry, Order, OrderTrade } from '../types';

export type LedgerTabType = 'ALL' | 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER' | 'LOCK' | 'TRADE' | 'FEE';

export function filterOrdersList(
  orders: Order[],
  { symbolFilter, sideFilter, search }: { symbolFilter: string; sideFilter: 'ALL' | 'BUY' | 'SELL'; search: string },
): Order[] {
  const q = search.toLowerCase();
  return orders.filter(
    (o) =>
      (!symbolFilter || o.symbol === symbolFilter) &&
      (sideFilter === 'ALL' || o.side === sideFilter) &&
      ((o?.symbol || '').toLowerCase().includes(q) || (o?.id || '').toLowerCase().includes(q)),
  );
}

export function computeOrdersSummary(safeActive: Order[], safeAll: Order[], filledOrders: Order[]) {
  const executionRate = safeAll.length > 0 ? ((filledOrders.length / safeAll.length) * 100).toFixed(1) : '0.0';
  let pendingVolume = new Decimal(0);
  const pairStats: Record<string, { count: number; notional: Decimal }> = {};

  for (const o of safeActive) {
    try {
      const rem = new Decimal(o.remainingQty || o.quantity);
      pendingVolume = pendingVolume.add(o.price ? new Decimal(o.price).mul(rem) : new Decimal(o.quoteBudget ?? '0'));
    } catch { /* ignore */ }
  }
  for (const o of safeAll) {
    try {
      const notional = o.price ? new Decimal(o.price).mul(new Decimal(o.quantity)) : new Decimal(o.quoteBudget ?? '0');
      pairStats[o.symbol] ??= { count: 0, notional: new Decimal(0) };
      pairStats[o.symbol].count += 1;
      pairStats[o.symbol].notional = pairStats[o.symbol].notional.add(notional);
    } catch { /* ignore */ }
  }

  const topPairs = Object.entries(pairStats).sort((a, b) => b[1].notional.comparedTo(a[1].notional)).slice(0, 3);
  return { executionRate, pendingVolume, topPairs, maxPairNotional: topPairs[0]?.[1].notional ?? new Decimal(1) };
}

export function exportOrdersCsv(orders: Order[]): void {
  downloadCsv(
    `hau-cex-orders-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'CreatedAt', 'Symbol', 'Side', 'Type', 'TimeInForce', 'Price', 'Quantity', 'FilledQty', 'RemainingQty', 'Status'],
    orders.map((o) => [o.id, o.createdAt, o.symbol, o.side, o.type, o.timeInForce || 'GTC', o.price, o.quantity, o.filledQty, o.remainingQty, o.status]),
  );
}

export function filterTradesList(
  trades: OrderTrade[],
  { symbolFilter, sideTab, roleFilter, search }: { symbolFilter: string; sideTab: 'ALL' | 'BUY' | 'SELL'; roleFilter: 'ALL' | 'MAKER' | 'TAKER'; search: string },
): OrderTrade[] {
  const q = search.toLowerCase();
  return trades.filter((t) => {
    const side = t.side ?? t.takerSide;
    return (
      (!symbolFilter || t.symbol === symbolFilter) &&
      (sideTab === 'ALL' || side === sideTab) &&
      (roleFilter === 'ALL' || t.role === roleFilter) &&
      ((t.symbol ?? '').toLowerCase().includes(q) || t.id.toLowerCase().includes(q) || (t.orderId ?? '').toLowerCase().includes(q))
    );
  });
}

export function computeTradesSummary(trades: OrderTrade[]) {
  let makerCount = 0;
  let totalQuoteVolume = new Decimal(0);
  let buyQuoteVolume = new Decimal(0);
  let sellQuoteVolume = new Decimal(0);
  const pairVolume: Record<string, { count: number; quoteVol: Decimal }> = {};

  for (const t of trades) {
    if (t.role === 'MAKER') makerCount += 1;
    try {
      const qa = new Decimal(t.quoteAmount);
      totalQuoteVolume = totalQuoteVolume.add(qa);
      if ((t.side ?? t.takerSide) === 'BUY') buyQuoteVolume = buyQuoteVolume.add(qa);
      else sellQuoteVolume = sellQuoteVolume.add(qa);
      const sym = t.symbol ?? 'UNKNOWN';
      pairVolume[sym] ??= { count: 0, quoteVol: new Decimal(0) };
      pairVolume[sym].count += 1;
      pairVolume[sym].quoteVol = pairVolume[sym].quoteVol.add(qa);
    } catch { /* ignore */ }
  }

  return {
    makerCount,
    makerPct: trades.length > 0 ? ((makerCount / trades.length) * 100).toFixed(1) : '0.0',
    totalQuoteVolume,
    buyQuoteVolume,
    sellQuoteVolume,
    topPairs: Object.entries(pairVolume).sort((a, b) => b[1].quoteVol.comparedTo(a[1].quoteVol)).slice(0, 2),
  };
}

export function exportTradesCsv(trades: OrderTrade[]): void {
  downloadCsv(
    `hau-cex-trades-${new Date().toISOString().slice(0, 10)}.csv`,
    ['TradeID', 'OrderID', 'MatchedAt', 'Symbol', 'Side', 'Role', 'Price', 'Quantity', 'QuoteAmount', 'Fee'],
    trades.map((t) => [t.id, t.orderId ?? '', t.matchedAt, t.symbol ?? '', t.side ?? t.takerSide, t.role, t.price, t.quantity, t.quoteAmount, t.fee]),
  );
}

const LEDGER_TAB_TYPES: Partial<Record<LedgerTabType, string[]>> = {
  DEPOSIT: ['DEPOSIT', 'INITIAL_BALANCE'],
  WITHDRAW: ['WITHDRAWAL'],
  TRANSFER: ['INTERNAL_TRANSFER_IN', 'INTERNAL_TRANSFER_OUT'],
  LOCK: ['ORDER_LOCK', 'ORDER_UNLOCK'],
  TRADE: ['TRADE_SETTLEMENT'],
  FEE: ['TRADING_FEE', 'WITHDRAWAL_FEE'],
};

export function filterLedgerEntries(
  entries: LedgerEntry[],
  { search, balanceFilter, activeTab }: { search: string; balanceFilter: 'ALL' | 'AVAILABLE' | 'LOCKED'; activeTab: LedgerTabType },
): LedgerEntry[] {
  const q = search.toLowerCase();
  const allowedTypes = LEDGER_TAB_TYPES[activeTab];
  return entries.filter((entry) => {
    const matchesSearch =
      entry.asset.toLowerCase().includes(q) ||
      entry.id.toLowerCase().includes(q) ||
      entry.operationId.toLowerCase().includes(q) ||
      (entry.referenceId ?? '').toLowerCase().includes(q);
    return (
      matchesSearch &&
      (balanceFilter === 'ALL' || entry.balanceType === balanceFilter) &&
      (!allowedTypes || allowedTypes.includes(entry.entryType))
    );
  });
}

export function computeLedgerSummary(entries: LedgerEntry[]) {
  let creditEntries = 0;
  let debitEntries = 0;
  let feeEntries = 0;
  let usdtNetMovement = new Decimal(0);
  const assetNetTotals: Record<string, Decimal> = {};

  for (const entry of entries) {
    try {
      const amt = new Decimal(entry.amount);
      if (amt.gt(0)) creditEntries += 1;
      if (amt.lt(0)) debitEntries += 1;
      if (entry.entryType === 'TRADING_FEE' || entry.entryType === 'WITHDRAWAL_FEE') feeEntries += 1;
      if (entry.balanceType === 'AVAILABLE') {
        if (entry.asset === 'USDT') usdtNetMovement = usdtNetMovement.add(amt);
        assetNetTotals[entry.asset] = (assetNetTotals[entry.asset] ?? new Decimal(0)).add(amt);
      }
    } catch { /* ignore */ }
  }

  return { creditEntries, debitEntries, feeEntries, usdtNetMovement, assetNetTotals };
}

export function exportLedgerCsv(entries: LedgerEntry[]): void {
  downloadCsv(
    `hau-cex-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'Timestamp', 'EntryType', 'BalanceType', 'Asset', 'Amount', 'BeforeBalance', 'BalanceAfter', 'ReferenceType', 'ReferenceID', 'OperationID'],
    entries.map((e) => [e.id, e.createdAt, e.entryType, e.balanceType, e.asset, e.amount, e.beforeBalance, e.balanceAfter, e.referenceType ?? '', e.referenceId ?? '', e.operationId]),
  );
}
