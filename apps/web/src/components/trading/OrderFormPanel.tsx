import { useState, type FormEvent } from 'react';
import type { Market, TimeInForce, WalletBalance } from '../../types';
import { OrderSideForm } from './OrderSideForm';
import { OrderTypeToolbar } from './OrderTypeToolbar';
import { OrderConfirmModal } from './OrderConfirmModal';
import { usePlaceOcoOrder, usePlaceOrder } from '../../hooks/useApi';
import { usePreferences, useUpdatePreferences } from '../../hooks/useAuth';
import { parseApiError } from '../../lib/utils';
import {
  buildOrderSubmissionPayload,
  computeOrderPercentField,
  estimateBuyTotal,
  estimateSellTotal,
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
  const { data: preferences } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const placeOrder = usePlaceOrder();
  const placeOcoOrder = usePlaceOcoOrder();

  const [orderType, setOrderType] = useState<OrderFormOrderType>('LIMIT');
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('GTC');
  const [marketBuyMode, setMarketBuyMode] = useState<'QUOTE' | 'BASE'>('QUOTE');

  const [prevSymbol, setPrevSymbol] = useState(market.symbol);
  const [prevSelectedSeq, setPrevSelectedSeq] = useState(selectedPrice?.seq ?? 0);

  const [buyPrice, setBuyPrice] = useState(market.lastPrice ?? '');
  const [buyStopPrice, setBuyStopPrice] = useState(market.lastPrice ?? '');
  const [buyOcoStopLimitPrice, setBuyOcoStopLimitPrice] = useState(market.lastPrice ?? '');
  const [buyCallbackRate, setBuyCallbackRate] = useState('1.5');
  const [buyActivationPrice, setBuyActivationPrice] = useState('');
  const [buyQty, setBuyQty] = useState('');
  const [buyQuoteAmount, setBuyQuoteAmount] = useState('');

  const [sellPrice, setSellPrice] = useState(market.lastPrice ?? '');
  const [sellStopPrice, setSellStopPrice] = useState(market.lastPrice ?? '');
  const [sellOcoStopLimitPrice, setSellOcoStopLimitPrice] = useState(market.lastPrice ?? '');
  const [sellCallbackRate, setSellCallbackRate] = useState('1.5');
  const [sellActivationPrice, setSellActivationPrice] = useState('');
  const [sellQty, setSellQty] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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
    const res = computeOrderPercentField({
      side,
      pct,
      orderType,
      marketBuyMode,
      availBase,
      availQuote,
      basePrecision: market.basePrecision,
      quotePrecision: market.quotePrecision,
      qtyStep,
      buyPrice,
      buyOcoStopLimitPrice,
      lastPrice: market.lastPrice,
      bestAsk: market.bestAsk,
    });
    if (!res) return;
    if (res.field === 'sellQty') setSellQty(res.value);
    else if (res.field === 'buyQuoteAmount') setBuyQuoteAmount(res.value);
    else setBuyQty(res.value);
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
      <OrderTypeToolbar
        orderType={orderType}
        timeInForce={timeInForce}
        onSelectOrderType={(type) => {
          setOrderType(type);
          if (type === 'OCO' && (timeInForce === 'IOC' || timeInForce === 'FOK')) {
            setTimeInForce('GTC');
          }
          setErrorMsg(null);
          setSuccessMsg(null);
        }}
        onSelectTif={setTimeInForce}
      />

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

      {pendingOrder && (
        <OrderConfirmModal
          pendingOrder={pendingOrder}
          baseAsset={market.baseAsset}
          quoteAsset={market.quoteAsset}
          dontAskAgain={dontAskAgain}
          onChangeDontAskAgain={setDontAskAgain}
          isSubmitting={placeOrder.isPending || placeOcoOrder.isPending}
          onClose={() => setPendingOrder(null)}
          onConfirm={() => { void handleConfirmPending(); }}
        />
      )}
    </div>
  );
}
