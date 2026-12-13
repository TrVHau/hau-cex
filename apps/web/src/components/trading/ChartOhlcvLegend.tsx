import type { FormattedCandle, ChartTimeframe } from '../../lib/chartUtils';
import { formatPrice } from '../../lib/utils';

interface ChartOhlcvLegendProps {
  symbol: string;
  timeframe: ChartTimeframe;
  showMA: boolean;
  activeCandle: FormattedCandle | null;
  activeMa7: number | undefined;
  activeMa25: number | undefined;
  pricePrecision: number;
  tickSize: string;
}

export function ChartOhlcvLegend({
  symbol,
  timeframe,
  showMA,
  activeCandle,
  activeMa7,
  activeMa25,
  pricePrecision,
  tickSize,
}: ChartOhlcvLegendProps) {
  const activeChange = activeCandle
    ? ((activeCandle.close - activeCandle.open) / (activeCandle.open || 1)) * 100
    : 0;
  const activeIsGreen = activeCandle ? activeCandle.close >= activeCandle.open : true;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-[10px] text-[#848e9c] z-10 font-numeric mb-1.5 shrink-0">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-semibold text-[#eaecef]">
          {symbol.replace('_', '/')} • {timeframe} • TradingView Lightweight Charts
        </span>
        {showMA && activeMa7 !== undefined && (
          <span className="text-[#f5b642]">
            MA(7): {formatPrice(activeMa7.toFixed(pricePrecision), tickSize)}
          </span>
        )}
        {showMA && activeMa25 !== undefined && (
          <span className="text-[#a855f7]">
            MA(25): {formatPrice(activeMa25.toFixed(pricePrecision), tickSize)}
          </span>
        )}
      </div>
      {activeCandle && (
        <div className="flex flex-wrap items-center gap-2.5">
          <span>
            O:{' '}
            <strong className="text-white">
              {formatPrice(activeCandle.open.toFixed(pricePrecision), tickSize)}
            </strong>
          </span>
          <span>
            H:{' '}
            <strong className="text-white">
              {formatPrice(activeCandle.high.toFixed(pricePrecision), tickSize)}
            </strong>
          </span>
          <span>
            L:{' '}
            <strong className="text-white">
              {formatPrice(activeCandle.low.toFixed(pricePrecision), tickSize)}
            </strong>
          </span>
          <span>
            C:{' '}
            <strong className={activeIsGreen ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
              {formatPrice(activeCandle.close.toFixed(pricePrecision), tickSize)}
            </strong>
          </span>
          <span className={activeIsGreen ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
            ({activeIsGreen ? '+' : ''}
            {activeChange.toFixed(2)}%)
          </span>
          <span>
            Vol: <strong className="text-white">{activeCandle.volume.toFixed(4)}</strong>
          </span>
        </div>
      )}
    </div>
  );
}
