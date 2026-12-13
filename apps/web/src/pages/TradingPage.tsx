import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMarket, useMarkets, useWallets, useTicker, useFavoriteMarkets } from '../hooks/useApi';
import { useMarketSocket } from '../hooks/useWebSocket';
import { OrderBookPanel } from '../components/trading/OrderBookPanel';
import { RecentTradesPanel } from '../components/trading/RecentTradesPanel';
import { OrderFormPanel } from '../components/trading/OrderFormPanel';
import { ActiveOrdersPanel } from '../components/trading/ActiveOrdersPanel';
import { TradingHeaderBar } from '../components/trading/TradingHeaderBar';
import { MiniMarketsList } from '../components/trading/MiniMarketsList';
import { TradingChartCard } from '../components/trading/TradingChartCard';
import { LoadingPage } from '../components/ui';
import { useI18n } from '../lib/i18nContext';
import type { ChartTimeframe } from '../lib/chartUtils';

export function TradingPage() {
  const { symbol: rawSymbol = 'BTC_USDT' } = useParams<{ symbol: string }>();
  const symbol = rawSymbol.toUpperCase();
  const navigate = useNavigate();
  const { t } = useI18n();

  const { data: market, isLoading: loadingMarket } = useMarket(symbol);
  const { data: allMarkets = [] } = useMarkets();
  const { data: balances = [] } = useWallets();
  const { data: ticker } = useTicker(symbol);

  const [timeframe, setTimeframe] = useState<ChartTimeframe>('15M');
  const [selectedPrice, setSelectedPrice] = useState<{ price: string; seq: number } | null>(null);
  const [isChartFullscreen, setIsChartFullscreen] = useState(false);
  const [showMA, setShowMA] = useState(true);

  const { favorites, toggleFavorite } = useFavoriteMarkets();

  useMarketSocket(symbol);

  useEffect(() => {
    if (!isChartFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsChartFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isChartFullscreen]);

  if (loadingMarket) return <LoadingPage />;

  if (!market) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="text-[#f6465d] text-base font-semibold">{t('trade.notFound', { symbol })}</div>
        <button
          onClick={() => navigate('/markets')}
          className="text-xs text-[#f5b642] hover:underline cursor-pointer"
        >
          ← {t('trade.backToMarkets')}
        </button>
      </div>
    );
  }

  const lastPrice = ticker?.lastPrice ?? market.lastPrice ?? market.ticker?.lastPrice ?? null;
  const isCurrentFav = favorites.includes(market.symbol);

  return (
    <div className="p-3 sm:p-4 space-y-3 bg-[#0b0e11] min-h-screen text-[#eaecef]">
      <TradingHeaderBar
        market={market}
        ticker={ticker}
        lastPrice={lastPrice}
        isFavorite={isCurrentFav}
        onToggleFavorite={() => toggleFavorite(market.symbol)}
      />

      {/* ─── Main 3-Column Layout ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <MiniMarketsList
          markets={allMarkets}
          currentSymbol={market.symbol}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
        />

        {/* Center Column: Chart + Order Form + Active Orders */}
        <div className="col-span-12 lg:col-span-8 xl:col-span-7 space-y-3">
          {isChartFullscreen && (
            <div
              className="fixed inset-0 bg-black/75 z-40"
              onClick={() => setIsChartFullscreen(false)}
            />
          )}

          <TradingChartCard
            symbol={symbol}
            timeframe={timeframe}
            onChangeTimeframe={setTimeframe}
            showMA={showMA}
            onToggleMA={() => setShowMA((prev) => !prev)}
            isFullscreen={isChartFullscreen}
            onToggleFullscreen={() => setIsChartFullscreen((prev) => !prev)}
            currentPrice={lastPrice ?? ''}
            tickSize={market.tickSize}
          />

          <OrderFormPanel market={market} balances={balances} selectedPrice={selectedPrice} />

          <ActiveOrdersPanel
            currentSymbol={market.symbol}
            tickSize={market.tickSize}
            basePrecision={market.basePrecision}
          />
        </div>

        {/* Right Column: Order Book & Market Trades */}
        <div className="col-span-12 lg:col-span-4 xl:col-span-3 space-y-3">
          <OrderBookPanel
            symbol={market.symbol}
            tickSize={market.tickSize}
            basePrecision={market.basePrecision}
            onSelectPrice={(price) =>
              setSelectedPrice((prev) => ({ price, seq: (prev?.seq ?? 0) + 1 }))
            }
          />
          <RecentTradesPanel
            symbol={market.symbol}
            tickSize={market.tickSize}
            basePrecision={market.basePrecision}
          />
        </div>
      </div>
    </div>
  );
}
