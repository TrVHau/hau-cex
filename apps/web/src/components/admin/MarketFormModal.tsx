import type { FormEvent } from 'react';
import { Button, Input, Modal } from '../ui';
import { useI18n } from '../../lib/i18nContext';

export interface MarketFormState {
  mode: 'create' | 'edit';
  marketId?: string;
  symbol?: string;
  baseAssetSymbol: string;
  quoteAssetSymbol: string;
  pricePrecision: string;
  quantityPrecision: string;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional: string;
  makerFeeRate: string;
  takerFeeRate: string;
}

interface MarketFormModalProps {
  formState: MarketFormState;
  isSubmitting: boolean;
  onChange: (next: MarketFormState) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function MarketFormModal({
  formState,
  isSubmitting,
  onChange,
  onClose,
  onSubmit,
}: MarketFormModalProps) {
  const { t } = useI18n();

  return (
    <Modal
      onClose={onClose}
      title={
        formState.mode === 'create'
          ? t('admin.mktModalCreateTitle')
          : t('admin.mktModalEditTitle', { symbol: formState.symbol ?? '' })
      }
      maxWidthClassName="max-w-md"
      panelClassName="bg-[#14171d] border border-[#2b3240] rounded-xl"
    >
      <form onSubmit={onSubmit} className="space-y-3">
        {formState.mode === 'create' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="BASE ASSET"
                value={formState.baseAssetSymbol}
                required
                placeholder="ETH"
                onChange={(e) => onChange({ ...formState, baseAssetSymbol: e.target.value })}
              />
              <Input
                label="QUOTE ASSET"
                value={formState.quoteAssetSymbol}
                required
                placeholder="USDT"
                onChange={(e) => onChange({ ...formState, quoteAssetSymbol: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="TICK SIZE"
                type="number"
                step="any"
                min="0"
                value={formState.tickSize}
                required
                onChange={(e) => onChange({ ...formState, tickSize: e.target.value })}
              />
              <Input
                label="STEP SIZE"
                type="number"
                step="any"
                min="0"
                value={formState.stepSize}
                required
                onChange={(e) => onChange({ ...formState, stepSize: e.target.value })}
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Input
            label="PRICE PRECISION"
            type="number"
            min="0"
            max="18"
            value={formState.pricePrecision}
            required
            onChange={(e) => onChange({ ...formState, pricePrecision: e.target.value })}
          />
          <Input
            label="QTY PRECISION"
            type="number"
            min="0"
            max="18"
            value={formState.quantityPrecision}
            required
            onChange={(e) => onChange({ ...formState, quantityPrecision: e.target.value })}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Input
            label="MIN QUANTITY"
            type="number"
            step="any"
            min="0"
            value={formState.minQuantity}
            required
            onChange={(e) => onChange({ ...formState, minQuantity: e.target.value })}
          />
          <Input
            label="MIN NOTIONAL ($)"
            type="number"
            step="any"
            min="0"
            value={formState.minNotional}
            required
            onChange={(e) => onChange({ ...formState, minNotional: e.target.value })}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t('admin.mktMakerFeeLabel')}
            type="number"
            step="any"
            min="0"
            max="0.1"
            value={formState.makerFeeRate}
            required
            onChange={(e) => onChange({ ...formState, makerFeeRate: e.target.value })}
          />
          <Input
            label={t('admin.mktTakerFeeLabel')}
            type="number"
            step="any"
            min="0"
            max="0.1"
            value={formState.takerFeeRate}
            required
            onChange={(e) => onChange({ ...formState, takerFeeRate: e.target.value })}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={isSubmitting}>
            {formState.mode === 'create' ? t('admin.mktSubmitCreate') : t('admin.saveChanges')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
