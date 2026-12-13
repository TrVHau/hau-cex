import { useNavigate } from 'react-router-dom';
import { Activity, ArrowDownRight, ArrowLeftRight, ArrowUpRight, BarChart2, ListOrdered } from 'lucide-react';
import { useCurrentUser, usePreferences } from '../hooks/useAuth';
import { useActiveOrders, useMarkets, useWallets } from '../hooks/useApi';
import { Badge, Button, CoinIcon, EmptyTableRow, LoadingState, PageHeader } from '../components/ui';
import { PortfolioMixCard } from '../components/dashboard/PortfolioMixCard';
import { formatDecimal, formatDisplayCurrency, formatPrice } from '../lib/utils';
import { computeMarkets24hVolumeUsd, computePortfolioValuation } from '../lib/portfolio';
import { useI18n } from '../lib/i18nContext';

const ALLOC_COLORS = ['#f5b642', '#0ecb81', '#3b82f6', '#a855f7', '#ec4899'];

export function DashboardPage() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { data: user } = useCurrentUser();
  const { data: preferences } = usePreferences();
  const { data: balances = [], isLoading: loadingWallets } = useWallets();
  const { data: markets = [] } = useMarkets();
  const { data: activeOrders = [] } = useActiveOrders();

  const baseCurrency = preferences?.baseCurrency ?? 'USDT';
  const { totalUsd, lockedUsd, totalBtc, btcPrice, allocations } = computePortfolioValuation(balances, markets, 8);
  const btcMarket = markets.find((m) => m.symbol === 'BTC_USDT');
  const allocationItems = allocations.map((item) => ({
    ...item,
    usdValue: item.usdValue.toFixed(),
    color: ALLOC_COLORS[item.index % ALLOC_COLORS.length],
  }));
  const exchangeVol24hUsd = computeMarkets24hVolumeUsd(markets, true);
  const readyMarketsCount = markets.filter((m) => m.status === 'READY').length;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        title={t('dashboard.title')}
        subtitle={
          <>
            {t('dashboard.welcomePrefix')}{' '}
            <span className="text-[#eaecef] font-medium">{user?.email ?? t('topbar.guest')}</span>.{' '}
            {t('dashboard.telemetryDesc')}
          </>
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => navigate('/wallet?action=deposit')} className="text-xs">
              <ArrowDownRight className="w-3.5 h-3.5 text-[#0ecb81]" />{t('dashboard.depositBtn')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => navigate('/wallet')} className="text-xs">
              <ArrowUpRight className="w-3.5 h-3.5 text-[#f6465d]" />{t('dashboard.withdrawBtn')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/trade/BTC_USDT')} className="text-xs">
              <ArrowLeftRight className="w-3.5 h-3.5" />{t('dashboard.tradeNowBtn')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#848e9c] uppercase tracking-wider font-semibold">
              <span>{t('dashboard.totalBalance')}</span>
              <Badge variant="green" size="sm">{t('dashboard.liveLedger')}</Badge>
            </div>
            <div className="mt-3 flex items-baseline gap-3">
              <div className="text-3xl font-black text-white font-numeric tracking-tight">
                {formatDisplayCurrency(totalUsd, baseCurrency)}
              </div>
              <span className="text-xs text-[#848e9c] font-numeric">≈ {totalBtc} BTC</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mt-6 pt-4 border-t border-[#1c212a] text-xs">
            <div>
              <div className="text-[#848e9c]">{t('dashboard.availValuation')}</div>
              <div className="text-white font-bold font-numeric mt-0.5">{formatDisplayCurrency(totalUsd.minus(lockedUsd), baseCurrency)}</div>
            </div>
            <div>
              <div className="text-[#848e9c]">{t('dashboard.lockedOrders')}</div>
              <div className="text-[#f5b642] font-bold font-numeric mt-0.5">{formatDisplayCurrency(lockedUsd, baseCurrency)}</div>
            </div>
            <div>
              <div className="text-[#848e9c]">{t('dashboard.activeOpenOrders')}</div>
              <div className="text-white font-bold font-numeric mt-0.5 flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5 text-[#f5b642]" />
                {activeOrders.length}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#848e9c] uppercase tracking-wider font-semibold mb-3">
            <span>{t('dashboard.exchangeStats')}</span>
            <Activity className="w-4 h-4 text-[#0ecb81]" />
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.exchange24hVol')}</div>
              <div className="text-white font-bold font-numeric text-sm mt-1">{formatDisplayCurrency(exchangeVol24hUsd, baseCurrency)}</div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.activeMarkets')}</div>
              <div className="text-[#0ecb81] font-bold font-numeric text-sm mt-1">{readyMarketsCount} / {markets.length} {t('dashboard.readySuffix')}</div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.btcLast')}</div>
              <div className="text-white font-bold font-numeric text-sm mt-1">
                {btcPrice ? `$${formatPrice(btcPrice.toFixed(), btcMarket?.tickSize)}` : t('dashboard.noTradesShort')}
              </div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.enginePolicy')}</div>
              <div className="text-[#f5b642] font-bold text-sm mt-1 flex items-center gap-1">
                <BarChart2 className="w-3.5 h-3.5" />LIMIT &amp; MARKET
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#232933] flex items-center justify-between">
            <div className="text-sm font-semibold text-white">{t('dashboard.walletAssetsTitle', { count: balances.length })}</div>
            <Button variant="ghost" size="xs" onClick={() => navigate('/wallet')}>{t('dashboard.manageWallets')}</Button>
          </div>
          {loadingWallets ? (
            <LoadingState className="p-10" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                    <th className="py-3 px-4 font-medium">{t('dashboard.colAsset')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('dashboard.colTotalBal')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('dashboard.colAvail')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('dashboard.colLocked')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('dashboard.colAction')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212a]">
                  {balances.length === 0 ? (
                    <EmptyTableRow colSpan={5} message={t('dashboard.emptyWallet')} />
                  ) : (
                    balances.map((b) => (
                      <tr key={b.asset} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <CoinIcon symbol={b.asset} size="sm" />
                            <span className="font-semibold text-white">{b.asset}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-numeric font-medium text-white">{formatDecimal(b.total, 6)}</td>
                        <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">{formatDecimal(b.available, 6)}</td>
                        <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">{formatDecimal(b.locked, 6)}</td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => navigate(`/trade/${b.asset === 'USDT' ? 'BTC_USDT' : `${b.asset}_USDT`}`)}
                            className="text-[#f5b642] hover:text-[#f5b642]"
                          >
                            {t('markets.tradeBtn')}
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <PortfolioMixCard allocationItems={allocationItems} baseCurrency={baseCurrency} />
      </div>
    </div>
  );
}
