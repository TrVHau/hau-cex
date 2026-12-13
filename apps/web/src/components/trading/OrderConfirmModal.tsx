import { ShieldCheck } from 'lucide-react';
import { Button, Modal } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import type { OrderSubmissionPayload } from '../../lib/realtimeOrderHelpers';

interface OrderConfirmModalProps {
  pendingOrder: OrderSubmissionPayload;
  baseAsset: string;
  quoteAsset: string;
  dontAskAgain: boolean;
  onChangeDontAskAgain: (checked: boolean) => void;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function OrderConfirmModal({
  pendingOrder,
  baseAsset,
  quoteAsset,
  dontAskAgain,
  onChangeDontAskAgain,
  isSubmitting,
  onClose,
  onConfirm,
}: OrderConfirmModalProps) {
  const { t } = useI18n();

  return (
    <Modal
      onClose={onClose}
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
                {pendingOrder.limitPrice} {quoteAsset}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#848e9c]">Stop Trigger</span>
              <span className="font-numeric text-[#f5b642]">
                {pendingOrder.stopPrice} {quoteAsset}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#848e9c]">Stop-Limit</span>
              <span className="font-numeric text-white">
                {pendingOrder.stopLimitPrice} {quoteAsset}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#848e9c]">Quantity</span>
              <span className="font-numeric text-white">
                {pendingOrder.quantity} {baseAsset}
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
                  {pendingOrder.activationPrice} {quoteAsset}
                </span>
              </div>
            )}
            {pendingOrder.stopPrice && (
              <div className="flex justify-between">
                <span className="text-[#848e9c]">Stop Price</span>
                <span className="font-numeric text-[#f5b642]">
                  {pendingOrder.stopPrice} {quoteAsset}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#848e9c]">Price</span>
              <span className="font-numeric text-white">
                {pendingOrder.type === 'MARKET' || pendingOrder.type === 'TRAILING_STOP'
                  ? pendingOrder.price
                    ? `${pendingOrder.price} ${quoteAsset}`
                    : 'MARKET'
                  : `${pendingOrder.price} ${quoteAsset}`}
              </span>
            </div>
            {pendingOrder.quantity && (
              <div className="flex justify-between">
                <span className="text-[#848e9c]">Quantity</span>
                <span className="font-numeric text-white">
                  {pendingOrder.quantity} {baseAsset}
                </span>
              </div>
            )}
            {pendingOrder.quoteAmount && (
              <div className="flex justify-between">
                <span className="text-[#848e9c]">Budget</span>
                <span className="font-numeric text-white">
                  {pendingOrder.quoteAmount} {quoteAsset}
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
          onChange={(e) => onChangeDontAskAgain(e.target.checked)}
          className="accent-[#f5b642]"
        />
        <span>{t('order.dontAskAgain')}</span>
      </label>

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="outline" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          variant={pendingOrder.side === 'BUY' ? 'buy' : 'sell'}
          size="sm"
          isLoading={isSubmitting}
          onClick={onConfirm}
        >
          {t('common.confirm')} {pendingOrder.side}
        </Button>
      </div>
    </Modal>
  );
}
