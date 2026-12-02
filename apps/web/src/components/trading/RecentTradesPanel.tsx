import { useRecentTrades } from '../../hooks/useApi';
import { Spinner } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { formatDecimal, formatPrice, formatTime } from '../../lib/utils';
import type { Trade } from '../../types';

interface Props {
  symbol: string;
  tickSize: string;
  basePrecision: number;
}

export function RecentTradesPanel({ symbol, tickSize, basePrecision }: Props) {
  const { data: trades = [], isLoading } = useRecentTrades(symbol);
  const { t } = useI18n();

  if (isLoading) {
    return (
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-center items-center min-h-[220px]">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-3 flex flex-col text-xs font-numeric select-none">
      <div className="flex items-center justify-between font-sans text-xs font-bold text-white mb-2 px-1">
        <span>{t('trade.recentTradesTitle').toUpperCase()}</span>
        <span className="text-[10px] text-[#5e6673]">{t('trade.recentSub')}</span>
      </div>

      {/* Header */}
      <div className="grid grid-cols-3 text-[10px] text-[#5e6673] px-1 py-1 border-b border-[#1c212a] uppercase font-sans">
        <span>{t('trade.colPrice')}</span>
        <span className="text-right">{t('trade.colAmount')}</span>
        <span className="text-right">{t('trade.colTime')}</span>
      </div>

      {/* Trade Rows */}
      <div className="space-y-0.5 py-1 overflow-y-auto max-h-[240px]">
        {trades.length === 0 ? (
          <div className="py-8 text-center text-[#5e6673] text-[11px] font-sans">
            {t('trade.recentEmpty')}
          </div>
        ) : (
          trades.slice(0, 25).map((t: Trade, idx: number) => {
            const isBuy = (t.takerSide ?? t.side) === 'BUY';
            const rawTime = t.matchedAt ?? t.createdAt ?? t.time;
            const tradeId = t.tradeId ?? t.id ?? `trade-${idx}-${t.price}`;
            return (
              <div
                key={tradeId}
                className="grid grid-cols-3 px-1 py-0.5 hover:bg-[#1e232d] transition-colors rounded-sm cursor-pointer"
              >
                <span className={`font-semibold ${isBuy ? 'text-[#0ecb81]' : 'text-[#f6465d]'}`}>
                  {formatPrice(t.price, tickSize)}
                </span>
                <span className="text-right text-[#eaecef]">
                  {formatDecimal(t.quantity, basePrecision)}
                </span>
                <span className="text-right text-[#848e9c] text-[11px]">
                  {rawTime ? formatTime(rawTime) : '—'}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
