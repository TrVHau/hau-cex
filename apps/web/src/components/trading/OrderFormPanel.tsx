import { useState, type FormEvent } from 'react';
import Decimal from 'decimal.js';
import { ShieldCheck } from 'lucide-react';
import type { Market, TimeInForce, WalletBalance } from '../../types';
import { Button, Modal } from '../ui';
import { OrderSideForm } from './OrderSideForm';
import { usePlaceOcoOrder, usePlaceOrder } from '../../hooks/useApi';
import { usePreferences, useUpdatePreferences } from '../../hooks/useAuth';
import { useI18n } from '../../lib/i18nContext';
import { parseApiError } from '../../lib/utils';
import {
  buildOrderSubmissionPayload,
  computeBuyOcoRefPrice,
  estimateBuyTotal,
  estimateSellTotal,
  floorToStep,
  type OrderFormOrderType,
  type OrderSubmissionPayload,
} from '../../lib/realtimeOrderHelpers';

interface Props {
  market: Market;
  balances: WalletBalance[];
  selectedPrice?: { price: string; seq: number } | null;
}

function getAvail(balances: WalletBalance[], asset: string): string {
  const b = balances.find((w) => w.asset === asset);
  return b?.available ?? '0';
}

export function OrderFormPanel({ market, balances, selectedPrice }: Props) {
  const { t } = useI18n();
  const { data: preferences } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const placeOrder = usePlaceOrder();
  const placeOcoOrder = usePlaceOcoOrder();

  const [orderType, setOrderType] = useState<OrderFormOrderType>('LIMIT');
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('GTC');
  const [marketBuyMode, setMarketBuyMode] = useState<'QUOTE' | 'BASE'>('QUOTE');

  // Buy / Sell price synced smoothly without useEffect cascading renders
  const [prevSymbol, setPrevSymbol] = useState(market.symbol);
  const [prevSelectedSeq, setPrevSelectedSeq] = useState(selectedPrice?.seq ?? 0);

  // Buy form state
  const [buyPrice, setBuyPrice] = useState(market.lastPrice ?? '');
  const [buyStopPrice, setBuyStopPrice] = useState(market.lastPrice ?? '');
  const [buyOcoStopLimitPrice, setBuyOcoStopLimitPrice] = useState(
    market.lastPrice ?? '',
  );
  const [buyCallbackRate, setBuyCallbackRate] = useState('1.5');
  const [buyActivationPrice, setBuyActivationPrice] = useState('');
  const [buyQty, setBuyQty] = useState('');
  const [buyQuoteAmount, setBuyQuoteAmount] = useState('');

  // Sell form state
  const [sellPrice, setSellPrice] = useState(market.lastPrice ?? '');
  const [sellStopPrice, setSellStopPrice] = useState(market.lastPrice ?? '');
  const [sellOcoStopLimitPrice, setSellOcoStopLimitPrice] = useState(
    market.lastPrice ?? '',
  );
  const [sellCallbackRate, setSellCallbackRate] = useState('1.5');
  const [sellActivationPrice, setSellActivationPrice] = useState('');
  const [sellQty, setSellQty] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Confirm modal state (UserPreference.confirmOrder)
  const [pendingOrder, setPendingOrder] = useState<OrderSubmissionPayload | null>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);

  const confirmRequired = preferences?.confirmOrder ?? true;

  if (market.symbol !== prevSymbol) {
    setPrevSymbol(market.symbol);
    const defaultPrice = market.lastPrice ?? '';
    setBuyPrice(defaultPrice);
    setBuyStopPrice(defaultPrice);
    setBuyOcoStopLimitPrice(defaultPrice);
    setSellPrice(defaultPrice);
    setSellStopPrice(defaultPrice);
    setSellOcoStopLimitPrice(defaultPrice);
    setBuyActivationPrice('');
    setSellActivationPrice('');
    setBuyQty('');
    setBuyQuoteAmount('');
    setSellQty('');
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  if (selectedPrice && selectedPrice.seq !== prevSelectedSeq) {
    setPrevSelectedSeq(selectedPrice.seq);
    setBuyPrice(selectedPrice.price);
    setSellPrice(selectedPrice.price);
  }

  const availQuote = getAvail(balances, market.quoteAsset);
  const availBase = getAvail(balances, market.baseAsset);
  const qtyStep = market.stepSize ?? market.minOrderQty;

  const handleSidePercent = (side: 'BUY' | 'SELL', pct: number) => {
    try {
      const ratio = new Decimal(pct).div(100);
      if (side === 'SELL') {
        const avail = new Decimal(availBase);
        if (avail.lte(0)) return;
        const stepped = floorToStep(avail.mul(ratio), qtyStep);
        setSellQty(stepped.toFixed(market.basePrecision));
        return;
      }

      const avail = new Decimal(availQuote);
      if (avail.lte(0)) return;
      if (
        orderType === 'TRAILING_STOP' ||
        (orderType === 'MARKET' && marketBuyMode === 'QUOTE')
      ) {
        const quoteDec = avail.mul(ratio).toDecimalPlaces(market.quotePrecision, Decimal.ROUND_DOWN);
        setBuyQuoteAmount(quoteDec.toFixed());
        return;
      }
      const refPrice =
        orderType === 'OCO'
          ? computeBuyOcoRefPrice(buyPrice || market.lastPrice || '0', buyOcoStopLimitPrice)
          : new Decimal(
              orderType !== 'MARKET'
                ? buyPrice || market.lastPrice || '0'
                : market.bestAsk || market.lastPrice || '0',
            );
      if (refPrice.lte(0)) return;
      const stepped = floorToStep(avail.mul(ratio).div(refPrice), qtyStep);
      setBuyQty(stepped.toFixed(market.basePrecision));
    } catch {
      // ignore
    }
  };

  const executeOrder = async (payload: OrderSubmissionPayload) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (payload.kind === 'OCO') {
        const { kind: _, ...ocoBody } = payload;
        void _;
        await placeOcoOrder.mutateAsync(ocoBody);
        setSuccessMsg(`${ocoBody.side} OCO order pair queued (${market.symbol})`);
      } else {
        const { kind: _, ...orderBody } = payload;
        void _;
        await placeOrder.mutateAsync(orderBody);
        setSuccessMsg(
          orderBody.type === 'MARKET'
            ? `${orderBody.side} Market order submitted (${market.symbol})`
            : orderBody.type === 'TRAILING_STOP'
              ? `${orderBody.side} Trailing Stop (${orderBody.callbackRate}%) queued (${market.symbol})`
              : orderBody.type === 'STOP_LIMIT'
                ? `${orderBody.side} Stop-Limit order queued (${market.symbol})`
                : `${orderBody.side} Limit order placed (${market.symbol})`,
        );
      }
      if (payload.side === 'BUY') {
        setBuyQty('');
        setBuyQuoteAmount('');
      } else {
        setSellQty('');
      }
    } catch (err) {
      setErrorMsg(parseApiError(err));
    }
  };

  const handleSideSubmit = async (side: 'BUY' | 'SELL', e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = buildOrderSubmissionPayload({
      symbol: market.symbol,
      baseAsset: market.baseAsset,
      quoteAsset: market.quoteAsset,
      side,
      orderType,
      timeInForce,
      marketBuyMode,
      price: side === 'BUY' ? buyPrice : sellPrice,
      stopPrice: side === 'BUY' ? buyStopPrice : sellStopPrice,
      ocoStopLimitPrice: side === 'BUY' ? buyOcoStopLimitPrice : sellOcoStopLimitPrice,
      callbackRate: side === 'BUY' ? buyCallbackRate : sellCallbackRate,
      activationPrice: side === 'BUY' ? buyActivationPrice : sellActivationPrice,
      quantity: side === 'BUY' ? buyQty : sellQty,
      quoteAmount: buyQuoteAmount,
    });

    if ('error' in res) {
      setErrorMsg(res.error);
      return;
    }

    if (confirmRequired) {
      setDontAskAgain(false);
      setPendingOrder(res.payload);
      return;
    }
    await executeOrder(res.payload);
  };

  const handleConfirmPending = async () => {
    if (!pendingOrder) return;
    const payload = pendingOrder;
    setPendingOrder(null);
    if (dontAskAgain) {
      updatePreferences.mutate({ confirmOrder: false });
    }
    await executeOrder(payload);
  };

  const quotePrec = market.quotePrecision ?? 2;

  const buyLimitTotal = estimateBuyTotal({
    orderType,
    marketBuyMode,
    buyPrice,
    buyOcoStopLimitPrice,
    buyQty,
    marketRefPrice: market.bestAsk || market.lastPrice,
    quotePrec,
  });

  const sellEstimatedTotal = estimateSellTotal({
    orderType,
    sellPrice,
    sellQty,
    marketRefPrice: market.bestBid || market.lastPrice,
    quotePrec,
  });

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col gap-3 relative">
      {/* Order Type Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232933] pb-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
          {(['LIMIT', 'MARKET', 'STOP_LIMIT', 'TRAILING_STOP', 'OCO'] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                setOrderType(type);
                if (type === 'OCO' && (timeInForce === 'IOC' || timeInForce === 'FOK')) {
                  setTimeInForce('GTC');
                }
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`pb-1 transition-colors cursor-pointer ${
                orderType === type
                  ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {type === 'STOP_LIMIT'
                ? 'STOP-LIMIT'
                : type === 'TRAILING_STOP'
                  ? 'TRAILING'
                  : type}
            </button>
          ))}
        </div>

        {orderType === 'LIMIT' || orderType === 'STOP_LIMIT' ? (
          <div className="flex items-center gap-1 text-[11px]">
            {(['GTC', 'IOC', 'FOK', 'POST_ONLY'] as const).map((tif) => (
              <button
                key={tif}
                type="button"
                onClick={() => setTimeInForce(tif)}
                className={`px-2 py-0.5 rounded border font-medium transition-colors cursor-pointer ${
                  timeInForce === tif
                    ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                    : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
                }`}
              >
                {tif}
              </button>
            ))}
          </div>
        ) : orderType === 'OCO' ? (
          <div className="flex items-center gap-1 text-[11px]">
            {(['GTC', 'POST_ONLY'] as const).map((tif) => (
              <button
                key={tif}
                type="button"
                onClick={() => setTimeInForce(tif)}
                className={`px-2 py-0.5 rounded border font-medium transition-colors cursor-pointer ${
                  timeInForce === tif
                    ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                    : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
                }`}
              >
                {tif}
              </button>
            ))}
          </div>
        ) : orderType === 'TRAILING_STOP' ? (
          <span className="text-[11px] text-[#f5b642]">{t('order.trailingHint')}</span>
        ) : (
          <span className="text-[11px] text-[#0ecb81]">{t('order.immediateIoc')}</span>
        )}
      </div>

      {/* Feedback Banner */}
      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-[#f6465d]/10 border border-[#f6465d]/30 text-[#f6465d] text-xs font-medium">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-2.5 rounded-lg bg-[#0ecb81]/10 border border-[#0ecb81]/30 text-[#0ecb81] text-xs font-medium">
          {successMsg}
        </div>
      )}

      {/* Side-by-Side BUY / SELL forms */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <OrderSideForm
          side="BUY"
          market={market}
          orderType={orderType}
          marketBuyMode={marketBuyMode}
          onChangeMarketBuyMode={setMarketBuyMode}
          availableBalance={availQuote}
          price={buyPrice}
          onChangePrice={setBuyPrice}
          stopPrice={buyStopPrice}
          onChangeStopPrice={setBuyStopPrice}
          ocoStopLimitPrice={buyOcoStopLimitPrice}
          onChangeOcoStopLimitPrice={setBuyOcoStopLimitPrice}
          callbackRate={buyCallbackRate}
          onChangeCallbackRate={setBuyCallbackRate}
          activationPrice={buyActivationPrice}
          onChangeActivationPrice={setBuyActivationPrice}
          quantity={buyQty}
          onChangeQuantity={setBuyQty}
          quoteAmount={buyQuoteAmount}
          onChangeQuoteAmount={setBuyQuoteAmount}
          estimatedTotal={buyLimitTotal}
          isSubmitting={placeOrder.isPending || placeOcoOrder.isPending}
          onSelectPercent={(pct) => handleSidePercent('BUY', pct)}
          onSubmit={(e) => { void handleSideSubmit('BUY', e); }}
        />

        <OrderSideForm
          side="SELL"
          market={market}
          orderType={orderType}
          marketBuyMode={marketBuyMode}
          availableBalance={availBase}
          price={sellPrice}
          onChangePrice={setSellPrice}
          stopPrice={sellStopPrice}
          onChangeStopPrice={setSellStopPrice}
          ocoStopLimitPrice={sellOcoStopLimitPrice}
          onChangeOcoStopLimitPrice={setSellOcoStopLimitPrice}
          callbackRate={sellCallbackRate}
          onChangeCallbackRate={setSellCallbackRate}
          activationPrice={sellActivationPrice}
          onChangeActivationPrice={setSellActivationPrice}
          quantity={sellQty}
          onChangeQuantity={setSellQty}
          estimatedTotal={sellEstimatedTotal}
          isSubmitting={placeOrder.isPending || placeOcoOrder.isPending}
          onSelectPercent={(pct) => handleSidePercent('SELL', pct)}
          onSubmit={(e) => { void handleSideSubmit('SELL', e); }}
        />
      </div>

      {/* Confirmation Modal (UserPreference.confirmOrder) */}
      {pendingOrder && (
        <Modal
          onClose={() => setPendingOrder(null)}
          maxWidthClassName="max-w-sm"
          panelClassName="bg-[#14171d] border border-[#2b3240] rounded-xl"
          bodyClassName="p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <ShieldCheck className="w-4 h-4 text-[#f5b642]" />
            <span>{t('order.confirmTitle')}</span>
          </div>
          <p className="text-xs text-[#848e9c]">{t('order.confirmDesc')}</p>

            <div className="bg-[#0e1116] border border-[#232933] rounded-lg p-3 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#848e9c]">Pair</span>
                <span className="font-bold text-white">{pendingOrder.symbol}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#848e9c]">Side / Type</span>
                <span className={pendingOrder.side === 'BUY' ? 'font-bold text-[#0ecb81]' : 'font-bold text-[#f6465d]'}>
                  {pendingOrder.side} • {pendingOrder.kind === 'OCO' ? 'OCO' : pendingOrder.type}
                  {pendingOrder.kind === 'OCO' || pendingOrder.type !== 'MARKET'
                    ? ` (${pendingOrder.timeInForce ?? 'GTC'})`
                    : ''}
                </span>
              </div>
              {pendingOrder.kind === 'OCO' ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-[#848e9c]">Limit Price</span>
                    <span className="font-numeric text-white">
                      {pendingOrder.limitPrice} {market.quoteAsset}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#848e9c]">Stop Trigger</span>
                    <span className="font-numeric text-[#f5b642]">
                      {pendingOrder.stopPrice} {market.quoteAsset}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#848e9c]">Stop-Limit</span>
                    <span className="font-numeric text-white">
                      {pendingOrder.stopLimitPrice} {market.quoteAsset}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#848e9c]">Quantity</span>
                    <span className="font-numeric text-white">
                      {pendingOrder.quantity} {market.baseAsset}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  {pendingOrder.callbackRate && (
                    <div className="flex justify-between">
                      <span className="text-[#848e9c]">Callback Rate</span>
                      <span className="font-numeric text-[#f5b642]">{pendingOrder.callbackRate}%</span>
                    </div>
                  )}
                  {pendingOrder.activationPrice && (
                    <div className="flex justify-between">
                      <span className="text-[#848e9c]">Activation Price</span>
                      <span className="font-numeric text-white">
                        {pendingOrder.activationPrice} {market.quoteAsset}
                      </span>
                    </div>
                  )}
                  {pendingOrder.stopPrice && (
                    <div className="flex justify-between">
                      <span className="text-[#848e9c]">Stop Price</span>
                      <span className="font-numeric text-[#f5b642]">
                        {pendingOrder.stopPrice} {market.quoteAsset}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-[#848e9c]">Price</span>
                    <span className="font-numeric text-white">
                      {pendingOrder.type === 'MARKET' || pendingOrder.type === 'TRAILING_STOP'
                        ? pendingOrder.price
                          ? `${pendingOrder.price} ${market.quoteAsset}`
                          : 'MARKET'
                        : `${pendingOrder.price} ${market.quoteAsset}`}
                    </span>
                  </div>
                  {pendingOrder.quantity && (
                    <div className="flex justify-between">
                      <span className="text-[#848e9c]">Quantity</span>
                      <span className="font-numeric text-white">
                        {pendingOrder.quantity} {market.baseAsset}
                      </span>
                    </div>
                  )}
                  {pendingOrder.quoteAmount && (
                    <div className="flex justify-between">
                      <span className="text-[#848e9c]">Budget</span>
                      <span className="font-numeric text-white">
                        {pendingOrder.quoteAmount} {market.quoteAsset}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-[#848e9c] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(e) => setDontAskAgain(e.target.checked)}
                className="accent-[#f5b642]"
              />
              <span>{t('order.dontAskAgain')}</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => setPendingOrder(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant={pendingOrder.side === 'BUY' ? 'buy' : 'sell'}
                size="sm"
                isLoading={placeOrder.isPending || placeOcoOrder.isPending}
                onClick={() => { void handleConfirmPending(); }}
              >
                {t('common.confirm')} {pendingOrder.side}
              </Button>
            </div>
        </Modal>
      )}
    </div>
  );
}
