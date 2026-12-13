import { PieChart } from 'lucide-react';
import { CoinIcon } from '../ui';
import { formatDisplayCurrency } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

interface AllocationItem {
  asset: string;
  pct: number;
  usdValue: string;
  color: string;
}

interface PortfolioMixCardProps {
  allocationItems: AllocationItem[];
  baseCurrency: 'USDT' | 'USD' | 'VND';
}

export function PortfolioMixCard({ allocationItems, baseCurrency }: PortfolioMixCardProps) {
  const { t } = useI18n();

  return (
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
        {t('dashboard.displayCurrency')}{' '}
        <span className="text-[#eaecef] font-semibold">{baseCurrency}</span>
      </div>
    </div>
  );
}
