import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, CheckCircle, Clock, DollarSign, Download, Filter, ListOrdered, Plus, Zap } from 'lucide-react';
import { useActiveOrders, useCancelAllOrders, useCancelOrder, useInfiniteOrders, useMarkets } from '../hooks/useApi';
import { Badge, Button, LoadMoreFooter, PageHeader, PillTabs, SearchInput, StatCard } from '../components/ui';
import { OrderRowsTable } from '../components/orders/OrderRowsTable';
import { computeOrdersSummary, exportOrdersCsv, filterOrdersList } from '../lib/analytics';
import { parseApiError } from '../lib/utils';
import { getMarketPrecision } from '../lib/portfolio';
import { useI18n } from '../lib/i18nContext';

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
  const cancelOrder = useCancelOrder();
  const cancelAllOrders = useCancelAllOrders();

  const safeActive = Array.isArray(activeOrders) ? activeOrders : [];
  const safeAll = orderPages?.pages.flatMap((p) => p.items) ?? [];
  const filledOrders = safeAll.filter((o) => o.status === 'FILLED' || o.status === 'PARTIALLY_FILLED');
  const cancelledOrders = safeAll.filter((o) => o.status === 'CANCELLED' || o.status === 'REJECTED');

  const displayedOrders = activeTab === 'ACTIVE' ? safeActive : activeTab === 'FILLED' ? filledOrders : safeAll;
  const filteredOrders = filterOrdersList(displayedOrders, { symbolFilter, sideFilter, search });
  const { executionRate, pendingVolume, topPairs, maxPairNotional } = computeOrdersSummary(safeActive, safeAll, filledOrders);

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

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        icon={<ListOrdered className="w-6 h-6 text-[#f5b642]" />}
        title={t('orders.title')}
        subtitle={t('orders.subtitle')}
        actions={
          <>
            {safeActive.length > 0 && (
              <Button variant="danger" size="sm" isLoading={cancelAllOrders.isPending} onClick={() => { void handleCancelAll(); }} className="text-xs">
                {t('orders.cancelAllCount', { count: safeActive.length })}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => exportOrdersCsv(filteredOrders)} disabled={filteredOrders.length === 0} className="text-xs">
              <Download className="w-3.5 h-3.5 text-[#848e9c]" />
              {t('common.exportCsv')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/trade/BTC_USDT')} className="text-xs">
              <Plus className="w-3.5 h-3.5" />
              {t('orders.newOrder')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard title={t('orders.statActive')} icon={<Clock className="w-3.5 h-3.5 text-[#5e6673]" />} value={safeActive.length} />
        <StatCard title={t('orders.fillRatioCount', { filled: filledOrders.length, total: safeAll.length })} icon={<CheckCircle className="w-3.5 h-3.5 text-[#5e6673]" />} value={`${executionRate}%`} />
        <StatCard title={t('orders.cancelledRejected')} icon={<Zap className="w-3.5 h-3.5 text-[#5e6673]" />} value={cancelledOrders.length} />
        <StatCard title={t('orders.statPendingVol')} icon={<DollarSign className="w-3.5 h-3.5 text-[#5e6673]" />} value={`$${pendingVolume.toFixed(2)}`} />
      </div>

      <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#232933] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <PillTabs
            activeKey={activeTab}
            onChange={setActiveTab}
            tabs={[
              { key: 'ACTIVE', label: `${t('orders.tabActive')} (${safeActive.length})` },
              { key: 'HISTORY', label: `${t('orders.tabAll')} (${safeAll.length})` },
              { key: 'FILLED', label: `${t('orders.tabFilled')} (${filledOrders.length})` },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-1.5 px-2.5 text-xs text-[#eaecef] outline-none cursor-pointer"
            >
              <option value="">{t('orders.allPairsOpt')}</option>
              {markets.map((m) => (
                <option key={m.symbol} value={m.symbol}>{m.symbol.replace('_', '/')}</option>
              ))}
            </select>
            <SearchInput value={search} onChange={setSearch} placeholder={t('orders.searchPlaceholder')} />
            <button
              type="button"
              onClick={() => setSideFilter((prev) => (prev === 'ALL' ? 'BUY' : prev === 'BUY' ? 'SELL' : 'ALL'))}
              title={t('orders.filterSideTitle', { side: sideFilter })}
              className="px-2.5 py-1.5 rounded-lg bg-[#1b2028] border border-[#282f3c] text-xs text-[#848e9c] hover:text-[#eaecef] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{sideFilter === 'ALL' ? t('orders.sideAll') : sideFilter === 'BUY' ? t('orders.sideBuy') : t('orders.sideSell')}</span>
            </button>
          </div>
        </div>

        {cancelError && (
          <div className="p-2 bg-[#f6465d]/10 text-[#f6465d] text-xs px-4 border-b border-[#f6465d]/20">{cancelError}</div>
        )}

        <OrderRowsTable
          orders={filteredOrders}
          isLoading={loadingActive || loadingAll}
          showStatus
          showDate
          showTotalQuote
          emptyMessage={t('orders.empty')}
          getPairMeta={(sym) => getMarketPrecision(markets, sym)}
          cancellingOrderId={cancelOrder.variables}
          isCancelling={cancelOrder.isPending}
          onCancel={(id) => { void handleCancel(id); }}
        />

        {activeTab !== 'ACTIVE' && (
          <LoadMoreFooter
            hasNextPage={hasNextOrders}
            isFetchingNextPage={fetchingNextOrders}
            onLoadMore={() => { void fetchNextOrders(); }}
            label={t('orders.loadMore')}
            borderClassName="border-[#1c212a]"
          />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-sm font-bold text-white mb-1">{t('orders.rulesTitle')}</div>
            <p className="text-xs text-[#848e9c] mb-4">{t('orders.rulesDesc')}</p>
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
            <p className="text-xs text-[#848e9c] mb-4">{t('orders.topPairsDesc', { count: safeAll.length })}</p>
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
                        <span className="text-[#0ecb81]">{t('orders.ordersCount', { count: stat.count })} • ${stat.notional.toFixed(2)}</span>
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
