import { Wallet, Coins, ArrowUpRight, CheckCircle2, ExternalLink } from 'lucide-react';
import { Button, Input, Alert } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import type { DepositConfig, DepositIntent } from '../../types';
import { useWeb3Deposit } from './useWeb3Deposit';

interface Web3DepositPanelProps {
  config?: DepositConfig;
  intent?: DepositIntent | null;
  onWalletConnected: (address: string) => void;
  onDepositSubmitted?: () => void;
}

export function Web3DepositPanel(props: Web3DepositPanelProps) {
  const { t } = useI18n();
  const { intent } = props;
  const {
    connectedAddress,
    onChainBalance,
    amount,
    setAmount,
    busyAction,
    txStatus,
    lastTxHash,
    errorMsg,
    setErrorMsg,
    networkMeta,
    vaultAddress,
    faucetAddress,
    assetSymbol,
    expectedDepositor,
    isDepositorMismatch,
    handleConnect,
    handleClaimFaucet,
    handleDirectDeposit,
  } = useWeb3Deposit(props);

  return (
    <div className="bg-[#1b2028] border border-[#282f3c] rounded-lg p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[#eaecef] font-semibold">
          <Wallet className="w-3.5 h-3.5 text-[#f5b642]" />
          <span>Web3 Wallet (MetaMask / EVM)</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2b3139] text-[#f5b642]">
            {networkMeta.name}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {faucetAddress && connectedAddress && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              isLoading={busyAction === 'faucet'}
              onClick={() => { void handleClaimFaucet(); }}
            >
              <Coins className="w-3 h-3 text-[#f5b642]" />
              Faucet {assetSymbol}
            </Button>
          )}
          <Button
            type="button"
            variant={connectedAddress ? 'outline' : 'primary'}
            size="xs"
            isLoading={busyAction === 'connect'}
            onClick={() => { void handleConnect(); }}
          >
            {connectedAddress
              ? `${connectedAddress.slice(0, 6)}...${connectedAddress.slice(-4)}`
              : t('wallet.web3ConnectBtn')}
          </Button>
        </div>
      </div>

      {connectedAddress && onChainBalance !== null && (
        <div className="text-[11px] text-[#848e9c] flex items-center justify-between">
          <span>{t('wallet.web3OnChainBal')}</span>
          <span className="font-mono text-[#eaecef] font-semibold">
            {onChainBalance} {assetSymbol}
          </span>
        </div>
      )}

      {intent && connectedAddress && vaultAddress && (
        <div className="pt-2 border-t border-[#282f3c] space-y-2">
          {isDepositorMismatch && expectedDepositor && (
            <Alert
              type="warning"
              message={t('wallet.web3DepositorMismatch', {
                connected: connectedAddress,
                expected: expectedDepositor,
              })}
            />
          )}
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label={t('wallet.web3DirectAmountLabel', { asset: assetSymbol })}
                type="number"
                step="any"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="buy"
              size="sm"
              isLoading={busyAction === 'deposit'}
              disabled={isDepositorMismatch}
              onClick={() => { void handleDirectDeposit(); }}
              className="mb-0.5"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              {t('wallet.web3ApproveDeposit')}
            </Button>
          </div>
        </div>
      )}

      {txStatus && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#0ecb81] bg-[#0ecb81]/10 border border-[#0ecb81]/30 rounded px-2.5 py-1.5">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{txStatus}</span>
          </div>
          {lastTxHash && networkMeta.explorerTxPrefix && (
            <a
              href={`${networkMeta.explorerTxPrefix}${lastTxHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline shrink-0 hover:text-white"
            >
              Explorer <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {errorMsg && <Alert type="error" message={errorMsg} onClose={() => setErrorMsg(null)} />}
    </div>
  );
}
