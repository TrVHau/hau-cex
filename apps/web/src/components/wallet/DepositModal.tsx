import { useState, type FormEvent } from 'react';
import { ArrowDownRight } from 'lucide-react';
import { Alert, CoinIcon, Modal, Spinner } from '../ui';
import { useDepositConfig, useCreateDepositIntent } from '../../hooks/useApi';
import { parseApiError } from '../../lib/utils';
import { isValidEvmAddress } from '../../lib/evmValidation';
import { useI18n } from '../../lib/i18nContext';
import type { DepositIntent } from '../../types';
import { DepositIntentForm } from './DepositIntentForm';
import { DepositIntentResult } from './DepositIntentResult';

interface DepositModalProps {
  onClose: () => void;
  assets: string[];
  initialAsset?: string;
  deposits: DepositIntent[];
}

const EVM_PRIORITY = ['USDT', 'USDC', 'ETH'];

export function DepositModal({ onClose, assets, initialAsset, deposits }: DepositModalProps) {
  const { t } = useI18n();
  const rawAssets = assets.length > 0 ? assets : ['USDT', 'USDC', 'ETH', 'BTC'];
  const availableAssets = Array.from(new Set([...EVM_PRIORITY.filter((a) => rawAssets.includes(a)), ...rawAssets]));
  const [selectedAsset, setSelectedAsset] = useState<string>(
    initialAsset && availableAssets.includes(initialAsset) ? initialAsset : availableAssets[0],
  );
  const [depositorAddress, setDepositorAddress] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [createdIntent, setCreatedIntent] = useState<DepositIntent | null>(null);

  const { data: config, isLoading: loadingConfig, isError: isConfigError, error: configError, refetch: refetchConfig } =
    useDepositConfig(selectedAsset);
  const createIntent = useCreateDepositIntent();
  const liveIntent = createdIntent ? (deposits.find((d) => d.depositId === createdIntent.depositId) ?? createdIntent) : null;

  const handleAssetChange = (asset: string) => {
    setSelectedAsset(asset);
    setCreatedIntent(null);
    setValidationError(null);
    createIntent.reset();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = depositorAddress.trim();
    if (!isValidEvmAddress(trimmed)) {
      setValidationError(t('wallet.invalidEvmAddr'));
      return;
    }
    setValidationError(null);
    createIntent.mutate({ asset: selectedAsset, depositorAddress: trimmed }, { onSuccess: setCreatedIntent });
  };

  return (
    <Modal
      onClose={onClose}
      title={t('wallet.depositModalTitle')}
      subtitle={t('wallet.depositModalDesc')}
      icon={<ArrowDownRight className="w-4 h-4" />}
      iconClassName="w-8 h-8 rounded-lg bg-[#0ecb81]/15 text-[#0ecb81]"
      maxWidthClassName="max-w-lg"
      bodyClassName="p-5 space-y-4"
    >
      <div>
        <label className="text-xs font-medium text-[#848e9c] block mb-2">{t('wallet.selectAsset')}</label>
        <div className="flex flex-wrap gap-2">
          {availableAssets.map((asset) => (
            <button
              key={asset}
              type="button"
              onClick={() => handleAssetChange(asset)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                selectedAsset === asset ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]' : 'bg-[#1b2028] border-[#282f3c] text-[#848e9c] hover:text-white'
              }`}
            >
              <CoinIcon symbol={asset} size="xs" />
              <span>{asset}</span>
            </button>
          ))}
        </div>
      </div>

      {loadingConfig && (
        <div className="flex items-center gap-2 text-xs text-[#848e9c] py-3">
          <Spinner className="w-4 h-4" />
          {t('wallet.loadingDepositCfg', { asset: selectedAsset })}
        </div>
      )}

      {isConfigError && (
        <Alert
          type="warning"
          message={t('wallet.cannotDepositAsset', { asset: selectedAsset, err: parseApiError(configError) })}
          onClose={() => refetchConfig()}
        />
      )}

      {config && !liveIntent && (
        <DepositIntentForm
          config={config}
          depositorAddress={depositorAddress}
          validationError={validationError}
          isSubmitting={createIntent.isPending}
          submitError={createIntent.isError ? createIntent.error : null}
          onChangeAddress={(addr) => {
            setDepositorAddress(addr);
            if (validationError) setValidationError(null);
          }}
          onSubmit={handleSubmit}
          onCancel={onClose}
        />
      )}

      {liveIntent && (
        <DepositIntentResult
          config={config}
          intent={liveIntent}
          onWalletConnected={setDepositorAddress}
          onCreateAnother={() => {
            setCreatedIntent(null);
            createIntent.reset();
          }}
          onDone={onClose}
        />
      )}
    </Modal>
  );
}
