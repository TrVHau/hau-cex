import type { FormEvent, ReactNode } from 'react';
import { Alert, Button, Input, Modal } from '../ui';
import { formatDecimal, parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

interface AssetBalanceModalShellProps {
  onClose: () => void;
  title: string;
  subtitle: string;
  icon: ReactNode;
  iconClassName: string;
  assets: string[];
  selectedAsset: string;
  onSelectAsset: (asset: string) => void;
  available: string;
  amount: string;
  onChangeAmount: (value: string) => void;
  amountLabel: string;
  onSetMax: () => void;
  twoFactorEnabled: boolean;
  totpCode: string;
  onChangeTotp: (value: string) => void;
  validationError: string | null;
  mutationError: unknown;
  isMutationError: boolean;
  successMsg: string | null;
  isPending: boolean;
  submitLabel: string;
  onSubmit: (e: FormEvent) => void;
  beforeAmount?: ReactNode;
  afterAmount?: ReactNode;
  beforeSubmit?: ReactNode;
}

export function AssetBalanceModalShell({
  onClose,
  title,
  subtitle,
  icon,
  iconClassName,
  assets,
  selectedAsset,
  onSelectAsset,
  available,
  amount,
  onChangeAmount,
  amountLabel,
  onSetMax,
  twoFactorEnabled,
  totpCode,
  onChangeTotp,
  validationError,
  mutationError,
  isMutationError,
  successMsg,
  isPending,
  submitLabel,
  onSubmit,
  beforeAmount,
  afterAmount,
  beforeSubmit,
}: AssetBalanceModalShellProps) {
  const { t } = useI18n();

  return (
    <Modal
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={icon}
      iconClassName={`w-8 h-8 rounded-lg ${iconClassName}`}
      maxWidthClassName="max-w-md"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="text-xs font-medium text-[#848e9c] block mb-2">
            {t('wallet.assetLabel')}
          </label>
          <div className="flex flex-wrap gap-2">
            {assets.map((asset) => (
              <button
                key={asset}
                type="button"
                onClick={() => onSelectAsset(asset)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  selectedAsset === asset
                    ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                    : 'bg-[#1b2028] border-[#282f3c] text-[#848e9c] hover:text-white'
                }`}
              >
                {asset}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs bg-[#1b2028] border border-[#282f3c] rounded-lg px-3 py-2">
          <span className="text-[#848e9c]">
            {t('wallet.availAssetLabel', { asset: selectedAsset })}
          </span>
          <span className="font-mono font-semibold text-white">
            {formatDecimal(available, 8)}
          </span>
        </div>

        {beforeAmount}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-[#848e9c]">{amountLabel}</label>
            <button
              type="button"
              onClick={onSetMax}
              className="text-[11px] font-semibold text-[#f5b642] hover:underline cursor-pointer"
            >
              MAX
            </button>
          </div>
          <Input
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(e) => onChangeAmount(e.target.value)}
            suffix={selectedAsset}
            required
          />
        </div>

        {afterAmount}

        {twoFactorEnabled && (
          <Input
            label={t('wallet.twoFaInputLabel')}
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="123456"
            value={totpCode}
            onChange={(e) => onChangeTotp(e.target.value.replace(/\D/g, ''))}
            required
          />
        )}

        {validationError && <Alert type="error" message={validationError} />}
        {isMutationError && <Alert type="error" message={parseApiError(mutationError)} />}
        {successMsg && <Alert type="success" message={successMsg} />}

        {beforeSubmit}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={isPending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
