import { Star } from 'lucide-react';
import { PairIcon } from '../ui';
import { formatPrice, toDecimalOrNull } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Market, Ticker } from '../../types';

interface TradingHeaderBarProps {
  market: Market;
  ticker?: Ticker;
  lastPrice: string | null;
  isFavorite: boolean;
  onToggleFavorite: () => void;
}

export function TradingHeaderBar({
  market,
  ticker,
  lastPrice,
  isFavorite,
  onToggleFavorite,
}: TradingHeaderBarProps) {
  const { t } = useI18n();
  const rawChange24h = ticker?.priceChange24h ?? market.ticker?.priceChange24h ?? null;
  const change24hDec = toDecimalOrNull(rawChange24h);
  const change24h = change24hDec ? change24hDec.toNumber() : null;
  const isPositive = change24hDec !== null && change24hDec.gte(0);

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-4">
      {/* Left: Pair Info & Price */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleFavorite}
            className="text-[#5e6673] hover:text-[#f5b642] cursor-pointer"
            title={isFavorite ? t('trade.favRemove') : t('trade.favAdd')}
          >
            <Star className={`w-4 h-4 ${isFavorite ? 'fill-[#f5b642] text-[#f5b642]' : ''}`} />
          </button>
          <PairIcon baseAsset={market.baseAsset} quoteAsset={market.quoteAsset} size="lg" />
          <div>
            <div className="text-sm font-bold text-white flex items-center gap-1.5">
              {market.baseAsset}/{market.quoteAsset}
              <span className="text-[10px] text-[#5e6673]">SPOT</span>
            </div>
            <div className="text-[11px] text-[#848e9c]">{market.baseAsset}</div>
          </div>
        </div>

        <div className="h-7 w-[1px] bg-[#232933] hidden sm:block" />

        {/* Big Price */}
        <div>
          <div className="text-lg font-black font-numeric text-[#0ecb81] tracking-tight">
            {lastPrice ? formatPrice(lastPrice, market.tickSize) : '—'}
          </div>
          <div className="text-[10px] text-[#848e9c] font-numeric">
            {lastPrice ? `$${formatPrice(lastPrice, market.tickSize)}` : t('trade.noTradesYet')}
          </div>
        </div>
      </div>

      {/* Right: 24h Stats Row */}
      <div className="flex items-center gap-5 text-xs font-numeric overflow-x-auto py-1">
        <div>
          <div className="text-[10px] text-[#5e6673] font-sans">{t('trade.change24h')}</div>
          <div
            className={`font-semibold ${
              change24h === null || Number.isNaN(change24h)
                ? 'text-[#848e9c]'
                : isPositive
                  ? 'text-[#0ecb81]'
                  : 'text-[#f6465d]'
            }`}
          >
            {change24h === null || Number.isNaN(change24h)
              ? '—'
              : `${isPositive ? '+' : ''}${change24h.toFixed(2)}%`}
          </div>
        </div>

        <div>
          <div className="text-[10px] text-[#5e6673] font-sans">{t('trade.high24h')}</div>
          <div className="text-white font-medium">
            {ticker?.high24h
              ? formatPrice(ticker.high24h, market.tickSize)
              : lastPrice
                ? formatPrice(lastPrice, market.tickSize)
                : '—'}
          </div>
        </div>

        <div>
          <div className="text-[10px] text-[#5e6673] font-sans">{t('trade.low24h')}</div>
          <div className="text-white font-medium">
            {ticker?.low24h
              ? formatPrice(ticker.low24h, market.tickSize)
              : lastPrice
                ? formatPrice(lastPrice, market.tickSize)
                : '—'}
          </div>
        </div>

        <div className="hidden md:block">
          <div className="text-[10px] text-[#5e6673] font-sans">
            {t('trade.vol24hAsset', { asset: market.baseAsset })}
          </div>
          <div className="text-white font-medium">
            {Number(ticker?.volume24h ?? ticker?.baseVolume24h ?? 0).toFixed(4)}
          </div>
        </div>

        <div className="hidden lg:block">
          <div className="text-[10px] text-[#5e6673] font-sans">
            {t('trade.vol24hAsset', { asset: market.quoteAsset })}
          </div>
          <div className="text-white font-medium">
            $
            {ticker?.quoteVolume24h
              ? Number(ticker.quoteVolume24h).toLocaleString('en-US', { maximumFractionDigits: 0 })
              : (Number(ticker?.baseVolume24h ?? 0) * Number(lastPrice ?? 0)).toLocaleString(
                  'en-US',
                  { maximumFractionDigits: 0 },
                )}
          </div>
        </div>
      </div>
    </div>
  );
}
