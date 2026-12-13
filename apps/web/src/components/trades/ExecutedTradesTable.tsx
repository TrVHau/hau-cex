import { Badge, CoinIcon, EmptyTableRow, LoadingState } from '../ui';
import { formatDateTime, formatDecimal, formatPrice, truncateMiddle } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { OrderTrade } from '../../types';

interface PairMeta {
  tickSize: string;
  basePrec: number;
  quotePrec: number;
  quoteAsset: string;
}

interface ExecutedTradesTableProps {
  trades: OrderTrade[];
  isLoading: boolean;
  emptyMessage: string;
  showOrderRef?: boolean;
  getPairMeta: (symbol?: string) => PairMeta;
}

export function ExecutedTradesTable({
  trades,
  isLoading,
  emptyMessage,
  showOrderRef = false,
  getPairMeta,
}: ExecutedTradesTableProps) {
  const { t } = useI18n();

  if (isLoading) return <LoadingState className={showOrderRef ? 'p-12' : 'p-8'} />;
  if (!showOrderRef && trades.length === 0) {
    return <div className="p-8 text-center text-[#5e6673] text-xs">{emptyMessage}</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs font-numeric">
        <thead>
          <tr className="text-[#848e9c] border-b border-[#1c212a] text-left font-sans">
            <th className="py-2.5 px-3 font-medium">{t('trades.colTime')}</th>
            <th className="py-2.5 px-3 font-medium">{t('trades.colPair')}</th>
            <th className="py-2.5 px-3 font-medium">{t('trades.colSide')}</th>
            <th className="py-2.5 px-3 font-medium">{t('trades.colRole')}</th>
            <th className="py-2.5 px-3 font-medium text-right">{t('trades.colPrice')}</th>
            <th className="py-2.5 px-3 font-medium text-right">{t('trades.colAmount')}</th>
            <th className="py-2.5 px-3 font-medium text-right">{t('trades.colFee')}</th>
            <th className="py-2.5 px-3 font-medium text-right">
              {showOrderRef ? t('trades.colTotalQuote') : t('trade.colTotal')}
            </th>
            {showOrderRef && (
              <th className="py-2.5 px-3 font-medium text-right font-sans">{t('trades.colOrderRef')}</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1c212a]">
          {trades.length === 0 ? (
            <EmptyTableRow colSpan={showOrderRef ? 9 : 8} message={emptyMessage} className="py-10" />
          ) : (
            trades.map((tr: OrderTrade) => {
              const side = tr.side ?? tr.takerSide;
              const symbol = tr.symbol ?? '—';
              const meta = getPairMeta(tr.symbol);
              return (
                <tr key={`${tr.id}-${tr.orderId ?? ''}`} className="hover:bg-[#1a1e26] transition-colors">
                  <td className="py-2.5 px-3 text-[#848e9c] whitespace-nowrap">{formatDateTime(tr.matchedAt)}</td>
                  <td className="py-2.5 px-3 font-bold text-white font-sans whitespace-nowrap">
                    {tr.symbol ? (
                      <div className="flex items-center gap-1.5">
                        <CoinIcon symbol={symbol.split('_')[0] ?? symbol} size="xs" />
                        <span>{symbol}</span>
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-sans">
                    <Badge variant={side === 'BUY' ? 'green' : 'red'} size="sm">{side}</Badge>
                  </td>
                  <td className="py-2.5 px-3 font-sans">
                    <Badge variant={tr.role === 'MAKER' ? 'blue' : 'yellow'} size="sm">{tr.role}</Badge>
                  </td>
                  <td className="py-2.5 px-3 text-right text-white">{formatPrice(tr.price, meta.tickSize)}</td>
                  <td className="py-2.5 px-3 text-right text-white">{formatDecimal(tr.quantity, meta.basePrec)}</td>
                  <td className="py-2.5 px-3 text-right text-[#848e9c]">{formatDecimal(tr.fee, 6)}</td>
                  <td className="py-2.5 px-3 text-right font-medium text-white">
                    {formatDecimal(tr.quoteAmount, meta.quotePrec)}
                    {showOrderRef ? ` ${meta.quoteAsset}` : ''}
                  </td>
                  {showOrderRef && (
                    <td className="py-2.5 px-3 text-right font-mono text-[#848e9c]">
                      {truncateMiddle(tr.orderId ?? tr.id, 8, 0).replace(/\.\.\.$/, '')}
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
