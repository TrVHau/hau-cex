import { useNavigate } from 'react-router-dom';
import { Filter, Star } from 'lucide-react';
import { Badge, Button, EmptyTableRow, LoadingState, PairIcon, PillTabs, SearchInput } from '../ui';
import { formatDecimal, formatPrice, toDecimalOrNull } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Market } from '../../types';

export type MarketsTabType = 'ALL' | 'USDT' | 'BTC' | 'FAVORITES';

interface MarketsTableProps {
  markets: Market[];
  isLoading: boolean;
  isError: boolean;
  activeTab: MarketsTabType;
  onlyReady: boolean;
  searchQuery: string;
  favorites: string[];
  onChangeTab: (tab: MarketsTabType) => void;
  onToggleOnlyReady: () => void;
  onChangeSearch: (q: string) => void;
  onToggleFavorite: (symbol: string) => void;
}

export function MarketsTable({
  markets,
  isLoading,
  isError,
  activeTab,
  onlyReady,
  searchQuery,
  favorites,
  onChangeTab,
  onToggleOnlyReady,
  onChangeSearch,
  onToggleFavorite,
}: MarketsTableProps) {
  const navigate = useNavigate();
  const { t } = useI18n();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
      <div className="p-4 border-b border-[#232933] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <PillTabs
          activeKey={activeTab}
          onChange={onChangeTab}
          tabs={[
            { key: 'ALL', label: t('markets.tabAll') },
            { key: 'USDT', label: 'USDT' },
            { key: 'BTC', label: 'BTC' },
            {
              key: 'FAVORITES',
              label: (
                <span className="inline-flex items-center gap-1">
                  <Star className="w-3.5 h-3.5 fill-current text-[#f5b642]" />
                  {t('markets.tabFavorites')}
                </span>
              ),
            },
          ]}
        />

        <div className="flex items-center gap-2">
          <SearchInput value={searchQuery} onChange={onChangeSearch} placeholder={t('markets.searchPlaceholder')} widthClass="w-60" />
          <button
            type="button"
            onClick={onToggleOnlyReady}
            title={t('markets.readyOnlyTitle')}
            className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer inline-flex items-center gap-1.5 ${
              onlyReady ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]' : 'bg-[#1b2028] border-[#282f3c] text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>{onlyReady ? t('markets.readyOnly') : t('markets.allStatus')}</span>
          </button>
        </div>
      </div>

      {isLoading ? (
        <LoadingState className="p-12" />
      ) : isError ? (
        <div className="p-8 text-center text-[#f6465d] text-xs">{t('markets.loadFailed')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                <th className="py-3 px-4 w-10"></th>
                <th className="py-3 px-4 font-medium uppercase">{t('markets.colPair')}</th>
                <th className="py-3 px-4 font-medium text-right uppercase">{t('markets.colLastPrice')}</th>
                <th className="py-3 px-4 font-medium text-right uppercase">{t('markets.colChange24h')}</th>
                <th className="py-3 px-4 font-medium text-right hidden sm:table-cell">{t('markets.colBestBid')}</th>
                <th className="py-3 px-4 font-medium text-right hidden sm:table-cell">{t('markets.colBestAsk')}</th>
                <th className="py-3 px-4 font-medium text-right hidden md:table-cell uppercase">{t('markets.colVol24h')}</th>
                <th className="py-3 px-4 font-medium text-right hidden lg:table-cell uppercase">{t('common.status')}</th>
                <th className="py-3 px-4 font-medium text-right uppercase">{t('markets.colTrade')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1c212a]">
              {markets.length === 0 ? (
                <EmptyTableRow colSpan={9} message={t('markets.empty')} className="py-12" />
              ) : (
                markets.map((m) => {
                  const ticker = m.ticker;
                  const lastPrice = m.lastPrice ?? ticker?.lastPrice;
                  const bestBid = m.bestBid ?? ticker?.bestBid;
                  const bestAsk = m.bestAsk ?? ticker?.bestAsk;
                  const changeDec = toDecimalOrNull(ticker?.priceChange24h);
                  const quoteVolumeDec = toDecimalOrNull(ticker?.quoteVolume24h);
                  const quoteVolPrecision = m.quoteAsset === 'USDT' || m.quoteAsset === 'USDC' ? 2 : m.quotePrecision;
                  const isFav = favorites.includes(m.symbol);

                  return (
                    <tr key={m.id} className="hover:bg-[#1a1e26] transition-colors">
                      <td className="py-3.5 px-4 text-center">
                        <button onClick={() => onToggleFavorite(m.symbol)} className="cursor-pointer text-[#5e6673] hover:text-[#f5b642]">
                          <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#f5b642] text-[#f5b642]' : ''}`} />
                        </button>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <PairIcon baseAsset={m.baseAsset} quoteAsset={m.quoteAsset} size="md" />
                          <div>
                            <div className="font-bold text-white text-xs">{m.baseAsset}/{m.quoteAsset}</div>
                            <div className="text-[10px] text-[#5e6673] uppercase">{m.baseAsset}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-numeric font-bold text-white text-sm">
                        {lastPrice ? formatPrice(lastPrice, m.tickSize) : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-numeric font-semibold">
                        {changeDec === null ? (
                          <span className="text-[#848e9c]">—</span>
                        ) : (
                          <span className={changeDec.gte(0) ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
                            {changeDec.gte(0) ? '+' : ''}{changeDec.toFixed(2)}%
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-numeric text-[#0ecb81] hidden sm:table-cell">
                        {bestBid ? formatPrice(bestBid, m.tickSize) : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-numeric text-[#f6465d] hidden sm:table-cell">
                        {bestAsk ? formatPrice(bestAsk, m.tickSize) : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-numeric text-[#848e9c] hidden md:table-cell">
                        {quoteVolumeDec ? `${formatDecimal(quoteVolumeDec.toFixed(), quoteVolPrecision)} ${m.quoteAsset}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right hidden lg:table-cell">
                        <Badge variant={m.status === 'READY' ? 'green' : m.status === 'RECOVERING' ? 'yellow' : 'red'} size="sm">
                          {m.status}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <Button variant="primary" size="xs" onClick={() => navigate(`/trade/${m.symbol}`)} className="font-bold tracking-wider px-3 uppercase">
                          {t('markets.tradeBtn')}
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
