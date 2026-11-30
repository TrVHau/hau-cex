import { useState, type FormEvent } from 'react';
import Decimal from 'decimal.js';
import { ShieldCheck } from 'lucide-react';
import type { Market, PlaceOrderRequest, TimeInForce, WalletBalance } from '../../types';
import { Button, Input } from '../ui';
import { usePlaceOrder } from '../../hooks/useApi';
import { usePreferences, useUpdatePreferences } from '../../hooks/useAuth';
import { useI18n } from '../../lib/i18nContext';
import { formatDecimal, parseApiError } from '../../lib/utils';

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

  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET' | 'STOP_LIMIT'>('LIMIT');
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('GTC');
  const [marketBuyMode, setMarketBuyMode] = useState<'QUOTE' | 'BASE'>('QUOTE');

  // Buy / Sell price synced smoothly without useEffect cascading renders
  const [prevSymbol, setPrevSymbol] = useState(market.symbol);
  const [prevSelectedSeq, setPrevSelectedSeq] = useState(selectedPrice?.seq ?? 0);

  // Buy form state
  const [buyPrice, setBuyPrice] = useState(market.lastPrice ?? '60000');
  const [buyStopPrice, setBuyStopPrice] = useState(market.lastPrice ?? '60000');
  const [buyQty, setBuyQty] = useState('');
  const [buyQuoteAmount, setBuyQuoteAmount] = useState('');

  // Sell form state
  const [sellPrice, setSellPrice] = useState(market.lastPrice ?? '60000');
  const [sellStopPrice, setSellStopPrice] = useState(market.lastPrice ?? '60000');
  const [sellQty, setSellQty] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Confirm modal state (UserPreference.confirmOrder)
  const [pendingOrder, setPendingOrder] = useState<PlaceOrderRequest | null>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);

  const confirmRequired = preferences?.confirmOrder ?? true;

  if (market.symbol !== prevSymbol) {
    setPrevSymbol(market.symbol);
    if (market.lastPrice) {
      setBuyPrice(market.lastPrice);
      setBuyStopPrice(market.lastPrice);
      setSellPrice(market.lastPrice);
      setSellStopPrice(market.lastPrice);
    }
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
      if (orderType === 'MARKET' && marketBuyMode === 'QUOTE') {
        const quoteDec = avail.mul(ratio).toDecimalPlaces(market.quotePrecision, Decimal.ROUND_DOWN);
        setBuyQuoteAmount(quoteDec.toFixed());
        return;
      }
      const refPrice = new Decimal(
        orderType !== 'MARKET' ? buyPrice || market.lastPrice || '0' : market.bestAsk || market.lastPrice || '0',
      );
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

  const executeOrder = async (payload: PlaceOrderRequest) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await placeOrder.mutateAsync(payload);
      setSuccessMsg(
        payload.type === 'MARKET'
          ? `${payload.side} Market order submitted (${market.symbol})`
          : payload.type === 'STOP_LIMIT'
            ? `${payload.side} Stop-Limit order queued (${market.symbol})`
            : `${payload.side} Limit order placed (${market.symbol})`,
      );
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

  const submitOrConfirm = async (payload: PlaceOrderRequest) => {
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

  const buyLimitTotal = (() => {
    try {
      if (orderType !== 'MARKET' && buyPrice && buyQty) {
        return new Decimal(buyPrice).mul(new Decimal(buyQty)).toFixed(2);
      }
      if (orderType === 'MARKET' && marketBuyMode === 'BASE' && buyQty && (market.bestAsk || market.lastPrice)) {
        return new Decimal(buyQty).mul(new Decimal(market.bestAsk || market.lastPrice || '0')).toFixed(2);
      }
    } catch {
      // ignore
    }
    return null;
  })();

  const sellEstimatedTotal = (() => {
    try {
      if (orderType !== 'MARKET' && sellPrice && sellQty) {
        return new Decimal(sellPrice).mul(new Decimal(sellQty)).toFixed(2);
      }
      if (orderType === 'MARKET' && sellQty && (market.bestBid || market.lastPrice)) {
        return new Decimal(sellQty).mul(new Decimal(market.bestBid || market.lastPrice || '0')).toFixed(2);
      }
    } catch {
      // ignore
    }
    return null;
  })();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col gap-3 relative">
      {/* Order Type Tabs */}
      <div className="flex items-center justify-between border-b border-[#232933] pb-2.5">
        <div className="flex items-center gap-4 text-xs font-semibold">
          {(['LIMIT', 'MARKET', 'STOP_LIMIT'] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                setOrderType(type);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`pb-1 transition-colors cursor-pointer ${
                orderType === type
                  ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                  : 'text-[#848e9c] hover:text-[#eaecef]'
              }`}
            >
              {type === 'STOP_LIMIT' ? 'STOP-LIMIT' : type}
            </button>
          ))}
        </div>

        {orderType !== 'MARKET' ? (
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
        ) : (
          <span className="text-[11px] text-[#0ecb81]">Immediate Execution (IOC)</span>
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
            <span className="text-[#848e9c]">Available</span>
            <span className="text-[#eaecef] font-numeric font-medium">
              {formatDecimal(availQuote, market.quotePrecision)} {market.quoteAsset}
            </span>
          </div>

          {orderType !== 'MARKET' ? (
            <div className="space-y-3">
              {orderType === 'STOP_LIMIT' && (
                <Input
                  label="STOP PRICE"
                  type="number"
                  step="any"
                  min="0"
                  value={buyStopPrice}
                  onChange={(e) => setBuyStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              )}
              <Input
                label={orderType === 'STOP_LIMIT' ? 'LIMIT PRICE' : 'PRICE'}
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
              <div className="px-3 py-2 rounded-lg bg-[#0e1116] border border-[#232933] text-xs text-[#848e9c] flex items-center justify-between">
                <span>PRICE</span>
                <span className="text-[#eaecef] font-medium">
                  Market Best ({market.bestAsk ? `${market.bestAsk} ${market.quoteAsset}` : 'Market'})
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
                  Total ({market.quoteAsset})
                </button>
                <button
                  type="button"
                  onClick={() => setMarketBuyMode('BASE')}
                  className={`flex-1 py-1 rounded font-semibold cursor-pointer ${
                    marketBuyMode === 'BASE' ? 'bg-[#1e232d] text-[#f5b642]' : 'text-[#848e9c]'
                  }`}
                >
                  Amount ({market.baseAsset})
                </button>
              </div>
            </div>
          )}

          {orderType === 'MARKET' && marketBuyMode === 'QUOTE' ? (
            <Input
              label={`BUDGET (${market.quoteAsset})`}
              type="number"
              step="any"
              min="0"
              value={buyQuoteAmount}
              onChange={(e) => setBuyQuoteAmount(e.target.value)}
              suffix={market.quoteAsset}
            />
          ) : (
            <Input
              label="AMOUNT"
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
              <span>Est. Total</span>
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
            isLoading={placeOrder.isPending}
            className="w-full mt-2 font-bold tracking-wide"
          >
            BUY {market.baseAsset}
          </Button>
        </form>

        {/* SELL COLUMN */}
        <form onSubmit={(e) => { void handleSellSubmit(e); }} className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#848e9c]">Available</span>
            <span className="text-[#eaecef] font-numeric font-medium">
              {formatDecimal(availBase, market.basePrecision)} {market.baseAsset}
            </span>
          </div>

          {orderType !== 'MARKET' ? (
            <div className="space-y-3">
              {orderType === 'STOP_LIMIT' && (
                <Input
                  label="STOP PRICE"
                  type="number"
                  step="any"
                  min="0"
                  value={sellStopPrice}
                  onChange={(e) => setSellStopPrice(e.target.value)}
                  suffix={market.quoteAsset}
                />
              )}
              <Input
                label={orderType === 'STOP_LIMIT' ? 'LIMIT PRICE' : 'PRICE'}
                type="number"
                step="any"
                min="0"
                value={sellPrice}
                onChange={(e) => setSellPrice(e.target.value)}
                suffix={market.quoteAsset}
              />
            </div>
          ) : (
            <div className="px-3 py-2 rounded-lg bg-[#0e1116] border border-[#232933] text-xs text-[#848e9c] flex items-center justify-between">
              <span>PRICE</span>
              <span className="text-[#eaecef] font-medium">
                Market Best ({market.bestBid ? `${market.bestBid} ${market.quoteAsset}` : 'Market'})
              </span>
            </div>
          )}

          <Input
            label="AMOUNT"
            type="number"
            step="any"
            min="0"
            value={sellQty}
            onChange={(e) => setSellQty(e.target.value)}
            suffix={market.baseAsset}
          />

          {sellEstimatedTotal && (
            <div className="flex items-center justify-between text-[11px] text-[#848e9c]">
              <span>Est. Total</span>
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
            isLoading={placeOrder.isPending}
            className="w-full mt-2 font-bold tracking-wide"
          >
            SELL {market.baseAsset}
          </Button>
        </form>
      </div>

      {/* Confirmation Modal (UserPreference.confirmOrder) */}
      {pendingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm bg-[#14171d] border border-[#2b3240] rounded-xl p-5 space-y-4 shadow-2xl">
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
                  {pendingOrder.side} • {pendingOrder.type}
                  {pendingOrder.type !== 'MARKET' ? ` (${pendingOrder.timeInForce ?? 'GTC'})` : ''}
                </span>
              </div>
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
                  {pendingOrder.type === 'MARKET' ? 'MARKET' : `${pendingOrder.price} ${market.quoteAsset}`}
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
                isLoading={placeOrder.isPending}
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
