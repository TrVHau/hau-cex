import type { ChangeEvent, FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Alert, Button, Input } from '../ui';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { DepositConfig } from '../../types';
import { CopyableFieldRow } from './CopyableFieldRow';
import { Web3DepositPanel } from './Web3DepositPanel';

interface DepositIntentFormProps {
  config: DepositConfig;
  depositorAddress: string;
  validationError: string | null;
  isSubmitting: boolean;
  submitError: unknown;
  onChangeAddress: (address: string) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
}

export function DepositIntentForm({
  config,
  depositorAddress,
  validationError,
  isSubmitting,
  submitError,
  onChangeAddress,
  onSubmit,
  onCancel,
}: DepositIntentFormProps) {
  const { t } = useI18n();

  return (
    <>
      <div className="bg-[#1b2028] border border-[#282f3c] rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#848e9c] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0ecb81]" />
            Chain ID: <span className="text-[#eaecef] font-mono">{config.chainId}</span>
          </span>
          <span className="text-[#848e9c]">
            {t('wallet.confirmationsLabel')} <span className="text-[#eaecef] font-mono">{config.requiredConfirmations}</span>
          </span>
        </div>
        <CopyableFieldRow label={t('wallet.vaultAddressLabel')} value={config.vaultAddress} />
        <CopyableFieldRow label={t('wallet.tokenAddressLabel', { asset: config.asset })} value={config.tokenAddress} />
      </div>

      <Web3DepositPanel config={config} onWalletConnected={onChangeAddress} />

      <form onSubmit={onSubmit} className="space-y-3">
        <Input
          label={t('wallet.depositorAddrLabel')}
          placeholder="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
          value={depositorAddress}
          onChange={(e: ChangeEvent<HTMLInputElement>) => onChangeAddress(e.target.value)}
          error={validationError ?? undefined}
        />

        {Boolean(submitError) && <Alert type="error" message={parseApiError(submitError)} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" size="sm" isLoading={isSubmitting} disabled={!depositorAddress.trim()}>
            {t('wallet.createIntentBtn')}
          </Button>
        </div>
      </form>
    </>
  );
}
