import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useMarkets, useOrders, useWallets } from '../../hooks/useApi';
import { useDismissOnOutsideAndEscape } from '../../hooks/useUiHelpers';
import { useI18n } from '../../lib/i18nContext';
import { formatDecimal, formatPrice } from '../../lib/utils';

export function TopBarSearch() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  const dismiss = useCallback(() => setSearchFocused(false), []);
  useDismissOnOutsideAndEscape(searchRef, searchFocused, dismiss);

  const { data: markets = [] } = useMarkets();
  const { data: balances = [] } = useWallets();
  const { data: orders = [] } = useOrders();

  const q = searchQuery.trim().toLowerCase();
  const matchingMarkets = q
    ? markets
        .filter(
          (m) =>
            m.symbol.toLowerCase().includes(q) ||
            m.baseAsset.toLowerCase().includes(q) ||
            m.quoteAsset.toLowerCase().includes(q),
        )
        .slice(0, 4)
    : [];
  const matchingAssets = q
    ? balances.filter((b) => b.asset.toLowerCase().includes(q)).slice(0, 3)
    : [];
  const matchingOrders = q
    ? orders
        .filter((o) => o.symbol.toLowerCase().includes(q) || o.id.toLowerCase().includes(q))
        .slice(0, 3)
    : [];
  const hasSearchResults =
    matchingMarkets.length > 0 || matchingAssets.length > 0 || matchingOrders.length > 0;

  const navigateAndReset = (path: string) => {
    setSearchFocused(false);
    setSearchQuery('');
    navigate(path);
  };

  return (
    <div className="flex-1 max-w-md relative" ref={searchRef}>
      <Search className="w-4 h-4 text-[#5e6673] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={searchQuery}
        onFocus={() => setSearchFocused(true)}
        onChange={(e) => {
          setSearchQuery(e.target.value);
          setSearchFocused(true);
        }}
        placeholder={t('topbar.searchPlaceholder')}
        className="w-full bg-[#14171d] border border-[#232933] focus:border-[#f5b642] rounded-lg py-2 pl-10 pr-4 text-xs text-[#eaecef] placeholder-[#5e6673] outline-none transition-colors"
      />

      {searchFocused && q.length > 0 && (
        <div className="absolute left-0 right-0 mt-2 bg-[#14171d] border border-[#232933] rounded-xl shadow-2xl py-2 text-xs z-50 max-h-80 overflow-y-auto">
          {!hasSearchResults ? (
            <div className="px-4 py-3 text-[#5e6673]">
              {t('topbar.noSearchResults', { query: searchQuery })}
            </div>
          ) : (
            <>
              {matchingMarkets.length > 0 && (
                <div className="px-2 pb-1">
                  <div className="px-2 py-1 text-[10px] font-semibold text-[#5e6673] uppercase">
                    {t('topbar.searchMarkets')}
                  </div>
                  {matchingMarkets.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => navigateAndReset(`/trade/${m.symbol}`)}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[#1e232d] cursor-pointer text-left"
                    >
                      <span className="font-semibold text-white">
                        {m.baseAsset}/{m.quoteAsset}
                      </span>
                      <span className="font-mono text-[#0ecb81]">
                        {m.lastPrice ? formatPrice(m.lastPrice, m.tickSize) : m.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {matchingAssets.length > 0 && (
                <div className="px-2 pb-1 border-t border-[#1c212a] pt-1">
                  <div className="px-2 py-1 text-[10px] font-semibold text-[#5e6673] uppercase">
                    {t('topbar.searchWallets')}
                  </div>
                  {matchingAssets.map((b) => (
                    <button
                      key={b.asset}
                      type="button"
                      onClick={() => navigateAndReset('/wallet')}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[#1e232d] cursor-pointer text-left"
                    >
                      <span className="font-semibold text-white">{b.asset}</span>
                      <span className="font-mono text-[#848e9c]">
                        {t('topbar.avail')}: {formatDecimal(b.available, 6)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {matchingOrders.length > 0 && (
                <div className="px-2 border-t border-[#1c212a] pt-1">
                  <div className="px-2 py-1 text-[10px] font-semibold text-[#5e6673] uppercase">
                    {t('topbar.searchOrders')}
                  </div>
                  {matchingOrders.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => navigateAndReset('/orders')}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[#1e232d] cursor-pointer text-left"
                    >
                      <span className="text-white">
                        <span className={o.side === 'BUY' ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
                          {o.side}
                        </span>{' '}
                        {o.symbol}
                      </span>
                      <span className="text-[#848e9c] font-mono">{o.status}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
