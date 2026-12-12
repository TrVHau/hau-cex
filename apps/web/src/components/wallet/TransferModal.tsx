import { useState, type FormEvent } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { Input } from '../ui';
import { AssetBalanceModalShell } from './AssetBalanceModalShell';
import { useAssetBalanceForm } from '../../hooks/useUiHelpers';
import { useTransferInternal } from '../../hooks/useApi';
import { formatDecimal } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { WalletBalance } from '../../types';

interface TransferModalProps {
  onClose: () => void;
  balances: WalletBalance[];
  initialAsset?: string;
}

export function TransferModal({ onClose, balances, initialAsset }: TransferModalProps) {
  const { t } = useI18n();
  const [recipientEmail, setRecipientEmail] = useState('');
  const [note, setNote] = useState('');
  const transferMutation = useTransferInternal();

  const form = useAssetBalanceForm({
    balances,
    initialAsset,
    onResetMutation: () => transferMutation.reset(),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    form.setValidationError(null);
    form.setSuccessMsg(null);

    const email = recipientEmail.trim();
    if (!email.includes('@')) {
      form.setValidationError(t('wallet.recipientEmailInvalid'));
      return;
    }

    const validAmount = form.validateAmountAnd2fa(
      'wallet.transferInvalidAmt',
      'wallet.transferGtZero',
    );
    if (!validAmount) return;

    transferMutation.mutate(
      {
        assetSymbol: form.selectedAsset,
        recipientEmail: email,
        amount: validAmount,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(form.twoFactorEnabled ? { totpCode: form.totpCode.trim() } : {}),
      },
      {
        onSuccess: (tr) => {
          form.setSuccessMsg(
            t('wallet.transferSuccess', {
              amount: formatDecimal(tr.amount, 6),
              asset: tr.assetSymbol,
              email: tr.recipientEmail,
            }),
          );
          form.setAmount('');
          setNote('');
          form.setTotpCode('');
        },
      },
    );
  };

  return (
    <AssetBalanceModalShell
      onClose={onClose}
      title={t('wallet.transferModalTitle')}
      subtitle={t('wallet.transferModalDesc')}
      icon={<ArrowLeftRight className="w-4 h-4" />}
      iconClassName="bg-[#f5b642]/15 text-[#f5b642]"
      assets={form.assets}
      selectedAsset={form.selectedAsset}
      onSelectAsset={form.selectAsset}
      available={form.available}
      amount={form.amount}
      onChangeAmount={(v) => {
        form.setAmount(v);
        if (form.validationError) form.setValidationError(null);
      }}
      amountLabel={t('wallet.transferAmountLabel')}
      onSetMax={form.handleSetMax}
      twoFactorEnabled={form.twoFactorEnabled}
      totpCode={form.totpCode}
      onChangeTotp={(v) => {
        form.setTotpCode(v);
        if (form.validationError) form.setValidationError(null);
      }}
      validationError={form.validationError}
      mutationError={transferMutation.error}
      isMutationError={transferMutation.isError}
      successMsg={form.successMsg}
      isPending={transferMutation.isPending}
      submitLabel={t('wallet.transferNowBtn')}
      onSubmit={handleSubmit}
      beforeAmount={
        <Input
          label={t('wallet.recipientEmailLabel')}
          type="email"
          placeholder="recipient@hau.edu.vn"
          value={recipientEmail}
          onChange={(e) => {
            setRecipientEmail(e.target.value);
            if (form.validationError) form.setValidationError(null);
          }}
          required
        />
      }
      afterAmount={
        <Input
          label={t('wallet.transferNoteLabel')}
          type="text"
          maxLength={200}
          placeholder={t('wallet.transferNotePlaceholder')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      }
    />
  );
}
