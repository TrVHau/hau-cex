import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Copy, CheckCircle2, ArrowDownRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { Alert, Badge, Button, CoinIcon, Input, Modal, Spinner } from '../ui';
import { Web3DepositPanel } from './Web3DepositPanel';
import { useDepositConfig, useCreateDepositIntent } from '../../hooks/useApi';
import { useCopyToClipboard } from '../../hooks/useUiHelpers';
import {
  formatDateTime,
  formatDecimal,
  getDepositStatusMeta,
  isValidEvmAddress,
  parseApiError,
} from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { DepositIntent } from '../../types';

interface DepositModalProps {
  onClose: () => void;
  assets: string[];
  initialAsset?: string;
  deposits: DepositIntent[];
}

export function DepositModal({ onClose, assets, initialAsset, deposits }: DepositModalProps) {
  const { t } = useI18n();
  const EVM_PRIORITY = ['USDT', 'USDC', 'ETH'];
  const rawAssets = assets.length > 0 ? assets : ['USDT', 'USDC', 'ETH', 'BTC'];
  const availableAssets = Array.from(
    new Set([
      ...EVM_PRIORITY.filter((a) => rawAssets.includes(a)),
      ...rawAssets,
    ]),
  );
  const [selectedAsset, setSelectedAsset] = useState<string>(
    initialAsset && availableAssets.includes(initialAsset)
      ? initialAsset
      : availableAssets[0],
  );
  const [depositorAddress, setDepositorAddress] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [createdIntent, setCreatedIntent] = useState<DepositIntent | null>(null);
  const { isCopied, copy } = useCopyToClipboard();

  const {
    data: config,
    isLoading: loadingConfig,
    isError: isConfigError,
    error: configError,
    refetch: refetchConfig,
  } = useDepositConfig(selectedAsset);

  const createIntent = useCreateDepositIntent();

  // Sync realtime status từ danh sách deposits (nếu useUserSocket vừa cập nhật)
  const liveIntent = createdIntent
    ? (deposits.find((d) => d.depositId === createdIntent.depositId) ?? createdIntent)
    : null;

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
    createIntent.mutate(
      { asset: selectedAsset, depositorAddress: trimmed },
      {
        onSuccess: (intent) => {
          setCreatedIntent(intent);
        },
      },
    );
  };

  const renderCopyRow = (label: string, key: string, value: string) => (
    <div className="bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] text-[#5e6673] mb-0.5">{label}</div>
        <div className="text-xs font-mono text-[#eaecef] truncate">{value}</div>
      </div>
      <button
        type="button"
        onClick={() => { void copy(value, key); }}
        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-[#1e232d] text-[#848e9c] hover:text-white cursor-pointer"
        title={t('wallet.copyTitle')}
      >
        {isCopied(key) ? (
          <>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81]" />
            <span className="text-[#0ecb81]">{t('wallet.copied')}</span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5" />
            <span>{t('wallet.copy')}</span>
          </>
        )}
      </button>
    </div>
  );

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
          {/* Asset selector */}
          <div>
            <label className="text-xs font-medium text-[#848e9c] block mb-2">{t('wallet.selectAsset')}</label>
            <div className="flex flex-wrap gap-2">
              {availableAssets.map((asset) => (
                <button
                  key={asset}
                  type="button"
                  onClick={() => handleAssetChange(asset)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    selectedAsset === asset
                      ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                      : 'bg-[#1b2028] border-[#282f3c] text-[#848e9c] hover:text-white'
                  }`}
                >
                  <CoinIcon symbol={asset} size="xs" />
                  <span>{asset}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Deposit Config */}
          {loadingConfig && (
            <div className="flex items-center gap-2 text-xs text-[#848e9c] py-3">
              <Spinner className="w-4 h-4" />
              {t('wallet.loadingDepositCfg', { asset: selectedAsset })}
            </div>
          )}

          {isConfigError && (
            <Alert
              type="warning"
              message={t('wallet.cannotDepositAsset', {
                asset: selectedAsset,
                err: parseApiError(configError),
              })}
              onClose={() => refetchConfig()}
            />
          )}

          {config && !liveIntent && (
            <>
              <div className="bg-[#1b2028] border border-[#282f3c] rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#848e9c] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0ecb81]" />
                    Chain ID: <span className="text-[#eaecef] font-mono">{config.chainId}</span>
                  </span>
                  <span className="text-[#848e9c]">
                    {t('wallet.confirmationsLabel')}{' '}
                    <span className="text-[#eaecef] font-mono">{config.requiredConfirmations}</span>
                  </span>
                </div>
                {renderCopyRow(t('wallet.vaultAddressLabel'), 'cfg-vault', config.vaultAddress)}
                {renderCopyRow(t('wallet.tokenAddressLabel', { asset: config.asset }), 'cfg-token', config.tokenAddress)}
              </div>

              <Web3DepositPanel
                config={config}
                onWalletConnected={(addr) => {
                  setDepositorAddress(addr);
                  if (validationError) setValidationError(null);
                }}
              />

              <form onSubmit={handleSubmit} className="space-y-3">
                <Input
                  label={t('wallet.depositorAddrLabel')}
                  placeholder="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
                  value={depositorAddress}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    setDepositorAddress(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  error={validationError ?? undefined}
                />

                {createIntent.isError && (
                  <Alert type="error" message={parseApiError(createIntent.error)} />
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" size="sm" onClick={onClose}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={createIntent.isPending}
                    disabled={!depositorAddress.trim()}
                  >
                    {t('wallet.createIntentBtn')}
                  </Button>
                </div>
              </form>
            </>
          )}

          {/* Created Intent Result */}
          {liveIntent && (
            <div className="space-y-3">
              {(() => {
                const statusMeta = getDepositStatusMeta(liveIntent.status);
                return (
                  <div className="bg-[#1b2028] border border-[#282f3c] rounded-lg p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs text-[#848e9c]">{t('wallet.depositIdLabel')}</div>
                        <div className="text-xs font-mono text-[#eaecef]">{liveIntent.depositId}</div>
                      </div>
                      <Badge variant={statusMeta.variant} size="sm">
                        {statusMeta.label}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="bg-[#0e1116] rounded px-2.5 py-2">
                        <div className="text-[#5e6673]">{t('wallet.assetQtyLabel')}</div>
                        <div className="font-mono text-[#eaecef] mt-0.5">
                          {liveIntent.amount
                            ? `${formatDecimal(liveIntent.amount, 6)} ${liveIntent.asset}`
                            : t('wallet.waitingDeposit', { asset: liveIntent.asset })}
                        </div>
                      </div>
                      <div className="bg-[#0e1116] rounded px-2.5 py-2">
                        <div className="text-[#5e6673]">{t('wallet.confirmExpiresLabel')}</div>
                        <div className="font-mono text-[#eaecef] mt-0.5">
                          {liveIntent.confirmationCount ?? 0} • {formatDateTime(liveIntent.expiresAt)}
                        </div>
                      </div>
                    </div>

                    {renderCopyRow(t('wallet.accountRefDepositHint'), 'intent-ref', liveIntent.accountReference)}
                    {renderCopyRow(t('wallet.vaultAddrShort'), 'intent-vault', liveIntent.vaultAddress)}
                    {renderCopyRow(t('wallet.tokenAddrShort'), 'intent-token', liveIntent.tokenAddress)}

                    {liveIntent.txHash && (
                      renderCopyRow(t('wallet.txHashLabel'), 'intent-tx', liveIntent.txHash)
                    )}
                  </div>
                );
              })()}

              <Web3DepositPanel
                config={config}
                intent={liveIntent}
                onWalletConnected={(addr) => setDepositorAddress(addr)}
              />

              <div className="text-xs text-[#848e9c] bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2 flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-[#f5b642] shrink-0" />
                <span>
                  {t('wallet.depositExpiresNote', { asset: liveIntent.asset })}
                </span>
              </div>

              <div className="flex items-center justify-between pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCreatedIntent(null);
                    createIntent.reset();
                  }}
                >
                  {t('wallet.createAnotherIntent')}
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={onClose}>
                  {t('wallet.done')}
                </Button>
              </div>
        </div>
      )}
    </Modal>
  );
}
