import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { adminApi } from '../../api/admin';
import { useCursorInfiniteQuery, useMarkets } from '../../hooks/useApi';
import { Badge, Card, EmptyTableRow, LoadMoreFooter, LoadingState } from '../ui';
import { formatDateTime, formatDecimal, truncateMiddle } from '../../lib/utils';
import { estimateAssetUsdValue, getUsdtPriceMap } from '../../lib/portfolio';
import { useI18n } from '../../lib/i18nContext';
import { TreasuryWalletsGrid } from './TreasuryWalletsGrid';

export function AdminTreasuryTab() {
  const { t } = useI18n();
  const [assetFilter, setAssetFilter] = useState<string>('');
  const { data: publicMarkets = [] } = useMarkets();

  const usdtPriceMap = getUsdtPriceMap(publicMarkets);

  const { data: treasuryOverview, isLoading: loadingTreasury } = useQuery({
    queryKey: ['admin', 'treasury', 'overview'],
    queryFn: () => adminApi.getTreasuryOverview(),
    refetchInterval: 15_000,
  });

  const {
    data: treasuryLedgerPages,
    isLoading: loadingTreasuryLedger,
    isFetchingNextPage: fetchingNextLedger,
    hasNextPage: hasNextLedger,
    fetchNextPage: fetchNextLedger,
  } = useCursorInfiniteQuery({
    queryKey: ['admin', 'treasury', 'ledger', assetFilter],
    queryFn: (cursor) =>
      adminApi.getTreasuryLedger({
        assetSymbol: assetFilter || undefined,
        cursor,
        limit: 20,
      }),
  });

  const treasuryWallets = treasuryOverview?.wallets ?? [];
  const treasuryLedgerItems = treasuryLedgerPages?.pages.flatMap((page) => page.items) ?? [];

  let totalBalanceUsd = new Decimal(0);
  let totalFeesUsd = new Decimal(0);
  treasuryWallets.forEach((w) => {
    totalBalanceUsd = totalBalanceUsd.add(
      estimateAssetUsdValue(w.totalBalance, w.assetSymbol, usdtPriceMap),
    );
    totalFeesUsd = totalFeesUsd.add(
      estimateAssetUsdValue(w.totalFeesCollected, w.assetSymbol, usdtPriceMap),
    );
  });

  return (
    <div className="space-y-6">
      <TreasuryWalletsGrid
        overview={treasuryOverview}
        wallets={treasuryWallets}
        totalBalanceUsd={totalBalanceUsd}
        totalFeesUsd={totalFeesUsd}
        usdtPriceMap={usdtPriceMap}
        isLoading={loadingTreasury}
      />

      <Card
        title={t('admin.treasuryLedgerTitle')}
        action={
          <div className="flex items-center gap-2">
            <select
              aria-label={t('admin.filterByAssetAria')}
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value)}
              className="bg-[#0b0e11] border border-[#2b3240] rounded-md px-2.5 py-1 text-xs text-[#eaecef] outline-none focus:border-[#f5b642]"
            >
              <option value="">{t('admin.allAssets')}</option>
              {treasuryWallets.map((w) => (
                <option key={w.assetId} value={w.assetSymbol}>
                  {w.assetSymbol}
                </option>
              ))}
            </select>
          </div>
        }
        noPadding
      >
        {loadingTreasuryLedger ? (
          <LoadingState />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                    <th className="py-3 px-4 font-medium">{t('admin.colTime')}</th>
                    <th className="py-3 px-4 font-medium">{t('admin.colAsset')}</th>
                    <th className="py-3 px-4 font-medium">{t('admin.colMarket')}</th>
                    <th className="py-3 px-4 font-medium">{t('admin.colType')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('admin.colAmount')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('admin.colBeforeAfter')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('admin.colRef')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212a]">
                  {treasuryLedgerItems.length === 0 ? (
                    <EmptyTableRow colSpan={7} message={t('admin.treasuryNoLedger')} />
                  ) : (
                    treasuryLedgerItems.map((entry) => {
                      const isPositive = !entry.amount.startsWith('-');
                      return (
                        <tr key={entry.id} className="hover:bg-[#1a1e26] transition-colors">
                          <td className="py-3 px-4 text-[#848e9c] whitespace-nowrap">
                            {formatDateTime(entry.createdAt)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-white">{entry.assetSymbol}</td>
                          <td className="py-3 px-4">
                            {entry.marketSymbol ? (
                              <div>
                                <span className="font-medium text-[#eaecef]">
                                  {entry.marketSymbol}
                                </span>
                                {entry.executionPrice && entry.executedQuantity && (
                                  <div className="text-[10px] text-[#848e9c] font-numeric">
                                    {formatDecimal(entry.executedQuantity, 6)} @{' '}
                                    {formatDecimal(entry.executionPrice, 2)}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[#5e6673]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant="yellow" size="sm">{entry.entryType}</Badge>
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-numeric font-semibold ${
                              isPositive ? 'text-[#0ecb81]' : 'text-[#f6465d]'
                            }`}
                            title={entry.amount}
                          >
                            {isPositive
                              ? `+${formatDecimal(entry.amount, 8)}`
                              : formatDecimal(entry.amount, 8)}
                          </td>
                          <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">
                            {formatDecimal(entry.beforeBalance, 6)} →{' '}
                            <span className="text-[#eaecef]">{formatDecimal(entry.afterBalance, 6)}</span>
                          </td>
                          <td
                            className="py-3 px-4 text-right font-mono text-[11px] text-[#848e9c]"
                            title={`${entry.referenceType}: ${entry.referenceId}`}
                          >
                            {entry.referenceType} #{truncateMiddle(entry.referenceId, 8, 0)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <LoadMoreFooter
              hasNextPage={hasNextLedger}
              isFetchingNextPage={fetchingNextLedger}
              onLoadMore={() => { void fetchNextLedger(); }}
              label={t('admin.loadMoreEntries')}
            />
          </>
        )}
      </Card>
    </div>
  );
}
