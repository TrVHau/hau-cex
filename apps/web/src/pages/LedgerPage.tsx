import { useState } from 'react';
import Decimal from 'decimal.js';
import { ArrowDownLeft, ArrowUpRight, Calendar, Clock, Download, FileText, Filter, ShieldCheck, TrendingUp } from 'lucide-react';
import { useInfiniteLedger } from '../hooks/useApi';
import { useDateRangeFilter, type DateRangeFilter } from '../hooks/useUiHelpers';
import { Badge, Button, CoinIcon, EmptyTableRow, LoadMoreFooter, LoadingState, PageHeader, PillTabs, SearchInput, StatCard } from '../components/ui';
import { computeLedgerSummary, exportLedgerCsv, filterLedgerEntries, type LedgerTabType } from '../lib/analytics';
import { formatDateTime, formatDecimal, truncateMiddle } from '../lib/utils';
import { useI18n } from '../lib/i18nContext';
import type { LedgerEntry } from '../types';

export function LedgerPage() {
  const { t } = useI18n();
  const dateRangeLabels: Record<DateRangeFilter, string> = {
    ALL: t('ledger.rangeAll'),
    '24H': t('ledger.range24h'),
    '7D': t('ledger.range7d'),
    '30D': t('ledger.range30d'),
  };
  const [activeTab, setActiveTab] = useState<LedgerTabType>('ALL');
  const [balanceFilter, setBalanceFilter] = useState<'ALL' | 'AVAILABLE' | 'LOCKED'>('ALL');
  const { dateRange, cycleDateRange, filterByDateRange } = useDateRangeFilter();
  const [search, setSearch] = useState('');

  const serverEntryType =
    activeTab === 'WITHDRAW'
      ? ('WITHDRAWAL' as const)
      : activeTab === 'TRADE'
        ? ('TRADE_SETTLEMENT' as const)
        : activeTab === 'FEE'
          ? ('TRADING_FEE' as const)
          : undefined;

  const { data: ledgerPages, isLoading, hasNextPage: hasNextLedger, isFetchingNextPage: fetchingNextLedger, fetchNextPage: fetchNextLedger } =
    useInfiniteLedger({
      ...(balanceFilter !== 'ALL' ? { balanceType: balanceFilter } : {}),
      ...(serverEntryType ? { entryType: serverEntryType } : {}),
    });
  const ledger = ledgerPages?.pages.flatMap((p) => p.items) ?? [];
  const dateFilteredLedger = filterByDateRange(ledger, (entry) => entry.createdAt);
  const filteredLedger = filterLedgerEntries(dateFilteredLedger, { search, balanceFilter, activeTab });
  const { creditEntries, debitEntries, feeEntries, usdtNetMovement, assetNetTotals } = computeLedgerSummary(dateFilteredLedger);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        icon={<FileText className="w-6 h-6 text-[#f5b642]" />}
        title={t('ledger.title')}
        subtitle={t('ledger.subtitle')}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={cycleDateRange} className="text-xs">
              <Calendar className="w-3.5 h-3.5 text-[#f5b642]" />
              {dateRangeLabels[dateRange]}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => exportLedgerCsv(filteredLedger)} disabled={filteredLedger.length === 0} className="text-xs">
              <Download className="w-3.5 h-3.5 text-[#848e9c]" />
              {t('common.exportCsv')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard title={t('ledger.credits')} badge={<ArrowDownLeft className="w-3.5 h-3.5 text-[#0ecb81]" />} value={t('ledger.entriesCount', { count: creditEntries })} />
        <StatCard title={t('ledger.debits')} badge={<ArrowUpRight className="w-3.5 h-3.5 text-[#f6465d]" />} value={t('ledger.entriesCount', { count: debitEntries })} />
        <StatCard
          title={t('ledger.netAvailUsdt')}
          badge={<TrendingUp className="w-3.5 h-3.5 text-[#0ecb81]" />}
          value={<span className={usdtNetMovement.gte(0) ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>{usdtNetMovement.gte(0) ? '+' : ''}{usdtNetMovement.toFixed(2)} USDT</span>}
        />
        <StatCard title={t('ledger.feeEntries')} badge={<Clock className="w-3.5 h-3.5 text-[#f5b642]" />} value={t('ledger.entriesCount', { count: feeEntries })} />
      </div>

      <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#232933] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-bold text-white">{t('ledger.journalTitle')}</span>
            <Badge variant="gray" size="sm">{t('ledger.totalCount', { count: filteredLedger.length })}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PillTabs
              compact
              activeKey={activeTab}
              onChange={setActiveTab}
              tabs={[
                { key: 'ALL', label: t('ledger.tabAll') },
                { key: 'DEPOSIT', label: t('ledger.tabDeposit') },
                { key: 'WITHDRAW', label: t('ledger.tabWithdraw') },
                { key: 'TRANSFER', label: t('ledger.tabTransfer') },
                { key: 'LOCK', label: t('ledger.tabLock') },
                { key: 'TRADE', label: t('ledger.tabTrade') },
                { key: 'FEE', label: t('ledger.tabFee') },
              ]}
            />
            <SearchInput value={search} onChange={setSearch} placeholder={t('ledger.searchPlaceholder')} widthClass="w-52" />
            <button
              type="button"
              onClick={() => setBalanceFilter((prev) => (prev === 'ALL' ? 'AVAILABLE' : prev === 'AVAILABLE' ? 'LOCKED' : 'ALL'))}
              title={t('ledger.filterBalanceTitle', { type: balanceFilter })}
              className="px-2.5 py-1.5 rounded-lg bg-[#1b2028] border border-[#282f3c] text-xs text-[#848e9c] hover:text-[#eaecef] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{balanceFilter}</span>
            </button>
          </div>
        </div>

        {isLoading ? (
          <LoadingState className="p-12" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-numeric">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#1c212a] text-left font-sans">
                  <th className="py-3 px-4 font-medium">{t('ledger.colTimestampId')}</th>
                  <th className="py-3 px-4 font-medium">{t('ledger.colType')}</th>
                  <th className="py-3 px-4 font-medium">{t('ledger.colBucket')}</th>
                  <th className="py-3 px-4 font-medium">{t('ledger.colAsset')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('ledger.colAmount')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('ledger.colBeforeAfter')}</th>
                  <th className="py-3 px-4 font-medium font-sans text-right">{t('ledger.colRef')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {filteredLedger.length === 0 ? (
                  <EmptyTableRow colSpan={7} message={t('ledger.empty')} className="py-10" />
                ) : (
                  filteredLedger.map((entry: LedgerEntry) => {
                    let isCredit = false;
                    let isDebit = false;
                    try {
                      const d = new Decimal(entry.amount);
                      isCredit = d.gt(0);
                      isDebit = d.lt(0);
                    } catch { /* ignore */ }
                    const entryVariant =
                      entry.entryType === 'DEPOSIT' || entry.entryType === 'INITIAL_BALANCE'
                        ? 'green'
                        : entry.entryType === 'ORDER_LOCK'
                          ? 'red'
                          : entry.entryType === 'TRADING_FEE' || entry.entryType === 'WITHDRAWAL_FEE'
                            ? 'yellow'
                            : 'blue';

                    return (
                      <tr key={entry.id} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-3 px-4">
                          <div className="text-white font-medium">{formatDateTime(entry.createdAt)}</div>
                          <div className="text-[10px] text-[#5e6673] font-mono">LDG-{entry.id.slice(0, 8)}</div>
                        </td>
                        <td className="py-3 px-4 font-sans"><Badge variant={entryVariant} size="sm">{entry.entryType}</Badge></td>
                        <td className="py-3 px-4 font-sans"><Badge variant={entry.balanceType === 'AVAILABLE' ? 'gray' : 'yellow'} size="sm">{entry.balanceType}</Badge></td>
                        <td className="py-3 px-4 font-bold text-white font-sans">
                          <div className="flex items-center gap-2"><CoinIcon symbol={entry.asset} size="xs" /><span>{entry.asset}</span></div>
                        </td>
                        <td className={`py-3 px-4 text-right font-bold ${isCredit ? 'text-[#0ecb81]' : isDebit ? 'text-[#f6465d]' : 'text-white'}`}>
                          {isCredit ? '+' : ''}{formatDecimal(entry.amount, 6)}
                        </td>
                        <td className="py-3 px-4 text-right text-[#848e9c]">
                          {formatDecimal(entry.beforeBalance, 4)} → <span className="text-[#eaecef]">{formatDecimal(entry.balanceAfter, 4)}</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-[#848e9c] text-[11px]">
                          <div>{entry.referenceType ?? 'OP'}</div>
                          <div className="text-[10px] text-[#5e6673]">{truncateMiddle(entry.referenceId ?? entry.operationId, 12, 0)}</div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        <LoadMoreFooter
          hasNextPage={hasNextLedger}
          isFetchingNextPage={fetchingNextLedger}
          onLoadMore={() => { void fetchNextLedger(); }}
          label={t('ledger.loadMore')}
          borderClassName="border-[#1c212a]"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
              <ShieldCheck className="w-4 h-4 text-[#f5b642]" />
              {t('ledger.verifyTitle')}
            </div>
            <p className="text-xs text-[#848e9c] leading-relaxed">{t('ledger.verifyDesc')}</p>
          </div>
          <div className="mt-4 pt-3 border-t border-[#1c212a] text-xs text-[#5e6673]">
            {t('ledger.windowSummary', { range: dateRangeLabels[dateRange], shown: filteredLedger.length, total: ledger.length })}
          </div>
        </div>

        <div className="lg:col-span-4 bg-[#14171d] border border-[#232933] rounded-xl p-5">
          <div className="text-[10px] text-[#848e9c] uppercase tracking-wider font-semibold mb-3">
            {t('ledger.netMovementTitle', { range: dateRangeLabels[dateRange].toUpperCase() })}
          </div>
          <div className="space-y-3 font-numeric text-xs">
            {Object.entries(assetNetTotals).length === 0 ? (
              <div className="text-[#5e6673] font-sans">{t('ledger.noAvailMovement')}</div>
            ) : (
              Object.entries(assetNetTotals).map(([asset, net]) => (
                <div key={asset} className="flex items-center justify-between">
                  <div className="flex items-center gap-2"><CoinIcon symbol={asset} size="xs" /><span className="text-white font-sans font-semibold">{asset}</span></div>
                  <span className={`font-bold ${net.gte(0) ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>{net.gte(0) ? '+' : ''}{net.toFixed(6)} {asset}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
