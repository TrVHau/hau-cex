import type { FormEvent } from 'react';
import { Button, Input, Modal } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import type { Order } from '../../types';

export interface AmendOrderDraft {
  order: Order;
  price: string;
  quantity: string;
  error: string | null;
}

interface AmendOrderModalProps {
  draft: AmendOrderDraft;
  isPending: boolean;
  onChange: (next: AmendOrderDraft) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function AmendOrderModal({
  draft,
  isPending,
  onChange,
  onClose,
  onSubmit,
}: AmendOrderModalProps) {
  const { t } = useI18n();

  return (
    <Modal
      onClose={onClose}
      maxWidthClassName="max-w-xs"
      panelClassName="bg-[#14171d] border border-[#2b3240] rounded-xl"
      backdropClassName="bg-black/70"
      bodyClassName="p-4"
    >
      <form onSubmit={onSubmit} className="space-y-3">
        <div className="text-sm font-bold text-white">
          {t('order.amendTitle', {
            symbol: draft.order.symbol,
            side: draft.order.side,
          })}
        </div>
        {draft.error && (
          <div className="p-2 rounded bg-[#f6465d]/10 border border-[#f6465d]/30 text-[#f6465d] text-xs">
            {draft.error}
          </div>
        )}
        <Input
          label={t('order.priceLabel')}
          type="number"
          step="any"
          min="0"
          value={draft.price}
          onChange={(e) => onChange({ ...draft, price: e.target.value, error: null })}
        />
        <Input
          label={t('order.amountLabel')}
          type="number"
          step="any"
          min="0"
          value={draft.quantity}
          onChange={(e) => onChange({ ...draft, quantity: e.target.value, error: null })}
        />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="xs" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="xs" isLoading={isPending}>
            {t('order.saveAmend')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
