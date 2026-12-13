import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, Download, FileText, History, RotateCw, TrendingUp } from 'lucide-react';
import { useInfiniteUserTrades, useMarkets } from '../hooks/useApi';
import { useDateRangeFilter, type DateRangeFilter } from '../hooks/useUiHelpers';
import { Button, LoadMoreFooter, PageHeader, PillTabs, SearchInput, StatCard } from '../components/ui';
import { ExecutedTradesTable } from '../components/trades/ExecutedTradesTable';
import { computeTradesSummary, exportTradesCsv, filterTradesList } from '../lib/analytics';
import { getMarketPrecision } from '../lib/portfolio';
import { useI18n } from '../lib/i18nContext';

export function TradesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const dateRangeLabels: Record<DateRangeFilter, string> = {
    ALL: t('trades.rangeAll'),
    '24H': t('trades.range24h'),
    '7D': t('trades.range7d'),
    '30D': t('trades.range30d'),
  };
  const [sideTab, setSideTab] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'MAKER' | 'TAKER'>('ALL');
  const [symbolFilter, setSymbolFilter] = useState<string>('');
  const { dateRange, cycleDateRange, filterByDateRange } = useDateRangeFilter();
  const [search, setSearch] = useState('');

  const { data: markets = [] } = useMarkets();
  const {
    data: tradePages,
    isLoading,
    hasNextPage: hasNextTrades,
    isFetchingNextPage: fetchingNextTrades,
    fetchNextPage: fetchNextTrades,
    refetch: refetchTrades,
  } = useInfiniteUserTrades(symbolFilter || undefined);
  const executedTrades = tradePages?.pages.flatMap((p) => p.items) ?? [];

  const dateFilteredTrades = filterByDateRange(executedTrades, (trade) => trade.matchedAt);
  const filteredTrades = filterTradesList(dateFilteredTrades, { symbolFilter, sideTab, roleFilter, search });
  const { makerCount, makerPct, totalQuoteVolume, buyQuoteVolume, sellQuoteVolume, topPairs } =
    computeTradesSummary(dateFilteredTrades);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        icon={<History className="w-6 h-6 text-[#f5b642]" />}
        title={t('trades.title')}
        subtitle={t('trades.subtitle')}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={cycleDateRange} className="text-xs">
              <Clock className="w-3.5 h-3.5 text-[#f5b642]" />
              {dateRangeLabels[dateRange]}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => exportTradesCsv(filteredTrades)} disabled={filteredTrades.length === 0} className="text-xs">
              <Download className="w-3.5 h-3.5 text-[#848e9c]" />
              {t('common.exportCsv')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => { void refetchTrades(); }} className="text-xs">
              <RotateCw className="w-3.5 h-3.5" />
              {t('common.refresh')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          title={t('trades.statTotalTrades')}
          badge={<span className="text-[11px] text-[#848e9c] font-numeric">{dateRangeLabels[dateRange]}</span>}
          value={dateFilteredTrades.length}
        />
        <StatCard
          title={t('trades.statMakerRatio')}
          badge={<span className="text-[11px] text-[#848e9c] font-numeric">{makerCount}M / {dateFilteredTrades.length - makerCount}T</span>}
          value={`${makerPct}%`}
        />
        <StatCard title={t('trades.statVolume')} value={`$${totalQuoteVolume.toFixed(2)}`} />
        <StatCard
          title={t('trades.statBuySell')}
          value={
            <span className="text-lg">
              <span className="text-[#0ecb81]">+${buyQuoteVolume.toFixed(2)}</span>
              <span className="text-[#5e6673] mx-1.5">/</span>
              <span className="text-[#f6465d]">${sellQuoteVolume.toFixed(2)}</span>
            </span>
          }
        />
      </div>

      <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#232933] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <PillTabs compact activeKey={sideTab} onChange={setSideTab} tabs={[{ key: 'ALL', label: 'ALL' }, { key: 'BUY', label: 'BUY' }, { key: 'SELL', label: 'SELL' }]} />
            <PillTabs compact activeKey={roleFilter} onChange={setRoleFilter} tabs={[{ key: 'ALL', label: 'ALL' }, { key: 'MAKER', label: 'MAKER' }, { key: 'TAKER', label: 'TAKER' }]} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-1.5 px-2.5 text-xs text-[#eaecef] outline-none cursor-pointer"
            >
              <option value="">{t('trades.allPairsOpt')}</option>
              {markets.map((m) => (
                <option key={m.symbol} value={m.symbol}>{m.symbol.replace('_', '/')}</option>
              ))}
            </select>
            <SearchInput value={search} onChange={setSearch} placeholder={t('trades.searchPlaceholder')} />
          </div>
        </div>

        <ExecutedTradesTable
          trades={filteredTrades}
          isLoading={isLoading}
          showOrderRef
          emptyMessage={t('trades.empty')}
          getPairMeta={(sym) => getMarketPrecision(markets, sym)}
        />

        <LoadMoreFooter
          hasNextPage={hasNextTrades}
          isFetchingNextPage={fetchingNextTrades}
          onLoadMore={() => { void fetchNextTrades(); }}
          label={t('trades.loadMore')}
          borderClassName="border-[#1c212a]"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white mb-1">
              <TrendingUp className="w-4 h-4 text-[#f5b642]" />
              {t('trades.pairSummaryTitle')}
            </div>
            <p className="text-xs text-[#848e9c] mb-4">{t('trades.pairSummaryDesc', { range: dateRangeLabels[dateRange] })}</p>
            {topPairs.length === 0 ? (
              <div className="p-4 bg-[#1b2028] rounded-lg border border-[#282f3c] text-xs text-[#5e6673]">{t('trades.noFillsRange')}</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {topPairs.map(([sym, stat]) => (
                  <div key={sym} className="p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c]">
                    <div className="text-[10px] text-[#848e9c] uppercase tracking-wider mb-1">{t('trades.fillsRecorded', { count: stat.count })}</div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white text-base">{sym.replace('_', '/')}</span>
                      <span className="text-xs font-semibold text-[#0ecb81] font-numeric">${stat.quoteVol.toFixed(2)} Vol</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="text-[11px] text-[#5e6673] mt-4 pt-3 border-t border-[#1c212a]">
            {t('trades.paginatedNote')} <code className="text-[#eaecef]">GET /orders/trades/me</code>.
          </div>
        </div>

        <div className="lg:col-span-4 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-sm font-bold text-white mb-3">{t('trades.quickAudit')}</div>
            <div className="space-y-2.5">
              <div onClick={() => navigate('/ledger')} className="p-2.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between cursor-pointer hover:border-[#363d4a] transition-colors">
                <div className="flex items-center gap-2.5">
                  <RotateCw className="w-4 h-4 text-[#f5b642]" />
                  <div>
                    <div className="text-xs font-semibold text-white">{t('trades.reconcileLedger')}</div>
                    <div className="text-[10px] text-[#848e9c]">{t('trades.reconcileLedgerDesc')}</div>
                  </div>
                </div>
                <span className="text-xs text-[#848e9c]">→</span>
              </div>
              <div onClick={() => exportTradesCsv(filteredTrades)} className="p-2.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between cursor-pointer hover:border-[#363d4a] transition-colors">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-4 h-4 text-[#0ecb81]" />
                  <div>
                    <div className="text-xs font-semibold text-white">{t('trades.exportTradeCsv')}</div>
                    <div className="text-[10px] text-[#848e9c]">{t('trades.exportTradeCsvDesc')}</div>
                  </div>
                </div>
                <span className="text-xs text-[#848e9c]">→</span>
              </div>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => { void refetchTrades(); }} className="w-full mt-3 text-xs">
            {t('trades.syncLatest')}
          </Button>
        </div>
      </div>
    </div>
  );
}
