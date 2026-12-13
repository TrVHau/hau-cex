import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Star } from 'lucide-react';
import { CoinIcon, SearchInput } from '../ui';
import { formatPrice, toDecimalOrNull } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Market } from '../../types';

interface MiniMarketsListProps {
  markets: Market[];
  currentSymbol: string;
  favorites: string[];
  onToggleFavorite: (symbol: string) => void;
}

export function MiniMarketsList({
  markets,
  currentSymbol,
  favorites,
  onToggleFavorite,
}: MiniMarketsListProps) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [marketTab, setMarketTab] = useState<'SPOT' | 'FAVORITES'>('SPOT');
  const [marketSearch, setMarketSearch] = useState('');

  const filteredMiniMarkets = markets.filter((m) => {
    if (marketTab === 'FAVORITES' && !favorites.includes(m.symbol)) {
      return false;
    }
    return (
      m.symbol.toLowerCase().includes(marketSearch.toLowerCase()) ||
      m.baseAsset.toLowerCase().includes(marketSearch.toLowerCase())
    );
  });

  return (
    <div className="hidden xl:flex xl:col-span-2 bg-[#14171d] border border-[#232933] rounded-xl p-3 flex-col justify-between">
      <div>
        <div className="mb-2.5">
          <SearchInput
            value={marketSearch}
            onChange={setMarketSearch}
            placeholder={t('trade.searchMarkets')}
            widthClass="w-full"
          />
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 text-xs font-semibold border-b border-[#1c212a] pb-2 mb-2">
          <button
            onClick={() => setMarketTab('SPOT')}
            className={`cursor-pointer ${
              marketTab === 'SPOT' ? 'text-[#f5b642]' : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            {t('trade.tabSpot')}
          </button>
          <button
            onClick={() => setMarketTab('FAVORITES')}
            className={`cursor-pointer ${
              marketTab === 'FAVORITES' ? 'text-[#f5b642]' : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            {t('trade.tabFavorites')}
          </button>
        </div>

        {/* Markets Table */}
        <div className="space-y-1 overflow-y-auto max-h-[380px] lg:max-h-[560px]">
          {filteredMiniMarkets.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#5e6673]">
              {marketTab === 'FAVORITES' ? t('trade.noFavorites') : t('trade.noMatchingPairs')}
            </div>
          ) : (
            filteredMiniMarkets.map((m) => {
              const isSelected = m.symbol === currentSymbol;
              const mLastPrice = m.lastPrice ?? m.ticker?.lastPrice;
              const mPrice = mLastPrice ? formatPrice(mLastPrice, m.tickSize) : '—';
              const mChangeDec = toDecimalOrNull(m.ticker?.priceChange24h);
              const mChange = mChangeDec ? mChangeDec.toNumber() : null;
              const mPos = mChangeDec !== null && mChangeDec.gte(0);
              const isFav = favorites.includes(m.symbol);

              return (
                <div
                  key={m.id}
                  onClick={() => navigate(`/trade/${m.symbol}`)}
                  className={`flex items-center justify-between p-2 rounded-lg text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#1e232d] border border-[#2b3240] text-[#f5b642]'
                      : 'hover:bg-[#1a1e26] text-[#eaecef]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(m.symbol);
                      }}
                      className="text-[#5e6673] hover:text-[#f5b642] cursor-pointer shrink-0"
                    >
                      <Star className={`w-3 h-3 ${isFav ? 'fill-[#f5b642] text-[#f5b642]' : ''}`} />
                    </button>
                    <CoinIcon symbol={m.baseAsset} size="xs" />
                    <div className="leading-tight min-w-0">
                      <div className="font-bold text-[11px]">{m.baseAsset}</div>
                      <div className="text-[9px] text-[#5e6673]">/{m.quoteAsset}</div>
                    </div>
                  </div>
                  <div className="text-right font-numeric shrink-0 ml-1 text-[11px]">
                    <div className="font-semibold">{mPrice}</div>
                    <div
                      className={`text-[10px] ${
                        mChange === null || Number.isNaN(mChange)
                          ? 'text-[#848e9c]'
                          : mPos
                            ? 'text-[#0ecb81]'
                            : 'text-[#f6465d]'
                      }`}
                    >
                      {mChange === null || Number.isNaN(mChange)
                        ? '—'
                        : `${mPos ? '+' : ''}${mChange.toFixed(2)}%`}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
