import { useOrderBook } from '../../hooks/useApi';
import { Spinner } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { formatDecimal, formatPrice, toDecimalOrNull } from '../../lib/utils';
import Decimal from 'decimal.js';

interface Props {
  symbol: string;
  tickSize: string;
  basePrecision: number;
  onSelectPrice?: (price: string) => void;
}

interface NormalizedLevel {
  price: string;
  quantity: string;
  priceDec: Decimal;
  qtyDec: Decimal;
}

function normalizeLevels(raw: unknown): NormalizedLevel[] {
  if (!Array.isArray(raw)) return [];
  const list: NormalizedLevel[] = [];
  for (const item of raw) {
    let price = '';
    let quantity = '';
    if (Array.isArray(item)) {
      price = String(item[0] ?? '');
      quantity = String(item[1] ?? '');
    } else if (item && typeof item === 'object') {
      const obj = item as {
        price?: string | number;
        quantity?: string | number;
        qty?: string | number;
        amount?: string | number;
      };
      price = String(obj.price ?? '');
      quantity = String(obj.quantity ?? obj.qty ?? obj.amount ?? '');
    }
    const priceDec = toDecimalOrNull(price);
    const qtyDec = toDecimalOrNull(quantity);
    if (priceDec && qtyDec && priceDec.gt(0) && qtyDec.gt(0)) {
      list.push({ price, quantity, priceDec, qtyDec });
    }
  }
  return list;
}

function calculateBarWidth(qtyDec: Decimal, maxQtyDec: Decimal): string {
  if (maxQtyDec.lte(0)) return '3%';
  const pct = qtyDec.div(maxQtyDec).mul(100);
  return `${Decimal.min(100, Decimal.max(3, pct)).toFixed(2)}%`;
}

export function OrderBookPanel({ symbol, tickSize, basePrecision, onSelectPrice }: Props) {
  const { data: orderBook, isLoading } = useOrderBook(symbol);
  const { t } = useI18n();

  if (isLoading && !orderBook) {
    return (
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 h-full flex flex-col justify-center items-center min-h-[300px]">
        <Spinner />
      </div>
    );
  }

  const normalizedAsks = normalizeLevels(orderBook?.asks);
  const normalizedBids = normalizeLevels(orderBook?.bids);

  // Sort asks ascending (lowest sell price first)
  normalizedAsks.sort((a, b) => a.priceDec.comparedTo(b.priceDec));
  // Sort bids descending (highest buy price first)
  normalizedBids.sort((a, b) => b.priceDec.comparedTo(a.priceDec));

  // Asks hiển thị đảo ngược để giá bán thấp nhất nằm ngay phía trên midPrice
  const asks = normalizedAsks.slice(0, 8).reverse();
  const bids = normalizedBids.slice(0, 8);

  const maxQtyDec = Decimal.max(
    new Decimal('0.01'),
    ...asks.map((a) => a.qtyDec),
    ...bids.map((b) => b.qtyDec),
  );

  const bestAsk = normalizedAsks[0]?.price;
  const bestBid = normalizedBids[0]?.price;
  const midPrice = bestBid ?? bestAsk ?? null;

  let spread = '0.0';
  let spreadPct = '0.00%';
  if (bestAsk && bestBid) {
    try {
      const askDec = new Decimal(bestAsk);
      const bidDec = new Decimal(bestBid);
      const diff = askDec.sub(bidDec);
      spread = diff.toFixed(2);
      spreadPct = diff.div(askDec).mul(100).toFixed(2) + '%';
    } catch {
      // ignore
    }
  }

  const hasOrders = asks.length > 0 || bids.length > 0;

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-3 flex flex-col justify-between text-xs font-numeric select-none">
      <div className="flex items-center justify-between font-sans text-xs font-bold text-white mb-2 px-1">
        <span>{t('trade.orderbookTitle').toUpperCase()}</span>
        <div className="flex items-center gap-1.5 text-[11px] text-[#5e6673]">
          <span className="w-2 h-2 rounded-full bg-[#0ecb81] animate-pulse" />
          <span>{t('trade.obRealtime')}</span>
        </div>
      </div>

      {/* Header labels */}
      <div className="grid grid-cols-3 text-[10px] text-[#5e6673] px-1 py-1 border-b border-[#1c212a] uppercase font-sans">
        <span>{t('trade.colPrice')}</span>
        <span className="text-right">{t('trade.colAmount')}</span>
        <span className="text-right">{t('trade.colTotal')}</span>
      </div>

      {!hasOrders ? (
        <div className="py-12 text-center text-[#5e6673] text-[11px] font-sans">
          {t('trade.obEmpty')}
        </div>
      ) : (
        <>
          {/* Asks (Sell Orders - Red) */}
          <div className="space-y-0.5 py-1">
            {asks.map((level: NormalizedLevel, idx: number) => {
              const barWidth = calculateBarWidth(level.qtyDec, maxQtyDec);
              return (
                <div
                  key={`ask-${idx}`}
                  onClick={() => onSelectPrice?.(level.price)}
                  title={t('trade.obSelectPrice')}
                  className="relative grid grid-cols-3 px-1 py-0.5 hover:bg-[#1e232d] transition-colors rounded-sm cursor-pointer"
                >
                  <div
                    className="absolute right-0 inset-y-0 bg-[#f6465d]/15 pointer-events-none rounded-sm transition-all duration-300"
                    style={{ width: barWidth }}
                  />
                  <span className="text-[#f6465d] font-semibold relative z-10">
                    {formatPrice(level.price, tickSize)}
                  </span>
                  <span className="text-right text-[#eaecef] relative z-10">
                    {formatDecimal(level.quantity, basePrecision)}
                  </span>
                  <span className="text-right text-[#848e9c] relative z-10">
                    {level.priceDec.mul(level.qtyDec).toFixed(2)}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Middle: Mid Price & Spread */}
          <div className="my-1.5 py-1.5 px-2 bg-[#1b2028] border-y border-[#232933] flex items-center justify-between rounded">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#0ecb81]">
                {midPrice ? `$${formatPrice(midPrice, tickSize)}` : '—'}
              </span>
              {midPrice && <span className="text-[11px] text-[#0ecb81]">↗</span>}
            </div>
            <div className="text-[10px] text-[#848e9c]">
              {t('trade.obSpread')} {spread} ({spreadPct})
            </div>
          </div>

          {/* Bids (Buy Orders - Green) */}
          <div className="space-y-0.5 py-1">
            {bids.map((level: NormalizedLevel, idx: number) => {
              const barWidth = calculateBarWidth(level.qtyDec, maxQtyDec);
              return (
                <div
                  key={`bid-${idx}`}
                  onClick={() => onSelectPrice?.(level.price)}
                  title={t('trade.obSelectPrice')}
                  className="relative grid grid-cols-3 px-1 py-0.5 hover:bg-[#1e232d] transition-colors rounded-sm cursor-pointer"
                >
                  <div
                    className="absolute right-0 inset-y-0 bg-[#0ecb81]/15 pointer-events-none rounded-sm transition-all duration-300"
                    style={{ width: barWidth }}
                  />
                  <span className="text-[#0ecb81] font-semibold relative z-10">
                    {formatPrice(level.price, tickSize)}
                  </span>
                  <span className="text-right text-[#eaecef] relative z-10">
                    {formatDecimal(level.quantity, basePrecision)}
                  </span>
                  <span className="text-right text-[#848e9c] relative z-10">
                    {level.priceDec.mul(level.qtyDec).toFixed(2)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
