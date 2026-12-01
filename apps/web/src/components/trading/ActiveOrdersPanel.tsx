import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import {
  useActiveOrders,
  useInfiniteOrders,
  useInfiniteUserTrades,
  useWallets,
  useCancelOrder,
  useCancelAllOrders,
  useAmendOrder,
} from '../../hooks/useApi';
import { Button, Badge, Spinner, CoinIcon, Input } from '../ui';
import {
  formatPrice,
  formatQty,
  formatDecimal,
  formatDateTime,
  parseApiError,
} from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Order, OrderStatus, OrderTrade, WalletBalance } from '../../types';
import Decimal from 'decimal.js';

interface Props {
  currentSymbol?: string;
  tickSize: string;
  basePrecision: number;
}

function getOrderStatusVariant(status: OrderStatus): 'green' | 'blue' | 'yellow' | 'red' | 'purple' | 'gray' {
  switch (status) {
    case 'FILLED':
      return 'green';
    case 'TRIGGER_PENDING':
      return 'purple';
    case 'OPEN':
    case 'PARTIALLY_FILLED':
      return 'blue';
    case 'PENDING':
    case 'CANCEL_PENDING':
      return 'yellow';
    case 'CANCELLED':
    case 'REJECTED':
      return 'red';
    default:
      return 'gray';
  }
}

export function ActiveOrdersPanel({ currentSymbol, tickSize, basePrecision }: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'OPEN' | 'HISTORY' | 'TRADES' | 'FUNDS'>('OPEN');
  const [hideOtherPairs, setHideOtherPairs] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [amendTarget, setAmendTarget] = useState<{
    order: Order;
    price: string;
    quantity: string;
    error: string | null;
  } | null>(null);

  const pairFilter = hideOtherPairs ? currentSymbol : undefined;
  const { data: openOrders = [], isLoading: loadingOpen } = useActiveOrders();
  const {
    data: historyPages,
    isLoading: loadingHistory,
    hasNextPage: hasNextHistory,
    isFetchingNextPage: fetchingNextHistory,
    fetchNextPage: fetchNextHistory,
  } = useInfiniteOrders(pairFilter);
  const {
    data: tradesPages,
    isLoading: loadingTrades,
    hasNextPage: hasNextTrades,
    isFetchingNextPage: fetchingNextTrades,
    fetchNextPage: fetchNextTrades,
  } = useInfiniteUserTrades(pairFilter);
  const { data: balances = [], isLoading: loadingFunds } = useWallets();
  const cancelOrder = useCancelOrder();
  const cancelAllOrders = useCancelAllOrders();
  const amendOrder = useAmendOrder();

  const allOrders = historyPages?.pages.flatMap((p) => p.items) ?? [];
  const myTrades = tradesPages?.pages.flatMap((p) => p.items) ?? [];

  const handleAmendSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!amendTarget) return;
    const priceTrimmed = amendTarget.price.trim();
    const qtyTrimmed = amendTarget.quantity.trim();
    if (!priceTrimmed && !qtyTrimmed) {
      setAmendTarget({ ...amendTarget, error: 'Enter a new price or quantity.' });
      return;
    }
    try {
      await amendOrder.mutateAsync({
        orderId: amendTarget.order.id,
        data: {
          ...(priceTrimmed ? { price: priceTrimmed } : {}),
          ...(qtyTrimmed ? { quantity: qtyTrimmed } : {}),
        },
      });
      setAmendTarget(null);
    } catch (err) {
      setAmendTarget({ ...amendTarget, error: parseApiError(err) });
    }
  };

  const handleCancel = async (orderId: string) => {
    setCancelError(null);
    try {
      await cancelOrder.mutateAsync(orderId);
    } catch (err) {
      setCancelError(parseApiError(err));
    }
  };

  const handleCancelAll = async () => {
    const scope = hideOtherPairs && currentSymbol ? currentSymbol : 'all pairs';
    if (!window.confirm(`Cancel all open orders (${scope})?`)) return;
    setCancelError(null);
    try {
      await cancelAllOrders.mutateAsync(hideOtherPairs ? currentSymbol : undefined);
    } catch (err) {
      setCancelError(parseApiError(err));
    }
  };

  const filterBySymbol = (symbol: string) => {
    if (hideOtherPairs && currentSymbol) {
      return symbol === currentSymbol;
    }
    return true;
  };

  const filteredOpenOrders = openOrders.filter((o) => filterBySymbol(o.symbol));
  const filteredHistoryOrders = allOrders.filter((o) => filterBySymbol(o.symbol));
  const filteredTrades = myTrades.filter((t) => !t.symbol || filterBySymbol(t.symbol));
  const currentPairAssets = currentSymbol ? currentSymbol.split('_') : [];
  const filteredFunds = balances.filter((b) => {
    if (hideOtherPairs && currentSymbol) {
      return currentPairAssets.includes(b.asset);
    }
    return true;
  });

  const renderOrderRows = (list: Order[], showStatus: boolean) => (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
          <th className="py-2.5 px-4 font-medium">DATE</th>
          <th className="py-2.5 px-4 font-medium">PAIR</th>
          <th className="py-2.5 px-4 font-medium">TYPE</th>
          <th className="py-2.5 px-4 font-medium">SIDE</th>
          <th className="py-2.5 px-4 font-medium text-right">PRICE</th>
          <th className="py-2.5 px-4 font-medium text-right">AMOUNT</th>
          <th className="py-2.5 px-4 font-medium text-right">FILLED</th>
          <th className="py-2.5 px-4 font-medium text-right">TOTAL</th>
          {showStatus ? (
            <th className="py-2.5 px-4 font-medium text-right">STATUS</th>
          ) : (
            <th className="py-2.5 px-4 font-medium text-right">ACTION</th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-[#1c212a] font-numeric">
        {list.map((o: Order, idx: number) => {
          const isBuy = o.side === 'BUY';
          const orderKey = o.id || (o as unknown as { orderId?: string }).orderId || `order-${idx}`;
          const canCancel =
            o.status === 'PENDING' ||
            o.status === 'TRIGGER_PENDING' ||
            o.status === 'OPEN' ||
            o.status === 'PARTIALLY_FILLED';
          const canAmend =
            o.type === 'LIMIT' &&
            !o.ocoGroupId &&
            (o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED');
          let total = '—';
          let filledPct = '0%';
          try {
            if (o.price) {
              total = new Decimal(o.price).mul(new Decimal(o.quantity)).toFixed(2);
            } else if (o.quoteBudget) {
              total = formatDecimal(o.quoteBudget, 2);
            }
            if (new Decimal(o.quantity).gt(0)) {
              filledPct = new Decimal(o.filledQty)
                .div(new Decimal(o.quantity))
                .mul(100)
                .toFixed(0) + '%';
            }
          } catch {
            // ignore
          }

          return (
            <tr key={orderKey} className="hover:bg-[#1a1e26] transition-colors">
              <td className="py-2.5 px-3 text-[#848e9c]">
                {formatDateTime(o.createdAt).split(' ')[1] ?? formatDateTime(o.createdAt)}
              </td>
              <td className="py-2.5 px-3 font-bold text-white font-sans">
                <div className="flex items-center gap-2">
                  <CoinIcon symbol={o.symbol.split('_')[0] ?? o.symbol} size="xs" />
                  <span>{o.symbol}</span>
                </div>
              </td>
              <td className="py-2.5 px-3 text-[#eaecef] font-sans">
                <span>{o.type}</span>
                {o.ocoGroupId && (
                  <span className="ml-1.5 px-1 py-0.5 text-[10px] rounded bg-purple-500/20 text-purple-300">
                    OCO
                  </span>
                )}
                {o.type === 'TRAILING_STOP' && o.callbackRate && (
                  <span className="ml-1.5 px-1 py-0.5 text-[10px] rounded bg-[#f5b642]/15 text-[#f5b642]">
                    {o.callbackRate}%
                  </span>
                )}
                {o.type !== 'MARKET' && o.timeInForce && (
                  <span className="ml-1.5 px-1 py-0.5 text-[10px] rounded bg-[#2b3139] text-[#b7bdc6]">
                    {o.timeInForce}
                  </span>
                )}
              </td>
              <td className="py-2.5 px-3 font-bold font-sans">
                <span className={isBuy ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
                  {o.side}
                </span>
              </td>
              <td className="py-2.5 px-3 text-right text-white">
                <div>{o.price ? formatPrice(o.price, tickSize) : <span className="text-[#848e9c]">MARKET</span>}</div>
                {o.stopPrice && (
                  <div className="text-[10px] text-[#f5b642]">
                    Stop {formatPrice(o.stopPrice, tickSize)}
                  </div>
                )}
              </td>
              <td className="py-2.5 px-3 text-right text-white">
                {formatQty(o.quantity, basePrecision)}
              </td>
              <td className="py-2.5 px-3 text-right text-[#848e9c]">
                <div className="flex items-center justify-end gap-1.5">
                  <div className="w-12 h-1.5 rounded-full bg-[#1e232d] overflow-hidden">
                    <div
                      className="h-full bg-[#f5b642] rounded-full"
                      style={{ width: filledPct }}
                    />
                  </div>
                  <span>{filledPct}</span>
                </div>
              </td>
              <td className="py-2.5 px-3 text-right font-medium text-white">{total}</td>
              <td className="py-2.5 px-3 text-right font-sans">
                {showStatus ? (
                  <Badge variant={getOrderStatusVariant(o.status)} size="sm">
                    {o.status}
                  </Badge>
                ) : o.status === 'CANCEL_PENDING' ? (
                  <Badge variant="yellow" size="sm">Cancelling...</Badge>
                ) : canCancel ? (
                  <div className="inline-flex items-center gap-1">
                    {canAmend && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          setAmendTarget({
                            order: o,
                            price: o.price ?? '',
                            quantity: o.quantity,
                            error: null,
                          })
                        }
                        className="text-[#f5b642] hover:text-[#f5b642] hover:bg-[#f5b642]/10 px-2"
                        title="Amend order"
                      >
                        <Pencil className="w-3 h-3" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => { void handleCancel(o.id); }}
                      isLoading={cancelOrder.isPending && cancelOrder.variables === o.id}
                      className="text-[#f6465d] hover:text-[#f6465d] hover:bg-[#f6465d]/10 px-2"
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <span className="text-[#5e6673]">—</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden flex flex-col">
      {/* Tabs & Controls */}
      <div className="px-4 py-2.5 border-b border-[#232933] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-5 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('OPEN')}
            className={`pb-1 transition-colors cursor-pointer ${
              activeTab === 'OPEN'
                ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            Open Orders ({filteredOpenOrders.length})
          </button>
          <button
            onClick={() => setActiveTab('HISTORY')}
            className={`pb-1 transition-colors cursor-pointer ${
              activeTab === 'HISTORY'
                ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            Order History ({filteredHistoryOrders.length})
          </button>
          <button
            onClick={() => setActiveTab('TRADES')}
            className={`pb-1 transition-colors cursor-pointer ${
              activeTab === 'TRADES'
                ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            Trade History ({filteredTrades.length})
          </button>
          <button
            onClick={() => setActiveTab('FUNDS')}
            className={`pb-1 transition-colors cursor-pointer ${
              activeTab === 'FUNDS'
                ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            Funds ({filteredFunds.length})
          </button>
        </div>

        <div className="flex items-center gap-4 text-xs">
          {activeTab === 'OPEN' && filteredOpenOrders.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              isLoading={cancelAllOrders.isPending}
              onClick={() => { void handleCancelAll(); }}
              className="text-[#f6465d] hover:text-[#f6465d] hover:bg-[#f6465d]/10 px-2"
            >
              {t('common.cancelAll')}
            </Button>
          )}
          <label className="flex items-center gap-1.5 text-[#848e9c] hover:text-[#eaecef] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hideOtherPairs}
              onChange={(e) => setHideOtherPairs(e.target.checked)}
              className="accent-[#f5b642] rounded"
            />
            <span>HIDE OTHER PAIRS</span>
          </label>
        </div>
      </div>

      {cancelError && (
        <div className="p-2 bg-[#f6465d]/10 text-[#f6465d] text-xs px-4 border-b border-[#f6465d]/20">
          {cancelError}
        </div>
      )}

      {/* Table Content */}
      <div className="overflow-x-auto min-h-[140px]">
        {activeTab === 'OPEN' && (
          loadingOpen ? (
            <div className="p-8 flex justify-center"><Spinner /></div>
          ) : filteredOpenOrders.length === 0 ? (
            <div className="p-8 text-center text-[#5e6673] text-xs">No open orders.</div>
          ) : (
            renderOrderRows(filteredOpenOrders, false)
          )
        )}

        {activeTab === 'HISTORY' && (
          loadingHistory ? (
            <div className="p-8 flex justify-center"><Spinner /></div>
          ) : filteredHistoryOrders.length === 0 ? (
            <div className="p-8 text-center text-[#5e6673] text-xs">No order history found.</div>
          ) : (
            <>
              {renderOrderRows(filteredHistoryOrders, true)}
              {hasNextHistory && (
                <div className="p-3 border-t border-[#1c212a] flex justify-center">
                  <Button
                    variant="secondary"
                    size="xs"
                    isLoading={fetchingNextHistory}
                    onClick={() => { void fetchNextHistory(); }}
                  >
                    {t('common.loadMore')}
                  </Button>
                </div>
              )}
            </>
          )
        )}

        {activeTab === 'TRADES' && (
          loadingTrades ? (
            <div className="p-8 flex justify-center"><Spinner /></div>
          ) : filteredTrades.length === 0 ? (
            <div className="p-8 text-center text-[#5e6673] text-xs">No executed trades yet.</div>
          ) : (
            <>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                    <th className="py-2.5 px-4 font-medium">TIME</th>
                    <th className="py-2.5 px-4 font-medium">PAIR</th>
                    <th className="py-2.5 px-4 font-medium">SIDE</th>
                    <th className="py-2.5 px-4 font-medium">ROLE</th>
                    <th className="py-2.5 px-4 font-medium text-right">PRICE</th>
                    <th className="py-2.5 px-4 font-medium text-right">AMOUNT</th>
                    <th className="py-2.5 px-4 font-medium text-right">FEE</th>
                    <th className="py-2.5 px-4 font-medium text-right">TOTAL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212a] font-numeric">
                  {filteredTrades.map((tr: OrderTrade) => {
                    const side = tr.side ?? tr.takerSide;
                    const isBuy = side === 'BUY';
                    return (
                      <tr key={`${tr.id}-${tr.orderId ?? ''}`} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-2.5 px-4 text-[#848e9c]">{formatDateTime(tr.matchedAt)}</td>
                        <td className="py-2.5 px-4 font-bold text-white font-sans">
                          {tr.symbol ? (
                            <div className="flex items-center gap-2">
                              <CoinIcon symbol={tr.symbol.split('_')[0] ?? tr.symbol} size="xs" />
                              <span>{tr.symbol}</span>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-bold font-sans">
                          <span className={isBuy ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>{side}</span>
                        </td>
                        <td className="py-2.5 px-4 font-sans">
                          <Badge variant={tr.role === 'MAKER' ? 'blue' : 'yellow'} size="sm">{tr.role}</Badge>
                        </td>
                        <td className="py-2.5 px-4 text-right text-white">{formatPrice(tr.price, tickSize)}</td>
                        <td className="py-2.5 px-4 text-right text-white">{formatQty(tr.quantity, basePrecision)}</td>
                        <td className="py-2.5 px-4 text-right text-[#848e9c]">{formatDecimal(tr.fee, 6)}</td>
                        <td className="py-2.5 px-4 text-right font-medium text-white">{formatDecimal(tr.quoteAmount, 2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {hasNextTrades && (
                <div className="p-3 border-t border-[#1c212a] flex justify-center">
                  <Button
                    variant="secondary"
                    size="xs"
                    isLoading={fetchingNextTrades}
                    onClick={() => { void fetchNextTrades(); }}
                  >
                    {t('common.loadMore')}
                  </Button>
                </div>
              )}
            </>
          )
        )}

        {activeTab === 'FUNDS' && (
          loadingFunds ? (
            <div className="p-8 flex justify-center"><Spinner /></div>
          ) : filteredFunds.length === 0 ? (
            <div className="p-8 text-center text-[#5e6673] text-xs">No wallet balances found.</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                  <th className="py-2.5 px-4 font-medium">ASSET</th>
                  <th className="py-2.5 px-4 font-medium text-right">AVAILABLE</th>
                  <th className="py-2.5 px-4 font-medium text-right">LOCKED IN ORDERS</th>
                  <th className="py-2.5 px-4 font-medium text-right">TOTAL BALANCE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a] font-numeric">
                {filteredFunds.map((b: WalletBalance) => (
                  <tr key={b.asset} className="hover:bg-[#1a1e26] transition-colors">
                    <td className="py-2.5 px-4 font-bold text-white font-sans">
                      <div className="flex items-center gap-2">
                        <CoinIcon symbol={b.asset} size="xs" />
                        <span>{b.asset}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right text-[#0ecb81] font-medium">
                      {formatDecimal(b.available, 8)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-[#f5b642]">
                      {formatDecimal(b.locked, 8)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-white">
                      {formatDecimal(b.total, 8)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>

      {amendTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={(e) => { void handleAmendSubmit(e); }}
            className="w-full max-w-xs bg-[#14171d] border border-[#2b3240] rounded-xl p-4 space-y-3 shadow-2xl"
          >
            <div className="text-sm font-bold text-white">
              Amend {amendTarget.order.symbol} ({amendTarget.order.side})
            </div>
            {amendTarget.error && (
              <div className="p-2 rounded bg-[#f6465d]/10 border border-[#f6465d]/30 text-[#f6465d] text-xs">
                {amendTarget.error}
              </div>
            )}
            <Input
              label="PRICE"
              type="number"
              step="any"
              min="0"
              value={amendTarget.price}
              onChange={(e) => setAmendTarget({ ...amendTarget, price: e.target.value, error: null })}
            />
            <Input
              label="QUANTITY"
              type="number"
              step="any"
              min="0"
              value={amendTarget.quantity}
              onChange={(e) => setAmendTarget({ ...amendTarget, quantity: e.target.value, error: null })}
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="xs" onClick={() => setAmendTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="xs" isLoading={amendOrder.isPending}>
                Save Amend
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
