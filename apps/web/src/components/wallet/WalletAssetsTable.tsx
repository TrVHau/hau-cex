import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Decimal from 'decimal.js';
import { Filter } from 'lucide-react';
import { CoinIcon, EmptyTableRow, LoadingState, SearchInput, UnderlineTabs } from '../ui';
import { formatDecimal, toDecimalOrNull } from '../../lib/utils';
import { getAssetUsdtPrice, getUsdtPriceMap } from '../../lib/portfolio';
import { useI18n } from '../../lib/i18nContext';
import type { Market, WalletBalance } from '../../types';

interface WalletAssetsTableProps {
  balances: WalletBalance[];
  markets: Market[];
  isLoading: boolean;
  onDeposit: (asset: string) => void;
}

const SMALL_BALANCE_THRESHOLD = new Decimal('0.001');

export function WalletAssetsTable({ balances, markets, isLoading, onDeposit }: WalletAssetsTableProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'ALL' | 'AVAILABLE' | 'LOCKED'>('ALL');
  const [sortBy, setSortBy] = useState<'ASSET' | 'TOTAL'>('ASSET');
  const [search, setSearch] = useState('');
  const [hideSmall, setHideSmall] = useState(false);

  const usdtPriceMap = getUsdtPriceMap(markets);

  const filteredBalances = balances
    .filter((b) => {
      if (!(b.asset || '').toLowerCase().includes(search.toLowerCase())) return false;
      const avail = toDecimalOrNull(b.available) ?? new Decimal(0);
      const locked = toDecimalOrNull(b.locked) ?? new Decimal(0);
      const total = toDecimalOrNull(b.total) ?? new Decimal(0);
      if (activeTab === 'AVAILABLE' && avail.lte(0)) return false;
      if (activeTab === 'LOCKED' && locked.lte(0)) return false;
      if (hideSmall && total.lte(SMALL_BALANCE_THRESHOLD)) return false;
      return true;
    })
    .sort((a, b) =>
      sortBy === 'TOTAL'
        ? (toDecimalOrNull(b.total) ?? new Decimal(0)).comparedTo(toDecimalOrNull(a.total) ?? new Decimal(0))
        : a.asset.localeCompare(b.asset),
    );

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
      <div className="p-4 border-b border-[#232933] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-white">{t('wallet.assetsTitle')}</div>
            <div className="text-[11px] text-[#848e9c]">{t('wallet.assetsSubtitle')}</div>
          </div>

          <div className="flex items-center gap-3">
            <SearchInput value={search} onChange={setSearch} placeholder={t('wallet.searchAssets')} widthClass="w-44" />
            <label className="flex items-center gap-1.5 text-xs text-[#848e9c] cursor-pointer select-none">
              <input type="checkbox" checked={hideSmall} onChange={(e) => setHideSmall(e.target.checked)} className="accent-[#f5b642] rounded" />
              <span>{t('wallet.hideSmall')}</span>
            </label>
            <button
              type="button"
              onClick={() => setSortBy((prev) => (prev === 'ASSET' ? 'TOTAL' : 'ASSET'))}
              title={t('wallet.sortByTitle', { mode: sortBy === 'ASSET' ? t('wallet.sortModeName') : t('wallet.sortModeBal') })}
              className="px-2.5 py-1.5 rounded-lg bg-[#1b2028] border border-[#282f3c] text-xs text-[#848e9c] hover:text-[#eaecef] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{sortBy === 'ASSET' ? 'A-Z' : t('wallet.sortLabelBal')}</span>
            </button>
          </div>
        </div>

        <UnderlineTabs
          activeKey={activeTab}
          onChange={setActiveTab}
          tabs={[
            { key: 'ALL', label: t('wallet.tabAllAssets') },
            { key: 'AVAILABLE', label: t('wallet.tabAvailPos') },
            { key: 'LOCKED', label: t('wallet.tabLocked') },
          ]}
        />
      </div>

      {isLoading ? (
        <LoadingState className="p-12" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                <th className="py-3 px-2 font-medium">{t('wallet.colAsset')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colTotalBal')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colAvail')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colLocked')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colValueUsd')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colChange24h')}</th>
                <th className="py-3 px-2 font-medium text-right">{t('wallet.colAction')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1c212a] font-numeric">
              {filteredBalances.length === 0 ? (
                <EmptyTableRow colSpan={7} message={t('wallet.noAssetsFound')} />
              ) : (
                filteredBalances.map((b) => {
                  const pairMarket = markets.find((m) => m.baseAsset === b.asset && m.quoteAsset === 'USDT');
                  const isUsdStable = b.asset === 'USDT' || b.asset === 'USDC';
                  const unitPrice = getAssetUsdtPrice(b.asset, usdtPriceMap);
                  const totalDec = toDecimalOrNull(b.total);
                  const valUsd = unitPrice && totalDec ? `$${totalDec.mul(unitPrice).toFixed(2)}` : '—';
                  const changeDec = toDecimalOrNull(pairMarket?.ticker?.priceChange24h);

                  return (
                    <tr key={b.asset} className="hover:bg-[#1a1e26] transition-colors">
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2">
                          <CoinIcon symbol={b.asset} size="sm" />
                          <div>
                            <div className="font-bold text-white font-sans">{b.asset}</div>
                            <div className="text-[10px] text-[#5e6673] font-sans uppercase">
                              {b.asset === 'BTC' ? 'BITCOIN' : b.asset === 'USDT' ? 'TETHER' : b.asset}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium text-white whitespace-nowrap" title={formatDecimal(b.total, 8)}>
                        {formatDecimal(b.total, 4)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#eaecef] whitespace-nowrap" title={formatDecimal(b.available, 8)}>
                        {formatDecimal(b.available, 4)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#848e9c] whitespace-nowrap" title={formatDecimal(b.locked, 8)}>
                        {formatDecimal(b.locked, 4)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-white whitespace-nowrap">{valUsd}</td>
                      <td className={`py-2.5 px-2 text-right font-semibold whitespace-nowrap ${changeDec === null ? 'text-[#848e9c]' : changeDec.gte(0) ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>
                        {isUsdStable ? '0.00%' : changeDec === null ? '—' : `${changeDec.gte(0) ? '+' : ''}${changeDec.toFixed(2)}%`}
                      </td>
                      <td className="py-2.5 px-2 text-right font-sans whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => onDeposit(b.asset)} className="text-xs font-semibold text-[#0ecb81] hover:underline cursor-pointer">{t('wallet.actionDeposit')}</button>
                          <span className="text-[#2b3240]">|</span>
                          <button onClick={() => navigate(`/trade/${b.asset === 'USDT' ? 'BTC_USDT' : `${b.asset}_USDT`}`)} className="text-xs font-semibold text-[#f5b642] hover:underline cursor-pointer">{t('wallet.actionTrade')}</button>
                          <span className="text-[#2b3240]">|</span>
                          <button onClick={() => navigate('/ledger')} className="text-xs text-[#848e9c] hover:text-[#eaecef] cursor-pointer">{t('wallet.actionLedger')}</button>
                        </div>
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
