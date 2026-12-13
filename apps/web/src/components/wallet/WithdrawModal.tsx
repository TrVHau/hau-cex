import { useState, type FormEvent } from 'react';
import { ArrowUpRight, ShieldAlert } from 'lucide-react';
import { Input } from '../ui';
import { AssetBalanceModalShell } from './AssetBalanceModalShell';
import { useAssetBalanceForm } from '../../hooks/useUiHelpers';
import { useRequestWithdrawal } from '../../hooks/useApi';
import { formatDecimal } from '../../lib/utils';
import { isValidEvmAddress } from '../../lib/evmValidation';
import { useI18n } from '../../lib/i18nContext';
import type { WalletBalance } from '../../types';

interface WithdrawModalProps {
  onClose: () => void;
  balances: WalletBalance[];
  initialAsset?: string;
}

export function WithdrawModal({ onClose, balances, initialAsset }: WithdrawModalProps) {
  const { t } = useI18n();
  const [toAddress, setToAddress] = useState('');
  const requestWithdrawal = useRequestWithdrawal();

  const form = useAssetBalanceForm({
    balances,
    initialAsset,
    onResetMutation: () => requestWithdrawal.reset(),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    form.setValidationError(null);
    form.setSuccessMsg(null);

    const addr = toAddress.trim();
    if (!isValidEvmAddress(addr)) {
      form.setValidationError(t('wallet.withdrawInvalidAddr'));
      return;
    }

    const validAmount = form.validateAmountAnd2fa(
      'wallet.withdrawInvalidAmt',
      'wallet.withdrawGtZero',
    );
    if (!validAmount) return;

    requestWithdrawal.mutate(
      {
        assetSymbol: form.selectedAsset,
        toAddress: addr,
        amount: validAmount,
        ...(form.twoFactorEnabled ? { totpCode: form.totpCode.trim() } : {}),
      },
      {
        onSuccess: (w) => {
          form.setSuccessMsg(
            t('wallet.withdrawSuccess', {
              amount: formatDecimal(w.amount, 6),
              asset: w.assetSymbol,
              id: w.id.slice(0, 8),
            }),
          );
          form.setAmount('');
          form.setTotpCode('');
        },
      },
    );
  };

  return (
    <AssetBalanceModalShell
      onClose={onClose}
      title={t('wallet.withdrawModalTitle')}
      subtitle={t('wallet.withdrawModalDesc')}
      icon={<ArrowUpRight className="w-4 h-4" />}
      iconClassName="bg-[#f6465d]/15 text-[#f6465d]"
      assets={form.assets}
      selectedAsset={form.selectedAsset}
      onSelectAsset={form.selectAsset}
      available={form.available}
      amount={form.amount}
      onChangeAmount={(v) => {
        form.setAmount(v);
        if (form.validationError) form.setValidationError(null);
      }}
      amountLabel={t('wallet.withdrawAmountLabel')}
      onSetMax={form.handleSetMax}
      twoFactorEnabled={form.twoFactorEnabled}
      totpCode={form.totpCode}
      onChangeTotp={(v) => {
        form.setTotpCode(v);
        if (form.validationError) form.setValidationError(null);
      }}
      validationError={form.validationError}
      mutationError={requestWithdrawal.error}
      isMutationError={requestWithdrawal.isError}
      successMsg={form.successMsg}
      isPending={requestWithdrawal.isPending}
      submitLabel={t('wallet.confirmWithdrawBtn')}
      onSubmit={handleSubmit}
      beforeAmount={
        <Input
          label={t('wallet.destAddrLabel')}
          placeholder="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
          value={toAddress}
          onChange={(e) => {
            setToAddress(e.target.value);
            if (form.validationError) form.setValidationError(null);
          }}
          required
        />
      }
      beforeSubmit={
        <div className="text-[11px] text-[#848e9c] bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2 flex items-start gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-[#f5b642] shrink-0 mt-0.5" />
          <span>{t('wallet.withdrawWarning')}</span>
        </div>
      }
    />
  );
}
