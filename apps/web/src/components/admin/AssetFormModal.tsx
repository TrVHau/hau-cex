import type { FormEvent } from 'react';
import { Button, Input, Modal } from '../ui';
import { useI18n } from '../../lib/i18nContext';

export interface AssetFormState {
  mode: 'create' | 'edit';
  assetId?: string;
  symbol: string;
  name: string;
  decimals: string;
  contractAddress: string;
  withdrawalFee: string;
  minWithdrawal: string;
  dailyWithdrawalLimit: string;
  depositEnabled: boolean;
  tradingEnabled: boolean;
  withdrawalEnabled: boolean;
}

interface AssetFormModalProps {
  formState: AssetFormState;
  isSubmitting: boolean;
  onChange: (next: AssetFormState) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function AssetFormModal({
  formState,
  isSubmitting,
  onChange,
  onClose,
  onSubmit,
}: AssetFormModalProps) {
  const { t } = useI18n();

  return (
    <Modal
      onClose={onClose}
      title={
        formState.mode === 'create'
          ? t('admin.astModalCreateTitle')
          : t('admin.astModalEditTitle', { symbol: formState.symbol })
      }
      maxWidthClassName="max-w-md"
      panelClassName="bg-[#14171d] border border-[#2b3240] rounded-xl"
    >
      <form onSubmit={onSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="SYMBOL"
            value={formState.symbol}
            disabled={formState.mode === 'edit'}
            required
            placeholder="SOL"
            onChange={(e) => onChange({ ...formState, symbol: e.target.value })}
          />
          <Input
            label="DECIMALS"
            type="number"
            min="0"
            max="18"
            value={formState.decimals}
            disabled={formState.mode === 'edit'}
            required
            onChange={(e) => onChange({ ...formState, decimals: e.target.value })}
          />
        </div>

        <Input
          label={t('admin.astNameLabel')}
          value={formState.name}
          required
          placeholder="Solana"
          onChange={(e) => onChange({ ...formState, name: e.target.value })}
        />

        <Input
          label={t('admin.astContractLabel')}
          value={formState.contractAddress}
          placeholder="0x..."
          onChange={(e) => onChange({ ...formState, contractAddress: e.target.value })}
        />

        <div className="grid grid-cols-3 gap-2">
          <Input
            label={t('admin.astWdFeeLabel')}
            type="number"
            step="any"
            min="0"
            value={formState.withdrawalFee}
            onChange={(e) => onChange({ ...formState, withdrawalFee: e.target.value })}
          />
          <Input
            label={t('admin.astMinWdLabel')}
            type="number"
            step="any"
            min="0"
            value={formState.minWithdrawal}
            onChange={(e) => onChange({ ...formState, minWithdrawal: e.target.value })}
          />
          <Input
            label="LIMIT 24H"
            type="number"
            step="any"
            min="0"
            placeholder={t('admin.astDailyLimitPlaceholder')}
            value={formState.dailyWithdrawalLimit}
            onChange={(e) => onChange({ ...formState, dailyWithdrawalLimit: e.target.value })}
          />
        </div>

        <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#eaecef]">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={formState.depositEnabled}
              onChange={(e) => onChange({ ...formState, depositEnabled: e.target.checked })}
              className="accent-[#f5b642]"
            />
            <span>Deposit</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={formState.tradingEnabled}
              onChange={(e) => onChange({ ...formState, tradingEnabled: e.target.checked })}
              className="accent-[#f5b642]"
            />
            <span>Trading</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={formState.withdrawalEnabled}
              onChange={(e) => onChange({ ...formState, withdrawalEnabled: e.target.checked })}
              className="accent-[#f5b642]"
            />
            <span>Withdrawal</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={isSubmitting}>
            {formState.mode === 'create' ? t('admin.astSubmitCreate') : t('admin.saveChanges')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
