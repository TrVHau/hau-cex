import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart2, Globe, TrendingUp, Zap } from 'lucide-react';
import { useFavoriteMarkets, useMarkets } from '../hooks/useApi';
import { Button, PageHeader, StatCard } from '../components/ui';
import { MarketsTable, type MarketsTabType } from '../components/markets/MarketsTable';
import { MarketsBottomPanels } from '../components/markets/MarketsBottomPanels';
import { computeMarkets24hVolumeUsd } from '../lib/portfolio';
import { useI18n } from '../lib/i18nContext';

export function MarketListPage() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { data: markets = [], isLoading, isError } = useMarkets();
  const [activeTab, setActiveTab] = useState<MarketsTabType>('ALL');
  const [onlyReady, setOnlyReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showGlobalModal, setShowGlobalModal] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const { favorites, toggleFavorite } = useFavoriteMarkets();

  const readyMarketsCount = markets.filter((m) => m.status === 'READY').length;
  const quotedMarketsCount = markets.filter((m) => Boolean(m.lastPrice ?? m.ticker?.lastPrice)).length;
  const pausedMarketsCount = markets.length - readyMarketsCount;
  const total24hVolUsdt = computeMarkets24hVolumeUsd(markets);

  const filteredMarkets = markets.filter((m) => {
    if (onlyReady && m.status !== 'READY') return false;
    const matchesSearch =
      m.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.baseAsset.toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;
    if (activeTab === 'USDT') return m.quoteAsset === 'USDT';
    if (activeTab === 'BTC') return m.quoteAsset === 'BTC';
    if (activeTab === 'FAVORITES') return favorites.includes(m.symbol);
    return true;
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        icon={<BarChart2 className="w-6 h-6 text-[#f5b642]" />}
        title={t('markets.title')}
        subtitle={t('markets.subtitleDesc')}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowGlobalModal(true)} className="text-xs">
              <Globe className="w-3.5 h-3.5 text-[#848e9c]" />
              {t('markets.globalData')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/trade/BTC_USDT')} className="text-xs">
              <Zap className="w-3.5 h-3.5" />
              {t('markets.quickTrade')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard title={t('markets.vol24hUsdt')} icon={<TrendingUp className="w-3.5 h-3.5 text-[#5e6673]" />} value={`$${total24hVolUsdt.toFixed(2)}`} />
        <StatCard title={t('markets.quotedPairs')} icon={<Globe className="w-3.5 h-3.5 text-[#5e6673]" />} value={`${quotedMarketsCount} / ${markets.length}`} />
        <StatCard title={t('markets.pausedRecovering')} icon={<Zap className="w-3.5 h-3.5 text-[#5e6673]" />} value={pausedMarketsCount} />
        <StatCard
          title={t('markets.activePairs')}
          icon={<Zap className="w-3.5 h-3.5 text-[#5e6673]" />}
          badge={<span className="text-[11px] text-[#0ecb81] font-semibold">{t('markets.readyCount', { count: readyMarketsCount })}</span>}
          value={markets.length}
        />
      </div>

      <MarketsTable
        markets={filteredMarkets}
        isLoading={isLoading}
        isError={isError}
        activeTab={activeTab}
        onlyReady={onlyReady}
        searchQuery={searchQuery}
        favorites={favorites}
        onChangeTab={setActiveTab}
        onToggleOnlyReady={() => setOnlyReady((v) => !v)}
        onChangeSearch={setSearchQuery}
        onToggleFavorite={toggleFavorite}
      />

      <MarketsBottomPanels
        markets={markets}
        readyMarketsCount={readyMarketsCount}
        pausedMarketsCount={pausedMarketsCount}
        total24hVolUsdt={total24hVolUsdt}
        showGlobalModal={showGlobalModal}
        showPolicyModal={showPolicyModal}
        onCloseGlobalModal={() => setShowGlobalModal(false)}
        onOpenPolicyModal={() => setShowPolicyModal(true)}
        onClosePolicyModal={() => setShowPolicyModal(false)}
      />
    </div>
  );
}
