import { Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react';
import { CandlestickChart } from './CandlestickChart';
import { useI18n } from '../../lib/i18nContext';
import type { ChartTimeframe } from '../../lib/chartUtils';

const TIMEFRAMES: ChartTimeframe[] = ['1M', '5M', '15M', '1H', '4H', '1D', '1W'];

interface TradingChartCardProps {
  symbol: string;
  timeframe: ChartTimeframe;
  onChangeTimeframe: (tf: ChartTimeframe) => void;
  showMA: boolean;
  onToggleMA: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  currentPrice: string;
  tickSize: string;
}

export function TradingChartCard({
  symbol,
  timeframe,
  onChangeTimeframe,
  showMA,
  onToggleMA,
  isFullscreen,
  onToggleFullscreen,
  currentPrice,
  tickSize,
}: TradingChartCardProps) {
  const { t } = useI18n();

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-4 z-50 bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col shadow-2xl overflow-hidden'
          : 'bg-[#14171d] border border-[#232933] rounded-xl p-3.5 flex flex-col overflow-hidden'
      }
    >
      {/* Chart Toolbar */}
      <div className="flex items-center justify-between border-b border-[#232933] pb-2.5 mb-2">
        <div className="flex items-center gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => onChangeTimeframe(tf)}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                timeframe === tf
                  ? 'bg-[#1e232d] text-[#f5b642] shadow-sm'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[#848e9c]">
          <button
            type="button"
            onClick={onToggleMA}
            className={`p-1 rounded inline-flex items-center gap-1 text-[10px] transition-colors cursor-pointer ${
              showMA ? 'text-[#f5b642] bg-[#1e232d]' : 'text-[#5e6673] hover:text-[#eaecef]'
            }`}
            title="MA(7) & MA(25)"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>MA 7/25</span>
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="p-1 hover:text-white cursor-pointer"
            title={isFullscreen ? t('trade.chartFullscreenExit') : t('trade.chartFullscreenEnter')}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5 text-[#f5b642]" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      <CandlestickChart
        symbol={symbol}
        timeframe={timeframe}
        currentPrice={currentPrice}
        tickSize={tickSize}
        isFullscreen={isFullscreen}
        showMA={showMA}
      />
    </div>
  );
}
