import { useState, type FormEvent } from 'react';
import Decimal from 'decimal.js';
import { ShieldCheck } from 'lucide-react';
import type {
  Market,
  PlaceOcoOrderRequest,
  PlaceOrderRequest,
  TimeInForce,
  WalletBalance,
} from '../../types';
import { Button, Input } from '../ui';
import { usePlaceOcoOrder, usePlaceOrder } from '../../hooks/useApi';
import { usePreferences, useUpdatePreferences } from '../../hooks/useAuth';
import { useI18n } from '../../lib/i18nContext';
import { formatDecimal, formatPrice, parseApiError } from '../../lib/utils';
import {
  computeBuyOcoRefPrice,
  estimateBuyTotal,
  estimateSellTotal,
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

function floorStep(val: Decimal, step: string): Decimal {
  try {
    const s = new Decimal(step || '0.0001');
    if (s.lte(0)) return val;
    return val.div(s).floor().mul(s);
  } catch {
    return val;
  }
}

export function OrderFormPanel({ market, balances, selectedPrice }: Props) {
  const { t } = useI18n();
  const { data: preferences } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const placeOrder = usePlaceOrder();
  const placeOcoOrder = usePlaceOcoOrder();

  const [orderType, setOrderType] = useState<
    'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO'
  >('LIMIT');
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
  const [pendingOrder, setPendingOrder] = useState<
    | ({ kind: 'SINGLE' } & PlaceOrderRequest)
    | ({ kind: 'OCO' } & PlaceOcoOrderRequest)
    | null
  >(null);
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

  const handleBuyPercent = (pct: number) => {
    try {
      const avail = new Decimal(availQuote);
      if (avail.lte(0)) return;
      const ratio = new Decimal(pct).div(100);
      if (
        orderType === 'TRAILING_STOP' ||
        (orderType === 'MARKET' && marketBuyMode === 'QUOTE')
      ) {
        const quoteDec = avail.mul(ratio).toDecimalPlaces(market.quotePrecision, Decimal.ROUND_DOWN);
        setBuyQuoteAmount(quoteDec.toFixed());
        return;
      }
      let refPrice: Decimal;
      if (orderType === 'OCO') {
        refPrice = computeBuyOcoRefPrice(buyPrice || market.lastPrice || '0', buyOcoStopLimitPrice);
      } else {
        refPrice = new Decimal(
          orderType !== 'MARKET'
            ? buyPrice || market.lastPrice || '0'
            : market.bestAsk || market.lastPrice || '0',
        );
      }
      if (refPrice.lte(0)) return;
      const rawQty = avail.mul(ratio).div(refPrice);
      const stepped = floorStep(rawQty, market.stepSize ?? market.minOrderQty);
      setBuyQty(stepped.toFixed(market.basePrecision));
    } catch {
      // ignore
    }
  };

  const handleSellPercent = (pct: number) => {
    try {
      const avail = new Decimal(availBase);
      if (avail.lte(0)) return;
      const rawQty = avail.mul(pct).div(100);
      const stepped = floorStep(rawQty, market.stepSize ?? market.minOrderQty);
      setSellQty(stepped.toFixed(market.basePrecision));
    } catch {
      // ignore
    }
  };

  const executeOrder = async (
    payload:
      | ({ kind: 'SINGLE' } & PlaceOrderRequest)
      | ({ kind: 'OCO' } & PlaceOcoOrderRequest),
  ) => {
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

  const submitOrConfirm = async (
    payload:
      | ({ kind: 'SINGLE' } & PlaceOrderRequest)
      | ({ kind: 'OCO' } & PlaceOcoOrderRequest),
  ) => {
    if (confirmRequired) {
      setDontAskAgain(false);
      setPendingOrder(payload);
      return;
    }
    await executeOrder(payload);
  };

  const handleBuySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (orderType === 'OCO') {
      if (!buyPrice || !buyStopPrice || !buyOcoStopLimitPrice || !buyQty) {
        setErrorMsg(
          'Please enter limit price, stop price, stop-limit price, and quantity.',
        );
        return;
      }
      await submitOrConfirm({
        kind: 'OCO',
        symbol: market.symbol,
        side: 'BUY',
        quantity: buyQty.trim(),
        limitPrice: buyPrice.trim(),
        stopPrice: buyStopPrice.trim(),
        stopLimitPrice: buyOcoStopLimitPrice.trim(),
        timeInForce: timeInForce === 'POST_ONLY' ? 'POST_ONLY' : 'GTC',
      });
      return;
    }

    if (orderType === 'TRAILING_STOP') {
      if (!buyCallbackRate || !buyQuoteAmount || Number(buyQuoteAmount) <= 0) {
        setErrorMsg(
          `Please enter callback rate (%) and ${market.quoteAsset} budget.`,
        );
        return;
      }
      await submitOrConfirm({
        kind: 'SINGLE',
        symbol: market.symbol,
        side: 'BUY',
        type: 'TRAILING_STOP',
        callbackRate: buyCallbackRate.trim(),
        ...(buyActivationPrice.trim()
          ? { activationPrice: buyActivationPrice.trim() }
          : {}),
        quoteAmount: buyQuoteAmount.trim(),
      });
      return;
    }

    if (orderType === 'LIMIT' || orderType === 'STOP_LIMIT') {
      if (!buyPrice || !buyQty || (orderType === 'STOP_LIMIT' && !buyStopPrice)) {
        setErrorMsg(
          orderType === 'STOP_LIMIT'
            ? 'Please enter stop price, limit price, and quantity.'
            : 'Please enter price and quantity.',
        );
        return;
      }
      await submitOrConfirm({
        kind: 'SINGLE',
        symbol: market.symbol,
        side: 'BUY',
        type: orderType,
        timeInForce,
        price: buyPrice.trim(),
        ...(orderType === 'STOP_LIMIT' ? { stopPrice: buyStopPrice.trim() } : {}),
        quantity: buyQty.trim(),
      });
      return;
    }

    if (marketBuyMode === 'QUOTE') {
      if (!buyQuoteAmount || Number(buyQuoteAmount) <= 0) {
        setErrorMsg(`Please enter total ${market.quoteAsset} budget.`);
        return;
      }
      await submitOrConfirm({
        kind: 'SINGLE',
        symbol: market.symbol,
        side: 'BUY',
        type: 'MARKET',
        quoteAmount: buyQuoteAmount.trim(),
      });
      return;
    }

    if (!buyQty || Number(buyQty) <= 0) {
      setErrorMsg(`Please enter ${market.baseAsset} quantity.`);
      return;
    }
    await submitOrConfirm({
      kind: 'SINGLE',
      symbol: market.symbol,
      side: 'BUY',
      type: 'MARKET',
      quantity: buyQty.trim(),
    });
  };

  const handleSellSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (orderType === 'OCO') {
      if (!sellPrice || !sellStopPrice || !sellOcoStopLimitPrice || !sellQty) {
        setErrorMsg(
          'Please enter limit price, stop price, stop-limit price, and quantity.',
        );
        return;
      }
      await submitOrConfirm({
        kind: 'OCO',
        symbol: market.symbol,
        side: 'SELL',
        quantity: sellQty.trim(),
        limitPrice: sellPrice.trim(),
        stopPrice: sellStopPrice.trim(),
        stopLimitPrice: sellOcoStopLimitPrice.trim(),
        timeInForce: timeInForce === 'POST_ONLY' ? 'POST_ONLY' : 'GTC',
      });
      return;
    }

    if (orderType === 'TRAILING_STOP') {
      if (!sellCallbackRate || !sellQty || Number(sellQty) <= 0) {
        setErrorMsg(
          `Please enter callback rate (%) and ${market.baseAsset} quantity.`,
        );
        return;
      }
      await submitOrConfirm({
        kind: 'SINGLE',
        symbol: market.symbol,
        side: 'SELL',
        type: 'TRAILING_STOP',
        callbackRate: sellCallbackRate.trim(),
        ...(sellActivationPrice.trim()
          ? { activationPrice: sellActivationPrice.trim() }
          : {}),
        quantity: sellQty.trim(),
      });
      return;
    }

    if (orderType === 'LIMIT' || orderType === 'STOP_LIMIT') {
      if (!sellPrice || !sellQty || (orderType === 'STOP_LIMIT' && !sellStopPrice)) {
        setErrorMsg(
          orderType === 'STOP_LIMIT'
            ? 'Please enter stop price, limit price, and quantity.'
            : 'Please enter price and quantity.',
        );
        return;
      }
      await submitOrConfirm({
        kind: 'SINGLE',
        symbol: market.symbol,
        side: 'SELL',
        type: orderType,
        timeInForce,
        price: sellPrice.trim(),
        ...(orderType === 'STOP_LIMIT' ? { stopPrice: sellStopPrice.trim() } : {}),
        quantity: sellQty.trim(),
      });
      return;
    }

    if (!sellQty || Number(sellQty) <= 0) {
      setErrorMsg(`Please enter ${market.baseAsset} quantity.`);
      return;
    }
    await submitOrConfirm({
      kind: 'SINGLE',
      symbol: market.symbol,
      side: 'SELL',
      type: 'MARKET',
      quantity: sellQty.trim(),
    });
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
        {/* BUY COLUMN */}
        <form onSubmit={(e) => { void handleBuySubmit(e); }} className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#848e9c]">{t('order.available')}</span>
            <span className="text-[#eaecef] font-numeric font-medium">
              {formatDecimal(availQuote, market.quotePrecision)} {market.quoteAsset}
            </span>
          </div>

          {orderType === 'TRAILING_STOP' ? (
            <div className="space-y-3">
              <Input
                label={t('order.callbackRateLabel')}
                type="number"
                step="0.1"
                min="0.1"
                max="20"
                value={buyCallbackRate}
                onChange={(e) => setBuyCallbackRate(e.target.value)}
                suffix="%"
              />
              <Input
                label={t('order.activationPriceLabel')}
                type="number"
                step="any"
                min="0"
                placeholder={t('order.immediatePlaceholder')}
                value={buyActivationPrice}
                onChange={(e) => setBuyActivationPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
            </div>
          ) : orderType === 'OCO' ? (
            <div className="space-y-3">
              <Input
                label={t('order.limitPriceLabel')}
                type="number"
                step="any"
                min="0"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label={t('order.stopTriggerLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={buyStopPrice}
                  onChange={(e) => setBuyStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
                <Input
                  label={t('order.stopLimitPriceLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={buyOcoStopLimitPrice}
                  onChange={(e) => setBuyOcoStopLimitPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              </div>
            </div>
          ) : orderType !== 'MARKET' ? (
            <div className="space-y-3">
              {orderType === 'STOP_LIMIT' && (
                <Input
                  label={t('order.stopPriceLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={buyStopPrice}
                  onChange={(e) => setBuyStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              )}
              <Input
                label={orderType === 'STOP_LIMIT' ? t('order.limitPriceLabel') : t('order.priceLabel')}
                type="number"
                step="any"
                min="0"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="px-3 py-2 rounded-lg bg-[#0e1116] border border-[#232933] text-xs text-[#848e9c] flex items-center justify-between gap-2">
                <span>{t('order.priceLabel')}</span>
                <span className="text-[#eaecef] font-medium font-numeric text-right truncate">
                  {t('order.marketBest')} ({market.bestAsk ? `${formatPrice(market.bestAsk, market.tickSize)} ${market.quoteAsset}` : t('order.market')})
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] bg-[#0b0e11] p-1 rounded border border-[#232933]">
                <button
                  type="button"
                  onClick={() => setMarketBuyMode('QUOTE')}
                  className={`flex-1 py-1 rounded font-semibold cursor-pointer ${
                    marketBuyMode === 'QUOTE' ? 'bg-[#1e232d] text-[#f5b642]' : 'text-[#848e9c]'
                  }`}
                >
                  {t('order.totalTab', { asset: market.quoteAsset })}
                </button>
                <button
                  type="button"
                  onClick={() => setMarketBuyMode('BASE')}
                  className={`flex-1 py-1 rounded font-semibold cursor-pointer ${
                    marketBuyMode === 'BASE' ? 'bg-[#1e232d] text-[#f5b642]' : 'text-[#848e9c]'
                  }`}
                >
                  {t('order.amountTab', { asset: market.baseAsset })}
                </button>
              </div>
            </div>
          )}

          {orderType === 'TRAILING_STOP' ||
          (orderType === 'MARKET' && marketBuyMode === 'QUOTE') ? (
            <Input
              label={t('order.budgetLabel', { asset: market.quoteAsset })}
              type="number"
              step="any"
              min="0"
              value={buyQuoteAmount}
              onChange={(e) => setBuyQuoteAmount(e.target.value)}
              suffix={market.quoteAsset}
            />
          ) : (
            <Input
              label={t('order.amountLabel')}
              type="number"
              step="any"
              min="0"
              value={buyQty}
              onChange={(e) => setBuyQty(e.target.value)}
              suffix={market.baseAsset}
            />
          )}

          {buyLimitTotal && (
            <div className="flex items-center justify-between text-[11px] text-[#848e9c]">
              <span>{t('order.estTotal')}</span>
              <span className="font-numeric text-[#eaecef]">
                ~{buyLimitTotal} {market.quoteAsset}
              </span>
            </div>
          )}

          {/* 25% 50% 75% 100% buttons */}
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleBuyPercent(pct)}
                className="py-1 text-[11px] font-medium bg-[#1e232d] hover:bg-[#282f3c] text-[#848e9c] hover:text-white rounded border border-[#2b3240] transition-colors cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>

          <Button
            type="submit"
            variant="buy"
            size="md"
            isLoading={placeOrder.isPending || placeOcoOrder.isPending}
            className="w-full mt-2 font-bold tracking-wide"
          >
            {t('order.buyBtn', { asset: market.baseAsset })}
          </Button>
        </form>

        {/* SELL COLUMN */}
        <form onSubmit={(e) => { void handleSellSubmit(e); }} className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#848e9c]">{t('order.available')}</span>
            <span className="text-[#eaecef] font-numeric font-medium">
              {formatDecimal(availBase, market.basePrecision)} {market.baseAsset}
            </span>
          </div>

          {orderType === 'TRAILING_STOP' ? (
            <div className="space-y-3">
              <Input
                label={t('order.callbackRateLabel')}
                type="number"
                step="0.1"
                min="0.1"
                max="20"
                value={sellCallbackRate}
                onChange={(e) => setSellCallbackRate(e.target.value)}
                suffix="%"
              />
              <Input
                label={t('order.activationPriceLabel')}
                type="number"
                step="any"
                min="0"
                placeholder={t('order.immediatePlaceholder')}
                value={sellActivationPrice}
                onChange={(e) => setSellActivationPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
            </div>
          ) : orderType === 'OCO' ? (
            <div className="space-y-3">
              <Input
                label={t('order.limitPriceLabel')}
                type="number"
                step="any"
                min="0"
                value={sellPrice}
                onChange={(e) => setSellPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label={t('order.stopTriggerLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={sellStopPrice}
                  onChange={(e) => setSellStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
                <Input
                  label={t('order.stopLimitPriceLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={sellOcoStopLimitPrice}
                  onChange={(e) => setSellOcoStopLimitPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              </div>
            </div>
          ) : orderType !== 'MARKET' ? (
            <div className="space-y-3">
              {orderType === 'STOP_LIMIT' && (
                <Input
                  label={t('order.stopPriceLabel')}
                  type="number"
                  step="any"
                  min="0"
                  value={sellStopPrice}
                  onChange={(e) => setSellStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              )}
              <Input
                label={orderType === 'STOP_LIMIT' ? t('order.limitPriceLabel') : t('order.priceLabel')}
                type="number"
                step="any"
                min="0"
                value={sellPrice}
                onChange={(e) => setSellPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
            </div>
          ) : (
            <div className="px-3 py-2 rounded-lg bg-[#0e1116] border border-[#232933] text-xs text-[#848e9c] flex items-center justify-between gap-2">
              <span>{t('order.priceLabel')}</span>
              <span className="text-[#eaecef] font-medium font-numeric text-right truncate">
                {t('order.marketBest')} ({market.bestBid ? `${formatPrice(market.bestBid, market.tickSize)} ${market.quoteAsset}` : t('order.market')})
              </span>
            </div>
          )}

          <Input
            label={t('order.amountLabel')}
            type="number"
            step="any"
            min="0"
            value={sellQty}
            onChange={(e) => setSellQty(e.target.value)}
            suffix={market.baseAsset}
          />

          {sellEstimatedTotal && (
            <div className="flex items-center justify-between text-[11px] text-[#848e9c]">
              <span>{t('order.estTotal')}</span>
              <span className="font-numeric text-[#eaecef]">
                ~{sellEstimatedTotal} {market.quoteAsset}
              </span>
            </div>
          )}

          {/* 25% 50% 75% 100% buttons */}
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleSellPercent(pct)}
                className="py-1 text-[11px] font-medium bg-[#1e232d] hover:bg-[#282f3c] text-[#848e9c] hover:text-white rounded border border-[#2b3240] transition-colors cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>

          <Button
            type="submit"
            variant="sell"
            size="md"
            isLoading={placeOrder.isPending || placeOcoOrder.isPending}
            className="w-full mt-2 font-bold tracking-wide"
          >
            {t('order.sellBtn', { asset: market.baseAsset })}
          </Button>
        </form>
      </div>

      {/* Confirmation Modal (UserPreference.confirmOrder) */}
      {pendingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-[#14171d] border border-[#2b3240] rounded-xl p-5 space-y-4 shadow-2xl">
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
          </div>
        </div>
      )}
    </div>
  );
}
