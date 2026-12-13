import Decimal from 'decimal.js';
import { Landmark, Receipt, TrendingUp } from 'lucide-react';
import { Badge, Card, CoinIcon, EmptyTableRow, LoadingState } from '../ui';
import { formatDateTime, formatDecimal } from '../../lib/utils';
import { estimateAssetUsdValue } from '../../lib/portfolio';
import { useI18n } from '../../lib/i18nContext';
import type { AdminTreasuryOverview, AdminTreasuryWalletItem } from '../../types';

interface TreasuryWalletsGridProps {
  overview?: AdminTreasuryOverview;
  wallets: AdminTreasuryWalletItem[];
  totalBalanceUsd: Decimal;
  totalFeesUsd: Decimal;
  usdtPriceMap: Map<string, Decimal>;
  isLoading: boolean;
}

export function TreasuryWalletsGrid({
  overview,
  wallets,
  totalBalanceUsd,
  totalFeesUsd,
  usdtPriceMap,
  isLoading,
}: TreasuryWalletsGridProps) {
  const { t } = useI18n();

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="bg-gradient-to-br from-[#14171d] to-[#1a1f28]">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-[#848e9c] uppercase tracking-wider">
                {t('admin.treasuryEstTotalFees')}
              </div>
              <div className="text-2xl font-bold text-[#f5b642] font-numeric mt-2">
                ${formatDecimal(totalFeesUsd.toFixed(), 2)}
              </div>
              <div className="text-xs text-[#848e9c] mt-1">
                {t('admin.treasuryCurrAvail')}{' '}
                <span className="text-[#eaecef] font-numeric font-medium">
                  ${formatDecimal(totalBalanceUsd.toFixed(), 2)}
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-[#f5b642]/15 border border-[#f5b642]/30 flex items-center justify-center text-[#f5b642]">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-[#848e9c] uppercase tracking-wider">
                {t('admin.treasuryFeeEntries')}
              </div>
              <div className="text-2xl font-bold text-white font-numeric mt-2">
                {overview?.totalFeeEntries ?? 0}
              </div>
              <div className="text-xs text-[#848e9c] mt-1">
                {t('admin.treasuryLastCollected')}{' '}
                <span className="text-[#eaecef]">
                  {overview?.lastCollectedAt
                    ? formatDateTime(overview.lastCollectedAt)
                    : t('admin.treasuryNoTxYet')}
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-[#0ecb81]/15 border border-[#0ecb81]/30 flex items-center justify-center text-[#0ecb81]">
              <Receipt className="w-5 h-5" />
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-start justify-between">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#848e9c] uppercase tracking-wider">
                {t('admin.treasuryAccountTitle')}
              </div>
              <div className="text-sm font-semibold text-white mt-2 truncate">
                {overview?.account.email ?? '—'}
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                <Badge variant="purple" size="sm">
                  {overview?.account.role ?? 'SYSTEM'}
                </Badge>
                <span className="text-[11px] text-[#5e6673] font-mono truncate">
                  {overview?.account.id ?? ''}
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-[#3b82f6]/15 border border-[#3b82f6]/30 flex items-center justify-center text-[#60a5fa] shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
          </div>
        </Card>
      </div>

      <Card title={t('admin.treasuryWalletsTitle')} noPadding>
        {isLoading ? (
          <LoadingState />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                  <th className="py-3 px-4 font-medium">{t('admin.colAsset')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.colCurrBal')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.colTotalFees')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.colEstUsd')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.colFeeEntriesCount')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.colLastUpdated')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {wallets.length === 0 ? (
                  <EmptyTableRow colSpan={6} message={t('admin.noSystemAssets')} />
                ) : (
                  wallets.map((w) => {
                    const feeUsd = estimateAssetUsdValue(
                      w.totalFeesCollected,
                      w.assetSymbol,
                      usdtPriceMap,
                    );
                    const precision = Math.min(Math.max(w.decimals, 2), 8);
                    return (
                      <tr key={w.assetId} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <CoinIcon symbol={w.assetSymbol} size="md" />
                            <div>
                              <div className="font-semibold text-white">{w.assetSymbol}</div>
                              <div className="text-[11px] text-[#848e9c]">{w.assetName}</div>
                            </div>
                          </div>
                        </td>
                        <td
                          className="py-3 px-4 text-right font-numeric text-white font-medium"
                          title={w.availableBalance}
                        >
                          {formatDecimal(w.availableBalance, precision)}
                        </td>
                        <td
                          className="py-3 px-4 text-right font-numeric text-[#0ecb81] font-semibold"
                          title={w.totalFeesCollected}
                        >
                          {formatDecimal(w.totalFeesCollected, precision)}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">
                          {feeUsd.greaterThan(0) ? `$${formatDecimal(feeUsd.toFixed(), 2)}` : '$0.00'}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">
                          {w.feeEntryCount}
                        </td>
                        <td className="py-3 px-4 text-right text-[#848e9c]">
                          {w.updatedAt ? formatDateTime(w.updatedAt) : '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
