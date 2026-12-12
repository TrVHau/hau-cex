import type { FormEvent } from 'react';
import type { Market } from '../../types';
import type { OrderFormOrderType } from '../../lib/realtimeOrderHelpers';
import { formatDecimal, formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import { Button, Input } from '../ui';

interface OrderSideFormProps {
  side: 'BUY' | 'SELL';
  market: Market;
  orderType: OrderFormOrderType;
  marketBuyMode: 'QUOTE' | 'BASE';
  onChangeMarketBuyMode?: (mode: 'QUOTE' | 'BASE') => void;
  availableBalance: string;
  price: string;
  onChangePrice: (value: string) => void;
  stopPrice: string;
  onChangeStopPrice: (value: string) => void;
  ocoStopLimitPrice: string;
  onChangeOcoStopLimitPrice: (value: string) => void;
  callbackRate: string;
  onChangeCallbackRate: (value: string) => void;
  activationPrice: string;
  onChangeActivationPrice: (value: string) => void;
  quantity: string;
  onChangeQuantity: (value: string) => void;
  quoteAmount?: string;
  onChangeQuoteAmount?: (value: string) => void;
  estimatedTotal: string | null;
  isSubmitting: boolean;
  onSelectPercent: (pct: number) => void;
  onSubmit: (e: FormEvent) => void;
}

export function OrderSideForm({
  side,
  market,
  orderType,
  marketBuyMode,
  onChangeMarketBuyMode,
  availableBalance,
  price,
  onChangePrice,
  stopPrice,
  onChangeStopPrice,
  ocoStopLimitPrice,
  onChangeOcoStopLimitPrice,
  callbackRate,
  onChangeCallbackRate,
  activationPrice,
  onChangeActivationPrice,
  quantity,
  onChangeQuantity,
  quoteAmount = '',
  onChangeQuoteAmount,
  estimatedTotal,
  isSubmitting,
  onSelectPercent,
  onSubmit,
}: OrderSideFormProps) {
  const { t } = useI18n();
  const isBuy = side === 'BUY';
  const isQuoteBudgetInput =
    isBuy && (orderType === 'TRAILING_STOP' || (orderType === 'MARKET' && marketBuyMode === 'QUOTE'));
  const availAsset = isBuy ? market.quoteAsset : market.baseAsset;
  const availPrecision = isBuy ? market.quotePrecision : market.basePrecision;
  const marketBestPrice = isBuy ? market.bestAsk : market.bestBid;

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#848e9c]">{t('order.available')}</span>
        <span className="text-[#eaecef] font-numeric font-medium">
          {formatDecimal(availableBalance, availPrecision)} {availAsset}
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
            value={callbackRate}
            onChange={(e) => onChangeCallbackRate(e.target.value)}
            suffix="%"
          />
          <Input
            label={t('order.activationPriceLabel')}
            type="number"
            step="any"
            min="0"
            placeholder={t('order.immediatePlaceholder')}
            value={activationPrice}
            onChange={(e) => onChangeActivationPrice(e.target.value)}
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
            value={price}
            onChange={(e) => onChangePrice(e.target.value)}
            suffix={market.quoteAsset}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              label={t('order.stopTriggerLabel')}
              type="number"
              step="any"
              min="0"
              value={stopPrice}
              onChange={(e) => onChangeStopPrice(e.target.value)}
              suffix={market.quoteAsset}
            />
            <Input
              label={t('order.stopLimitPriceLabel')}
              type="number"
              step="any"
              min="0"
              value={ocoStopLimitPrice}
              onChange={(e) => onChangeOcoStopLimitPrice(e.target.value)}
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
              value={stopPrice}
              onChange={(e) => onChangeStopPrice(e.target.value)}
              suffix={market.quoteAsset}
            />
          )}
          <Input
            label={orderType === 'STOP_LIMIT' ? t('order.limitPriceLabel') : t('order.priceLabel')}
            type="number"
            step="any"
            min="0"
            value={price}
            onChange={(e) => onChangePrice(e.target.value)}
            suffix={market.quoteAsset}
          />
        </div>
      ) : (
        <div className={isBuy ? 'space-y-2' : ''}>
          <div className="px-3 py-2 rounded-lg bg-[#0e1116] border border-[#232933] text-xs text-[#848e9c] flex items-center justify-between gap-2">
            <span>{t('order.priceLabel')}</span>
            <span className="text-[#eaecef] font-medium font-numeric text-right truncate">
              {t('order.marketBest')} (
              {marketBestPrice
                ? `${formatPrice(marketBestPrice, market.tickSize)} ${market.quoteAsset}`
                : t('order.market')}
              )
            </span>
          </div>
          {isBuy && onChangeMarketBuyMode && (
            <div className="flex items-center justify-between text-[11px] bg-[#0b0e11] p-1 rounded border border-[#232933]">
              <button
                type="button"
                onClick={() => onChangeMarketBuyMode('QUOTE')}
                className={`flex-1 py-1 rounded font-semibold cursor-pointer ${
                  marketBuyMode === 'QUOTE' ? 'bg-[#1e232d] text-[#f5b642]' : 'text-[#848e9c]'
                }`}
              >
                {t('order.totalTab', { asset: market.quoteAsset })}
              </button>
              <button
                type="button"
                onClick={() => onChangeMarketBuyMode('BASE')}
                className={`flex-1 py-1 rounded font-semibold cursor-pointer ${
                  marketBuyMode === 'BASE' ? 'bg-[#1e232d] text-[#f5b642]' : 'text-[#848e9c]'
                }`}
              >
                {t('order.amountTab', { asset: market.baseAsset })}
              </button>
            </div>
          )}
        </div>
      )}

      {isQuoteBudgetInput ? (
        <Input
          label={t('order.budgetLabel', { asset: market.quoteAsset })}
          type="number"
          step="any"
          min="0"
          value={quoteAmount}
          onChange={(e) => onChangeQuoteAmount?.(e.target.value)}
          suffix={market.quoteAsset}
        />
      ) : (
        <Input
          label={t('order.amountLabel')}
          type="number"
          step="any"
          min="0"
          value={quantity}
          onChange={(e) => onChangeQuantity(e.target.value)}
          suffix={market.baseAsset}
        />
      )}

      {estimatedTotal && (
        <div className="flex items-center justify-between text-[11px] text-[#848e9c]">
          <span>{t('order.estTotal')}</span>
          <span className="font-numeric text-[#eaecef]">
            ~{estimatedTotal} {market.quoteAsset}
          </span>
        </div>
      )}

      <div className="grid grid-cols-4 gap-1.5 pt-1">
        {[25, 50, 75, 100].map((pct) => (
          <button
            key={pct}
            type="button"
            onClick={() => onSelectPercent(pct)}
            className="py-1 text-[11px] font-medium bg-[#1e232d] hover:bg-[#282f3c] text-[#848e9c] hover:text-white rounded border border-[#2b3240] transition-colors cursor-pointer"
          >
            {pct}%
          </button>
        ))}
      </div>

      <Button
        type="submit"
        variant={isBuy ? 'buy' : 'sell'}
        size="md"
        isLoading={isSubmitting}
        className="w-full mt-2 font-bold tracking-wide"
      >
        {t(isBuy ? 'order.buyBtn' : 'order.sellBtn', { asset: market.baseAsset })}
      </Button>
    </form>
  );
}
