import { useState, type FormEvent } from 'react';
import {
  useActiveOrders,
  useAmendOrder,
  useCancelAllOrders,
  useCancelOrder,
  useInfiniteOrders,
  useInfiniteUserTrades,
  useMarkets,
  useWallets,
} from '../../hooks/useApi';
import { Button, CoinIcon, LoadMoreFooter, LoadingState, UnderlineTabs } from '../ui';
import { formatDecimal, parseApiError } from '../../lib/utils';
import { getMarketPrecision } from '../../lib/portfolio';
import { useI18n } from '../../lib/i18nContext';
import type { Order, WalletBalance } from '../../types';
import { OrderRowsTable } from '../orders/OrderRowsTable';
import { ExecutedTradesTable } from '../trades/ExecutedTradesTable';
import { AmendOrderModal, type AmendOrderDraft } from './AmendOrderModal';

interface Props {
  currentSymbol?: string;
  tickSize: string;
  basePrecision: number;
}

export function ActiveOrdersPanel({ currentSymbol, tickSize, basePrecision }: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'OPEN' | 'HISTORY' | 'TRADES' | 'FUNDS'>('OPEN');
  const [hideOtherPairs, setHideOtherPairs] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [amendTarget, setAmendTarget] = useState<AmendOrderDraft | null>(null);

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
  const { data: markets = [] } = useMarkets();
  const cancelOrder = useCancelOrder();
  const cancelAllOrders = useCancelAllOrders();
  const amendOrder = useAmendOrder();

  const getPairMeta = (sym?: string) => getMarketPrecision(markets, sym, { tickSize, basePrec: basePrecision });
  const filterBySym = (sym: string) => !hideOtherPairs || !currentSymbol || sym === currentSymbol;

  const filteredOpenOrders = openOrders.filter((o) => filterBySym(o.symbol));
  const filteredHistoryOrders = (historyPages?.pages.flatMap((p) => p.items) ?? []).filter((o) => filterBySym(o.symbol));
  const filteredTrades = (tradesPages?.pages.flatMap((p) => p.items) ?? []).filter((tr) => !tr.symbol || filterBySym(tr.symbol));
  const currentPairAssets = currentSymbol ? currentSymbol.split('_') : [];
  const filteredFunds = balances.filter((b) => !hideOtherPairs || !currentSymbol || currentPairAssets.includes(b.asset));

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
        data: { ...(priceTrimmed ? { price: priceTrimmed } : {}), ...(qtyTrimmed ? { quantity: qtyTrimmed } : {}) },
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

  const openAmend = (o: Order) => setAmendTarget({ order: o, price: o.price ?? '', quantity: o.quantity, error: null });

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden flex flex-col">
      <div className="px-4 py-2.5 border-b border-[#232933] flex flex-wrap items-center justify-between gap-3">
        <UnderlineTabs
          activeKey={activeTab}
          onChange={setActiveTab}
          tabs={[
            { key: 'OPEN', label: t('order.openOrdersTab', { count: filteredOpenOrders.length }) },
            { key: 'HISTORY', label: t('order.historyTab', { count: filteredHistoryOrders.length }) },
            { key: 'TRADES', label: t('order.tradesTab', { count: filteredTrades.length }) },
            { key: 'FUNDS', label: t('order.fundsTab', { count: filteredFunds.length }) },
          ]}
        />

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
            <span>{t('order.hideOtherPairs')}</span>
          </label>
        </div>
      </div>

      {cancelError && (
        <div className="p-2 bg-[#f6465d]/10 text-[#f6465d] text-xs px-4 border-b border-[#f6465d]/20">{cancelError}</div>
      )}

      <div className="min-h-[140px]">
        {activeTab === 'OPEN' && (
          <OrderRowsTable
            orders={filteredOpenOrders}
            isLoading={loadingOpen}
            emptyMessage={t('order.noOpen')}
            getPairMeta={getPairMeta}
            cancellingOrderId={cancelOrder.variables}
            isCancelling={cancelOrder.isPending}
            onCancel={(id) => { void handleCancel(id); }}
            onOpenAmend={openAmend}
          />
        )}

        {activeTab === 'HISTORY' && (
          <>
            <OrderRowsTable
              orders={filteredHistoryOrders}
              isLoading={loadingHistory}
              showStatus
              emptyMessage={t('order.noHistory')}
              getPairMeta={getPairMeta}
              isCancelling={false}
              onCancel={(id) => { void handleCancel(id); }}
            />
            <LoadMoreFooter
              hasNextPage={hasNextHistory}
              isFetchingNextPage={fetchingNextHistory}
              onLoadMore={() => { void fetchNextHistory(); }}
              label={t('common.loadMore')}
              size="xs"
              borderClassName="border-[#1c212a]"
            />
          </>
        )}

        {activeTab === 'TRADES' && (
          <>
            <ExecutedTradesTable
              trades={filteredTrades}
              isLoading={loadingTrades}
              emptyMessage={t('order.noTrades')}
              getPairMeta={getPairMeta}
            />
            <LoadMoreFooter
              hasNextPage={hasNextTrades}
              isFetchingNextPage={fetchingNextTrades}
              onLoadMore={() => { void fetchNextTrades(); }}
              label={t('common.loadMore')}
              size="xs"
              borderClassName="border-[#1c212a]"
            />
          </>
        )}

        {activeTab === 'FUNDS' &&
          (loadingFunds ? (
            <LoadingState />
          ) : filteredFunds.length === 0 ? (
            <div className="p-8 text-center text-[#5e6673] text-xs">{t('order.noFunds')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#848e9c] border-b border-[#1c212a] text-left">
                    <th className="py-2.5 px-4 font-medium">{t('dashboard.colAsset')}</th>
                    <th className="py-2.5 px-4 font-medium text-right">{t('dashboard.colAvail')}</th>
                    <th className="py-2.5 px-4 font-medium text-right">{t('dashboard.colLocked')}</th>
                    <th className="py-2.5 px-4 font-medium text-right">{t('dashboard.colTotalBal')}</th>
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
                      <td className="py-2.5 px-4 text-right text-[#0ecb81] font-medium">{formatDecimal(b.available, 8)}</td>
                      <td className="py-2.5 px-4 text-right text-[#f5b642]">{formatDecimal(b.locked, 8)}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-white">{formatDecimal(b.total, 8)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </div>

      {amendTarget && (
        <AmendOrderModal
          draft={amendTarget}
          isPending={amendOrder.isPending}
          onChange={setAmendTarget}
          onClose={() => setAmendTarget(null)}
          onSubmit={(e) => { void handleAmendSubmit(e); }}
        />
      )}
    </div>
  );
}
