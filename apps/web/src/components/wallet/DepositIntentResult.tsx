import { RefreshCw } from 'lucide-react';
import { Badge, Button } from '../ui';
import { formatDateTime, formatDecimal, getDepositStatusMeta } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { DepositConfig, DepositIntent } from '../../types';
import { CopyableFieldRow } from './CopyableFieldRow';
import { Web3DepositPanel } from './Web3DepositPanel';

interface DepositIntentResultProps {
  config?: DepositConfig;
  intent: DepositIntent;
  onWalletConnected: (address: string) => void;
  onCreateAnother: () => void;
  onDone: () => void;
}

export function DepositIntentResult({
  config,
  intent,
  onWalletConnected,
  onCreateAnother,
  onDone,
}: DepositIntentResultProps) {
  const { t } = useI18n();
  const statusMeta = getDepositStatusMeta(intent.status);

  return (
    <div className="space-y-3">
      <div className="bg-[#1b2028] border border-[#282f3c] rounded-lg p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs text-[#848e9c]">{t('wallet.depositIdLabel')}</div>
            <div className="text-xs font-mono text-[#eaecef]">{intent.depositId}</div>
          </div>
          <Badge variant={statusMeta.variant} size="sm">{statusMeta.label}</Badge>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="bg-[#0e1116] rounded px-2.5 py-2">
            <div className="text-[#5e6673]">{t('wallet.assetQtyLabel')}</div>
            <div className="font-mono text-[#eaecef] mt-0.5">
              {intent.amount ? `${formatDecimal(intent.amount, 6)} ${intent.asset}` : t('wallet.waitingDeposit', { asset: intent.asset })}
            </div>
          </div>
          <div className="bg-[#0e1116] rounded px-2.5 py-2">
            <div className="text-[#5e6673]">{t('wallet.confirmExpiresLabel')}</div>
            <div className="font-mono text-[#eaecef] mt-0.5">
              {intent.confirmationCount ?? 0} • {formatDateTime(intent.expiresAt)}
            </div>
          </div>
        </div>

        <CopyableFieldRow label={t('wallet.accountRefDepositHint')} value={intent.accountReference} />
        <CopyableFieldRow label={t('wallet.vaultAddrShort')} value={intent.vaultAddress} />
        <CopyableFieldRow label={t('wallet.tokenAddrShort')} value={intent.tokenAddress} />
        {intent.txHash && <CopyableFieldRow label={t('wallet.txHashLabel')} value={intent.txHash} />}
      </div>

      <Web3DepositPanel config={config} intent={intent} onWalletConnected={onWalletConnected} />

      <div className="text-xs text-[#848e9c] bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2 flex items-center gap-2">
        <RefreshCw className="w-3.5 h-3.5 text-[#f5b642] shrink-0" />
        <span>{t('wallet.depositExpiresNote', { asset: intent.asset })}</span>
      </div>

      <div className="flex items-center justify-between pt-1">
        <Button type="button" variant="outline" size="sm" onClick={onCreateAnother}>{t('wallet.createAnotherIntent')}</Button>
        <Button type="button" variant="primary" size="sm" onClick={onDone}>{t('wallet.done')}</Button>
      </div>
    </div>
  );
}
