import { useNavigate } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowLeftRight,
  Activity,
  BarChart2,
  ListOrdered,
  PieChart,
} from 'lucide-react';
import { useCurrentUser, usePreferences } from '../hooks/useAuth';
import { useWallets, useMarkets, useActiveOrders } from '../hooks/useApi';
import { Button, Badge, Spinner, CoinIcon } from '../components/ui';
import { formatDecimal, formatDisplayCurrency, formatPrice } from '../lib/utils';
import { useI18n } from '../lib/i18nContext';
import Decimal from 'decimal.js';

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

  // Tính tổng giá trị tài sản thật (USD/USDT) & phân bổ theo từng coin
  let totalUsd = new Decimal(0);
  let lockedUsd = new Decimal(0);

  const allocationItems: Array<{
    asset: string;
    usdValue: Decimal;
    pct: number;
    color: string;
  }> = [];

  balances.forEach((b, idx) => {
    try {
      let price = new Decimal(0);
      if (b.asset === 'USDT' || b.asset === 'USDC') {
        price = new Decimal(1);
      } else {
        const m = markets.find((item) => item.baseAsset === b.asset && item.quoteAsset === 'USDT');
        const rawPrice = m?.lastPrice ?? m?.ticker?.lastPrice;
        if (rawPrice) price = new Decimal(rawPrice);
      }

      const usdVal = new Decimal(b.total).mul(price);
      const lockedVal = new Decimal(b.locked).mul(price);
      totalUsd = totalUsd.add(usdVal);
      lockedUsd = lockedUsd.add(lockedVal);

      if (usdVal.gt(0)) {
        allocationItems.push({
          asset: b.asset,
          usdValue: usdVal,
          pct: 0,
          color: ALLOC_COLORS[idx % ALLOC_COLORS.length],
        });
      }
    } catch {
      // ignore invalid decimal
    }
  });

  if (totalUsd.gt(0)) {
    allocationItems.forEach((item) => {
      item.pct = item.usdValue.div(totalUsd).mul(100).toNumber();
    });
    allocationItems.sort((a, b) => b.pct - a.pct);
  }

  const btcMarket = markets.find((m) => m.symbol === 'BTC_USDT');
  const btcPrice = btcMarket?.lastPrice ?? btcMarket?.ticker?.lastPrice ?? null;
  let totalBtc = '0.00000000';
  try {
    if (btcPrice && new Decimal(btcPrice).gt(0)) {
      totalBtc = totalUsd.div(new Decimal(btcPrice)).toFixed(8);
    }
  } catch {
    // ignore
  }

  // Real HAU-CEX exchange metrics across all markets
  let exchangeVol24hUsd = new Decimal(0);
  markets.forEach((m) => {
    const qVol = m.ticker?.quoteVolume24h;
    if (qVol && (m.quoteAsset === 'USDT' || m.quoteAsset === 'USDC')) {
      try {
        exchangeVol24hUsd = exchangeVol24hUsd.add(new Decimal(qVol));
      } catch {
        // ignore
      }
    }
  });
  const readyMarketsCount = markets.filter((m) => m.status === 'READY').length;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">{t('dashboard.title')}</h1>
          <p className="text-xs text-[#848e9c] mt-1">
            {t('dashboard.welcomePrefix')}{' '}
            <span className="text-[#eaecef] font-medium">{user?.email ?? t('topbar.guest')}</span>.{' '}
            {t('dashboard.telemetryDesc')}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/wallet?action=deposit')}
            className="text-xs"
          >
            <ArrowDownRight className="w-3.5 h-3.5 text-[#0ecb81]" />
            {t('dashboard.depositBtn')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/wallet')}
            className="text-xs"
          >
            <ArrowUpRight className="w-3.5 h-3.5 text-[#f6465d]" />
            {t('dashboard.withdrawBtn')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/trade/BTC_USDT')}
            className="text-xs"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            {t('dashboard.tradeNowBtn')}
          </Button>
        </div>
      </div>

      {/* Top Portfolio & Exchange Metrics Cards (100% Real Data) */}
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
              <div className="text-white font-bold font-numeric mt-0.5">
                {formatDisplayCurrency(totalUsd.minus(lockedUsd), baseCurrency)}
              </div>
            </div>
            <div>
              <div className="text-[#848e9c]">{t('dashboard.lockedOrders')}</div>
              <div className="text-[#f5b642] font-bold font-numeric mt-0.5">
                {formatDisplayCurrency(lockedUsd, baseCurrency)}
              </div>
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
              <div className="text-white font-bold font-numeric text-sm mt-1">
                {formatDisplayCurrency(exchangeVol24hUsd, baseCurrency)}
              </div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.activeMarkets')}</div>
              <div className="text-[#0ecb81] font-bold font-numeric text-sm mt-1">
                {readyMarketsCount} / {markets.length} {t('dashboard.readySuffix')}
              </div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.btcLast')}</div>
              <div className="text-white font-bold font-numeric text-sm mt-1">
                {btcPrice ? `$${formatPrice(btcPrice, btcMarket?.tickSize)}` : t('dashboard.noTradesShort')}
              </div>
            </div>
            <div className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
              <div className="text-[#848e9c] text-[10px]">{t('dashboard.enginePolicy')}</div>
              <div className="text-[#f5b642] font-bold text-sm mt-1 flex items-center gap-1">
                <BarChart2 className="w-3.5 h-3.5" />
                LIMIT &amp; MARKET
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Assets Table & Real Portfolio Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#232933] flex items-center justify-between">
            <div className="text-sm font-semibold text-white">{t('dashboard.walletAssetsTitle', { count: balances.length })}</div>
            <Button variant="ghost" size="xs" onClick={() => navigate('/wallet')}>
              {t('dashboard.manageWallets')}
            </Button>
          </div>
          {loadingWallets ? (
            <div className="p-10 flex justify-center">
              <Spinner />
            </div>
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
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#5e6673]">
                        {t('dashboard.emptyWallet')}
                      </td>
                    </tr>
                  ) : (
                    balances.map((b) => (
                      <tr key={b.asset} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <CoinIcon symbol={b.asset} size="sm" />
                            <span className="font-semibold text-white">{b.asset}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-numeric font-medium text-white">
                          {formatDecimal(b.total, 6)}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">
                          {formatDecimal(b.available, 6)}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">
                          {formatDecimal(b.locked, 6)}
                        </td>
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

        {/* Real Portfolio Mix */}
        <div className="lg:col-span-4 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-sm font-semibold text-white mb-4">
              <span>{t('dashboard.portfolioMix')}</span>
              <PieChart className="w-4 h-4 text-[#f5b642]" />
            </div>

            {allocationItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#5e6673]">
                {t('dashboard.emptyAlloc')}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="w-full h-3 rounded-full bg-[#0e1116] overflow-hidden flex">
                  {allocationItems.map((item) => (
                    <div
                      key={item.asset}
                      style={{ width: `${Math.max(item.pct, 2)}%`, backgroundColor: item.color }}
                      title={`${item.asset}: ${item.pct.toFixed(1)}%`}
                    />
                  ))}
                </div>

                <div className="space-y-2.5 pt-2">
                  {allocationItems.map((item) => (
                    <div key={item.asset} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <CoinIcon symbol={item.asset} size="xs" />
                        <span className="text-[#eaecef] font-medium">{item.asset}</span>
                      </div>
                      <div className="text-right font-numeric">
                        <span className="font-semibold text-white">{item.pct.toFixed(1)}%</span>
                        <span className="text-[#848e9c] ml-1.5 text-[11px]">
                          ({formatDisplayCurrency(item.usdValue, baseCurrency)})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="text-[11px] text-[#5e6673] pt-3 border-t border-[#1c212a] mt-4">
            {t('dashboard.displayCurrency')} <span className="text-[#eaecef] font-semibold">{baseCurrency}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
