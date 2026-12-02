import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ListOrdered,
  Download,
  Plus,
  Clock,
  CheckCircle,
  Zap,
  DollarSign,
  Search,
  Filter,
  Activity,
} from 'lucide-react';
import {
  useInfiniteOrders,
  useActiveOrders,
  useMarkets,
  useCancelOrder,
  useCancelAllOrders,
} from '../hooks/useApi';
import { Button, Badge, Spinner, CoinIcon } from '../components/ui';
import { formatPrice, formatQty, formatTime, parseApiError, downloadCsv } from '../lib/utils';
import { useI18n } from '../lib/i18nContext';
import type { Order, OrderStatus } from '../types';
import Decimal from 'decimal.js';

function getStatusBadgeVariant(status: OrderStatus): 'green' | 'red' | 'yellow' | 'blue' | 'purple' | 'gray' {
  switch (status) {
    case 'FILLED':
      return 'green';
    case 'TRIGGER_PENDING':
      return 'purple';
    case 'CANCELLED':
    case 'REJECTED':
      return 'red';
    case 'PENDING':
    case 'CANCEL_PENDING':
    case 'PARTIALLY_FILLED':
      return 'yellow';
    case 'OPEN':
      return 'blue';
    default:
      return 'gray';
  }
}

export function OrdersPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'HISTORY' | 'FILLED'>('ACTIVE');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [symbolFilter, setSymbolFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const { data: markets = [] } = useMarkets();
  const { data: activeOrders = [], isLoading: loadingActive } = useActiveOrders();
  const {
    data: orderPages,
    isLoading: loadingAll,
    hasNextPage: hasNextOrders,
    isFetchingNextPage: fetchingNextOrders,
    fetchNextPage: fetchNextOrders,
  } = useInfiniteOrders(symbolFilter || undefined);
  const allOrders = orderPages?.pages.flatMap((p) => p.items) ?? [];
  const cancelOrder = useCancelOrder();
  const cancelAllOrders = useCancelAllOrders();

  const handleCancel = async (orderId: string) => {
    setCancelError(null);
    try {
      await cancelOrder.mutateAsync(orderId);
    } catch (err) {
      setCancelError(parseApiError(err));
    }
  };

  const handleCancelAll = async () => {
    if (!window.confirm(t('orders.confirmCancelAll'))) return;
    setCancelError(null);
    try {
      await cancelAllOrders.mutateAsync(undefined);
    } catch (err) {
      setCancelError(parseApiError(err));
    }
  };

  const safeActive = Array.isArray(activeOrders) ? activeOrders : [];
  const safeAll = Array.isArray(allOrders) ? allOrders : [];
  const filledOrders = safeAll.filter((o) => o.status === 'FILLED' || o.status === 'PARTIALLY_FILLED');
  const cancelledOrders = safeAll.filter((o) => o.status === 'CANCELLED' || o.status === 'REJECTED');

  const displayedOrders =
    activeTab === 'ACTIVE' ? safeActive : activeTab === 'FILLED' ? filledOrders : safeAll;

  const filteredOrders = displayedOrders.filter((o) => {
    if (symbolFilter && o.symbol !== symbolFilter) return false;
    if (sideFilter !== 'ALL' && o.side !== sideFilter) return false;
    const sym = o?.symbol || '';
    const id = o?.id || '';
    const q = search.toLowerCase();
    return sym.toLowerCase().includes(q) || id.toLowerCase().includes(q);
  });

  const getPairMeta = (sym: string) => {
    const matched = markets.find((m) => m.symbol === sym);
    return {
      tickSize: matched?.tickSize ?? '0.01',
      basePrec: matched?.basePrecision ?? 8,
      quotePrec: matched?.quotePrecision ?? 2,
      quoteAsset: matched?.quoteAsset ?? (sym.split('_')[1] || 'USDT'),
    };
  };

  const executionRate =
    safeAll.length > 0 ? ((filledOrders.length / safeAll.length) * 100).toFixed(1) : '0.0';

  let pendingVolume = new Decimal(0);
  const pairStats: Record<string, { count: number; notional: Decimal }> = {};

  safeActive.forEach((o) => {
    try {
      const rem = new Decimal(o.remainingQty || o.quantity);
      if (o.price) {
        pendingVolume = pendingVolume.add(new Decimal(o.price).mul(rem));
      } else if (o.quoteBudget) {
        pendingVolume = pendingVolume.add(new Decimal(o.quoteBudget));
      }
    } catch {
      // ignore
    }
  });

  safeAll.forEach((o) => {
    try {
      const notional = o.price
        ? new Decimal(o.price).mul(new Decimal(o.quantity))
        : new Decimal(o.quoteBudget ?? '0');
      if (!pairStats[o.symbol]) {
        pairStats[o.symbol] = { count: 0, notional: new Decimal(0) };
      }
      pairStats[o.symbol].count += 1;
      pairStats[o.symbol].notional = pairStats[o.symbol].notional.add(notional);
    } catch {
      // ignore
    }
  });

  const topPairs = Object.entries(pairStats)
    .sort((a, b) => b[1].notional.comparedTo(a[1].notional))
    .slice(0, 3);
  const maxPairNotional = topPairs.length > 0 ? topPairs[0][1].notional : new Decimal(1);

  const handleExportCsv = () => {
    downloadCsv(
      `hau-cex-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID', 'CreatedAt', 'Symbol', 'Side', 'Type', 'TimeInForce', 'Price', 'Quantity', 'FilledQty', 'RemainingQty', 'Status'],
      filteredOrders.map((o) => [
        o.id,
        o.createdAt,
        o.symbol,
        o.side,
        o.type,
        o.timeInForce || 'GTC',
        o.price,
        o.quantity,
        o.filledQty,
        o.remainingQty,
        o.status,
      ]),
    );
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* ─── Header ─── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-2xl font-bold text-white tracking-tight">
            <ListOrdered className="w-6 h-6 text-[#f5b642]" />
            {t('orders.title')}
          </div>
          <p className="text-xs text-[#848e9c] mt-1">
            {t('orders.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {safeActive.length > 0 && (
            <Button
              variant="danger"
              size="sm"
              isLoading={cancelAllOrders.isPending}
              onClick={() => { void handleCancelAll(); }}
              className="text-xs"
            >
              {t('orders.cancelAllCount', { count: safeActive.length })}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            disabled={filteredOrders.length === 0}
            className="text-xs"
          >
            <Download className="w-3.5 h-3.5 text-[#848e9c]" />
            {t('common.exportCsv')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/trade/BTC_USDT')}
            className="text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('orders.newOrder')}
          </Button>
        </div>
      </div>

      {/* ─── Top 4 Stat Cards (Computed from real orders) ─── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#848e9c]">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#5e6673]" />
              {t('orders.statActive')}
            </span>
          </div>
          <div className="text-2xl font-bold text-white font-numeric mt-2">{safeActive.length}</div>
        </div>

        <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#848e9c]">
            <span className="flex items-center gap-1.5">
              <CheckCircle className="w-3.5 h-3.5 text-[#5e6673]" />
              {t('orders.fillRatioCount', { filled: filledOrders.length, total: safeAll.length })}
            </span>
          </div>
          <div className="text-2xl font-bold text-white font-numeric mt-2">{executionRate}%</div>
        </div>

        <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#848e9c]">
            <span className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-[#5e6673]" />
              {t('orders.cancelledRejected')}
            </span>
          </div>
          <div className="text-2xl font-bold text-white font-numeric mt-2">{cancelledOrders.length}</div>
        </div>

        <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#848e9c]">
            <span className="flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5 text-[#5e6673]" />
              {t('orders.statPendingVol')}
            </span>
          </div>
          <div className="text-2xl font-bold text-white font-numeric mt-2">
            ${pendingVolume.toFixed(2)}
          </div>
        </div>
      </div>

      {/* ─── Orders Table Card ─── */}
      <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
        {/* Controls */}
        <div className="p-4 border-b border-[#232933] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[#0b0e11] p-1 rounded-lg border border-[#1c212a] w-fit">
            <button
              onClick={() => setActiveTab('ACTIVE')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'ACTIVE'
                  ? 'bg-[#1e232d] text-[#f5b642] shadow-sm'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {t('orders.tabActive')} ({safeActive.length})
            </button>
            <button
              onClick={() => setActiveTab('HISTORY')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'HISTORY'
                  ? 'bg-[#1e232d] text-[#f5b642] shadow-sm'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {t('orders.tabAll')} ({safeAll.length})
            </button>
            <button
              onClick={() => setActiveTab('FILLED')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'FILLED'
                  ? 'bg-[#1e232d] text-[#f5b642] shadow-sm'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {t('orders.tabFilled')} ({filledOrders.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-1.5 px-2.5 text-xs text-[#eaecef] outline-none cursor-pointer"
            >
              <option value="">{t('orders.allPairsOpt')}</option>
              {markets.map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {m.symbol.replace('_', '/')}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5e6673] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={t('orders.searchPlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-1.5 pl-8 pr-3 text-xs text-[#eaecef] placeholder-[#5e6673] outline-none w-56"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                setSideFilter((prev) => (prev === 'ALL' ? 'BUY' : prev === 'BUY' ? 'SELL' : 'ALL'))
              }
              title={t('orders.filterSideTitle', { side: sideFilter })}
              className="px-2.5 py-1.5 rounded-lg bg-[#1b2028] border border-[#282f3c] text-xs text-[#848e9c] hover:text-[#eaecef] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>
                {sideFilter === 'ALL'
                  ? t('orders.sideAll')
                  : sideFilter === 'BUY'
                    ? t('orders.sideBuy')
                    : t('orders.sideSell')}
              </span>
            </button>
          </div>
        </div>

        {cancelError && (
          <div className="p-2 bg-[#f6465d]/10 text-[#f6465d] text-xs px-4 border-b border-[#f6465d]/20">
            {cancelError}
          </div>
        )}

        {/* Table */}
        {loadingActive || loadingAll ? (
          <div className="p-12 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-numeric">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#1c212a] text-left font-sans">
                  <th className="py-2.5 px-1 pl-2 xl:px-2 xl:pl-3 font-medium">{t('orders.colDateTime')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium">{t('orders.colPair')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium">{t('orders.colType')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium">{t('orders.colSide')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium text-right">{t('orders.colPrice')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium text-right">{t('orders.colAmount')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium text-right">{t('orders.colFilled')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium text-right">{t('orders.colTotalUsdt')}</th>
                  <th className="py-2.5 px-1 xl:px-2 font-medium text-right font-sans">{t('orders.colStatus')}</th>
                  <th className="py-2.5 px-1 pr-2 xl:px-2 xl:pr-3 font-medium text-right font-sans">{t('orders.colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-[#5e6673] font-sans">
                      {t('orders.empty')}
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((o: Order) => {
                    const isBuy = o.side === 'BUY';
                    const meta = getPairMeta(o.symbol);
                    const canCancel =
                      o.status === 'PENDING' ||
                      o.status === 'TRIGGER_PENDING' ||
                      o.status === 'OPEN' ||
                      o.status === 'PARTIALLY_FILLED';
                    let total = '—';
                    let filledPct = '0%';
                    try {
                      if (o.price) {
                        total = new Decimal(o.price).mul(new Decimal(o.quantity)).toFixed(meta.quotePrec);
                      } else if (o.quoteBudget) {
                        total = new Decimal(o.quoteBudget).toFixed(meta.quotePrec);
                      }
                      if (new Decimal(o.quantity).gt(0)) {
                        filledPct = new Decimal(o.filledQty)
                          .div(new Decimal(o.quantity))
                          .mul(100)
                          .toFixed(0) + '%';
                      }
                    } catch {
                      // ignore
                    }

                    return (
                      <tr key={o.id} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-2 px-1 pl-2 xl:px-2 xl:pl-3 text-[#848e9c] whitespace-nowrap leading-tight">
                          <div>{formatTime(o.createdAt)}</div>
                          <div className="text-[10px] text-[#5e6673]">
                            {new Date(o.createdAt).toLocaleDateString('vi-VN')}
                          </div>
                        </td>
                        <td className="py-2 px-1 xl:px-2 font-bold text-white font-sans whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="hidden xl:inline-flex shrink-0">
                              <CoinIcon symbol={o.symbol.split('_')[0] ?? o.symbol} size="xs" />
                            </span>
                            <span>{o.symbol}</span>
                          </div>
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-[#eaecef] font-sans">
                          <div className="flex flex-col xl:flex-row xl:items-center gap-0.5 xl:gap-1">
                            <span className="whitespace-nowrap">{o.type}</span>
                            <div className="flex flex-wrap items-center gap-1">
                              {o.ocoGroupId && (
                                <span className="px-1 py-0.5 text-[10px] leading-none rounded bg-purple-500/20 text-purple-300">
                                  OCO
                                </span>
                              )}
                              {o.type === 'TRAILING_STOP' && o.callbackRate && (
                                <span className="px-1 py-0.5 text-[10px] leading-none rounded bg-[#f5b642]/15 text-[#f5b642]">
                                  {o.callbackRate}%
                                </span>
                              )}
                              {o.type !== 'MARKET' && o.timeInForce && (
                                <span className="px-1 py-0.5 text-[10px] leading-none rounded bg-[#2b3139] text-[#b7bdc6]">
                                  {o.timeInForce}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-1 xl:px-2 font-bold font-sans whitespace-nowrap">
                          <span className={isBuy ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
                            {o.side}
                          </span>
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-right text-white font-medium whitespace-nowrap">
                          <div>{o.price ? formatPrice(o.price, meta.tickSize) : <span className="text-[#848e9c]">MARKET</span>}</div>
                          {o.stopPrice && (
                            <div className="text-[10px] text-[#f5b642]">
                              Stop {formatPrice(o.stopPrice, meta.tickSize)}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-right text-white whitespace-nowrap">
                          {formatQty(o.quantity, meta.basePrec)}
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-right text-[#848e9c] whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            <div className="hidden 2xl:block w-10 h-1.5 rounded-full bg-[#1e232d] overflow-hidden">
                              <div
                                className="h-full bg-[#f5b642] rounded-full"
                                style={{ width: filledPct }}
                              />
                            </div>
                            <span>{filledPct}</span>
                          </div>
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-right font-bold text-white whitespace-nowrap">
                          {total === '—' ? (
                            '—'
                          ) : (
                            <>
                              {total}
                              <span
                                className={
                                  meta.quoteAsset === 'USDT' ? 'hidden xl:inline' : ''
                                }
                              >
                                {' '}
                                {meta.quoteAsset}
                              </span>
                            </>
                          )}
                        </td>
                        <td className="py-2 px-1 xl:px-2 text-right font-sans whitespace-nowrap">
                          <Badge variant={getStatusBadgeVariant(o.status)} size="sm">
                            {o.status}
                          </Badge>
                        </td>
                        <td className="py-2 px-1 pr-2 xl:px-2 xl:pr-3 text-right font-sans whitespace-nowrap">
                          {o.status === 'CANCEL_PENDING' ? (
                            <span className="text-[11px] text-[#f5b642]">{t('orders.cancelling')}</span>
                          ) : canCancel ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => { void handleCancel(o.id); }}
                              isLoading={cancelOrder.isPending && cancelOrder.variables === o.id}
                              className="text-[#f6465d] hover:text-[#f6465d] hover:bg-[#f6465d]/10 px-1.5 xl:px-2"
                            >
                              {t('common.cancel')}
                            </Button>
                          ) : (
                            <span className="text-[#5e6673]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
        {activeTab !== 'ACTIVE' && hasNextOrders && (
          <div className="p-3 border-t border-[#1c212a] flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              isLoading={fetchingNextOrders}
              onClick={() => { void fetchNextOrders(); }}
            >
              {t('orders.loadMore')}
            </Button>
          </div>
        )}
      </div>

      {/* ─── Bottom Panels: Execution Rules & Frequently Traded Pairs ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-sm font-bold text-white mb-1">{t('orders.rulesTitle')}</div>
            <p className="text-xs text-[#848e9c] mb-4">
              {t('orders.rulesDesc')}
            </p>
            <div className="space-y-3">
              <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-white">{t('orders.ruleTypesTitle')}</div>
                  <div className="text-[10px] text-[#848e9c]">{t('orders.ruleTypesDesc')}</div>
                </div>
                <Badge variant="green" size="sm">LIMIT / MARKET / STOP_LIMIT</Badge>
              </div>
              <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-white">{t('orders.ruleTifTitle')}</div>
                  <div className="text-[10px] text-[#848e9c]">{t('orders.ruleTifDesc')}</div>
                </div>
                <Badge variant="yellow" size="sm">GTC / IOC / FOK / POST_ONLY</Badge>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-sm font-bold text-white mb-1">{t('orders.topPairsTitle')}</div>
            <p className="text-xs text-[#848e9c] mb-4">
              {t('orders.topPairsDesc', { count: safeAll.length })}
            </p>
            <div className="space-y-3 font-numeric text-xs">
              {topPairs.length === 0 ? (
                <div className="text-[#5e6673] font-sans">{t('orders.noPairData')}</div>
              ) : (
                topPairs.map(([sym, stat]) => {
                  const pct = maxPairNotional.gt(0)
                    ? Math.min(100, Math.max(8, stat.notional.div(maxPairNotional).mul(100).toNumber()))
                    : 0;
                  return (
                    <div key={sym}>
                      <div className="flex justify-between text-[#eaecef] mb-1">
                        <span className="font-sans font-bold">{sym.replace('_', '/')}</span>
                        <span className="text-[#0ecb81]">
                          {t('orders.ordersCount', { count: stat.count })} • ${stat.notional.toFixed(2)}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[#1b2028] overflow-hidden">
                        <div className="h-full bg-[#f5b642]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#5e6673] pt-3 border-t border-[#1c212a] mt-4">
            <span className="flex items-center gap-1.5">
              <Activity className="w-3 h-3 text-[#0ecb81]" />
              {t('orders.syncNote')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
