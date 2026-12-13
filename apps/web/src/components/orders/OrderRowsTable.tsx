import { Pencil } from 'lucide-react';
import { Badge, Button, CoinIcon, EmptyTableRow, LoadingState } from '../ui';
import { computeOrderMetrics } from '../../lib/portfolio';
import { formatDecimal, formatPrice, formatTime, getOrderStatusVariant } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Order } from '../../types';

interface PairMeta {
  tickSize: string;
  basePrec: number;
  quotePrec: number;
  quoteAsset: string;
}

interface OrderRowsTableProps {
  orders: Order[];
  isLoading: boolean;
  showStatus?: boolean;
  showDate?: boolean;
  showTotalQuote?: boolean;
  emptyMessage: string;
  getPairMeta: (symbol: string) => PairMeta;
  cancellingOrderId?: string;
  isCancelling: boolean;
  onCancel: (orderId: string) => void;
  onOpenAmend?: (order: Order) => void;
}

export function OrderRowsTable({
  orders,
  isLoading,
  showStatus = false,
  showDate = false,
  showTotalQuote = false,
  emptyMessage,
  getPairMeta,
  cancellingOrderId,
  isCancelling,
  onCancel,
  onOpenAmend,
}: OrderRowsTableProps) {
  const { t } = useI18n();
  const colSpan = showStatus && !showDate ? 9 : showDate ? 10 : 9;

  if (isLoading) return <LoadingState className={showDate ? 'p-12' : 'p-8'} />;
  if (!showDate && orders.length === 0) {
    return <div className="p-8 text-center text-[#5e6673] text-xs">{emptyMessage}</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] font-numeric">
        <thead>
          <tr className="text-[#848e9c] border-b border-[#1c212a] text-left font-sans">
            <th className="py-2 px-1.5 pl-3 font-medium">
              {showDate ? t('orders.colDateTime') : t('trade.colTime')}
            </th>
            <th className="py-2 px-1.5 font-medium">{t('orders.colPair')}</th>
            <th className="py-2 px-1.5 font-medium">{t('orders.colType')}</th>
            <th className="py-2 px-1.5 font-medium">{t('orders.colSide')}</th>
            <th className="py-2 px-1.5 font-medium text-right">{t('orders.colPrice')}</th>
            <th className="py-2 px-1.5 font-medium text-right">{t('orders.colAmount')}</th>
            <th className="py-2 px-1.5 font-medium text-right">{t('orders.colFilled')}</th>
            <th className="py-2 px-1.5 font-medium text-right">
              {showTotalQuote ? t('orders.colTotalUsdt') : t('trade.colTotal')}
            </th>
            {(showStatus || showDate) && (
              <th className="py-2 px-1.5 pr-3 font-medium text-right font-sans">{t('orders.colStatus')}</th>
            )}
            {(!showStatus || showDate) && (
              <th className="py-2 px-1.5 pr-3 font-medium text-right font-sans">{t('orders.colAction')}</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1c212a]">
          {orders.length === 0 ? (
            <EmptyTableRow colSpan={colSpan} message={emptyMessage} className="py-10" />
          ) : (
            orders.map((o: Order, idx: number) => {
              const orderKey = o.id || (o as unknown as { orderId?: string }).orderId || `order-${idx}`;
              const meta = getPairMeta(o.symbol);
              const { canCancel, canAmend, total, filledPct } = computeOrderMetrics(o, meta.quotePrec);

              return (
                <tr key={orderKey} className="hover:bg-[#1a1e26] transition-colors">
                  <td className="py-2 px-1.5 pl-3 text-[#848e9c] whitespace-nowrap leading-tight">
                    <div>{formatTime(o.createdAt)}</div>
                    {showDate && (
                      <div className="text-[10px] text-[#5e6673]">
                        {new Date(o.createdAt).toLocaleDateString('vi-VN')}
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-1.5 font-bold text-white font-sans whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <CoinIcon symbol={o.symbol.split('_')[0] ?? o.symbol} size="xs" />
                      <span>{o.symbol}</span>
                    </div>
                  </td>
                  <td className="py-2 px-1.5 text-[#eaecef] font-sans whitespace-nowrap">
                    <span>{o.type}</span>
                    {o.ocoGroupId && (
                      <span className="ml-1 px-1 py-0.5 text-[10px] rounded bg-purple-500/20 text-purple-300">OCO</span>
                    )}
                    {o.type === 'TRAILING_STOP' && o.callbackRate && (
                      <span className="ml-1 px-1 py-0.5 text-[10px] rounded bg-[#f5b642]/15 text-[#f5b642]">
                        {o.callbackRate}%
                      </span>
                    )}
                    {o.type !== 'MARKET' && o.timeInForce && (
                      <span className="ml-1 px-1 py-0.5 text-[10px] rounded bg-[#2b3139] text-[#b7bdc6]">
                        {o.timeInForce}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-1.5 font-bold font-sans whitespace-nowrap">
                    <span className={o.side === 'BUY' ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>{o.side}</span>
                  </td>
                  <td className="py-2 px-1.5 text-right text-white font-medium whitespace-nowrap">
                    <div>{o.price ? formatPrice(o.price, meta.tickSize) : <span className="text-[#848e9c]">MARKET</span>}</div>
                    {o.stopPrice && (
                      <div className="text-[10px] text-[#f5b642]">Stop {formatPrice(o.stopPrice, meta.tickSize)}</div>
                    )}
                  </td>
                  <td className="py-2 px-1.5 text-right text-white whitespace-nowrap">
                    {formatDecimal(o.quantity, meta.basePrec)}
                  </td>
                  <td className="py-2 px-1.5 text-right text-[#848e9c] whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      <div className="hidden 2xl:block w-8 h-1.5 rounded-full bg-[#1e232d] overflow-hidden">
                        <div className="h-full bg-[#f5b642] rounded-full" style={{ width: filledPct }} />
                      </div>
                      <span>{filledPct}</span>
                    </div>
                  </td>
                  <td className="py-2 px-1.5 text-right font-medium text-white whitespace-nowrap">
                    {total === '—' || !showTotalQuote ? total : `${total} ${meta.quoteAsset}`}
                  </td>
                  {(showStatus || showDate) && (
                    <td className="py-2 px-1.5 pr-3 text-right font-sans whitespace-nowrap">
                      <Badge variant={getOrderStatusVariant(o.status)} size="sm">{o.status}</Badge>
                    </td>
                  )}
                  {(!showStatus || showDate) && (
                    <td className="py-2 px-1.5 pr-3 text-right font-sans whitespace-nowrap">
                      {o.status === 'CANCEL_PENDING' ? (
                        <Badge variant="yellow" size="sm">{t('orders.cancelling')}</Badge>
                      ) : canCancel ? (
                        <div className="inline-flex items-center gap-1">
                          {onOpenAmend && canAmend && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => onOpenAmend(o)}
                              className="text-[#f5b642] hover:text-[#f5b642] hover:bg-[#f5b642]/10 px-1.5"
                              title="Amend order"
                            >
                              <Pencil className="w-3 h-3" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => onCancel(o.id)}
                            isLoading={isCancelling && cancellingOrderId === o.id}
                            className="text-[#f6465d] hover:text-[#f6465d] hover:bg-[#f6465d]/10 px-1.5"
                          >
                            {t('common.cancel')}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[#5e6673]">—</span>
                      )}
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
