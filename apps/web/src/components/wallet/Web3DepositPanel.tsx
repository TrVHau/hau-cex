import { useEffect, useState } from 'react';
import { BrowserProvider, Contract, formatUnits, parseUnits, type Eip1193Provider } from 'ethers';
import { Wallet, Coins, ArrowUpRight, CheckCircle2, ExternalLink } from 'lucide-react';
import { Button, Input, Alert } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { isSameEvmAddress } from '../../lib/utils';
import type { DepositConfig, DepositIntent } from '../../types';

interface NetworkMetadata {
  name: string;
  explorerTxPrefix: string | null;
  addParams?: {
    chainId: string;
    chainName: string;
    nativeCurrency: { name: string; symbol: string; decimals: number };
    rpcUrls: string[];
    blockExplorerUrls: string[];
  };
}

const EVM_NETWORKS: Record<string, NetworkMetadata> = {
  '31337': {
    name: 'Hardhat Local',
    explorerTxPrefix: null,
  },
  '11155111': {
    name: 'Sepolia Testnet',
    explorerTxPrefix: 'https://sepolia.etherscan.io/tx/',
    addParams: {
      chainId: '0xaa36a7',
      chainName: 'Ethereum Sepolia',
      nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://rpc.sepolia.org'],
      blockExplorerUrls: ['https://sepolia.etherscan.io'],
    },
  },
  '97': {
    name: 'BSC Testnet',
    explorerTxPrefix: 'https://testnet.bscscan.com/tx/',
    addParams: {
      chainId: '0x61',
      chainName: 'BNB Smart Chain Testnet',
      nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
      rpcUrls: ['https://data-seed-prebsc-1-s1.bnbchain.org:8545'],
      blockExplorerUrls: ['https://testnet.bscscan.com'],
    },
  },
};

const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

const FAUCET_ABI = ['function claim(address token) external'];

const VAULT_ABI = [
  'function deposit(address token, uint256 amount, bytes32 accountReference) external',
];

interface EthereumWindow extends Window {
  ethereum?: Eip1193Provider & {
    request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  };
}

interface Web3DepositPanelProps {
  config?: DepositConfig;
  intent?: DepositIntent | null;
  onWalletConnected: (address: string) => void;
  onDepositSubmitted?: () => void;
}

export function Web3DepositPanel({
  config,
  intent,
  onWalletConnected,
  onDepositSubmitted,
}: Web3DepositPanelProps) {
  const { t } = useI18n();
  const [connectedAddress, setConnectedAddress] = useState<string | null>(null);
  const [onChainBalance, setOnChainBalance] = useState<string | null>(null);
  const [amount, setAmount] = useState('100');
  const [busyAction, setBusyAction] = useState<'connect' | 'faucet' | 'deposit' | null>(null);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targetChainId = intent?.chainId ?? config?.chainId ?? '31337';
  const networkMeta = EVM_NETWORKS[targetChainId] ?? {
    name: `Chain #${targetChainId}`,
    explorerTxPrefix: null,
  };
  const tokenAddress = intent?.tokenAddress ?? config?.tokenAddress ?? '';
  const vaultAddress = intent?.vaultAddress ?? config?.vaultAddress ?? '';
  const faucetAddress = intent?.faucetAddress ?? config?.faucetAddress ?? '';
  const assetSymbol = intent?.asset ?? config?.asset ?? 'TOKEN';
  const decimals = intent?.decimals ?? config?.decimals ?? 6;
  const expectedDepositor = intent?.depositorAddress?.trim() || null;
  const isDepositorMismatch = Boolean(
    expectedDepositor && connectedAddress && !isSameEvmAddress(connectedAddress, expectedDepositor),
  );

  useEffect(() => {
    const win = window as EthereumWindow;
    const eth = win.ethereum;
    if (!eth?.on) return;

    const handleAccountsChanged = (accountsArg: unknown) => {
      const next = Array.isArray(accountsArg) && typeof accountsArg[0] === 'string'
        ? accountsArg[0]
        : null;
      setConnectedAddress(next);
      if (next) {
        onWalletConnected(next);
        const provider = new BrowserProvider(eth);
        void refreshBalance(provider, next);
      } else {
        setOnChainBalance(null);
      }
      setErrorMsg(null);
    };

    eth.on('accountsChanged', handleAccountsChanged);
    return () => {
      eth.removeListener?.('accountsChanged', handleAccountsChanged);
    };
  }, [tokenAddress, decimals]);

  const getEthProvider = async (): Promise<BrowserProvider> => {
    const win = window as EthereumWindow;
    if (!win.ethereum) {
      throw new Error(t('wallet.web3NoWallet'));
    }
    const provider = new BrowserProvider(win.ethereum);
    const desiredChainNum = Number(targetChainId);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== desiredChainNum) {
      const hexChainId = `0x${desiredChainNum.toString(16)}`;
      try {
        await win.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: hexChainId }],
        });
      } catch (switchErr: unknown) {
        const code =
          (switchErr as { code?: number; data?: { originalError?: { code?: number } } })?.code ??
          (switchErr as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code;
        if (code === 4902 && networkMeta.addParams) {
          await win.ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [networkMeta.addParams],
          });
        } else {
          throw switchErr;
        }
      }
    }
    return new BrowserProvider(win.ethereum);
  };

  const refreshBalance = async (provider: BrowserProvider, account: string) => {
    if (!tokenAddress) return;
    try {
      const token = new Contract(tokenAddress, ERC20_ABI, provider);
      const rawBal = (await token.balanceOf(account)) as bigint;
      setOnChainBalance(formatUnits(rawBal, decimals));
    } catch {
      // ignore if RPC or contract unavailable
    }
  };

  const handleConnect = async () => {
    setErrorMsg(null);
    setTxStatus(null);
    setBusyAction('connect');
    try {
      const provider = await getEthProvider();
      const accounts = (await provider.send('eth_requestAccounts', [])) as string[];
      const addr = accounts[0];
      if (!addr) throw new Error(t('wallet.web3NoAccount'));
      setConnectedAddress(addr);
      onWalletConnected(addr);
      await refreshBalance(provider, addr);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('wallet.web3ConnectErr'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleClaimFaucet = async () => {
    if (!faucetAddress || !tokenAddress) return;
    setErrorMsg(null);
    setTxStatus(null);
    setLastTxHash(null);
    setBusyAction('faucet');
    try {
      const provider = await getEthProvider();
      const signer = await provider.getSigner();
      const addr = await signer.getAddress();
      const faucet = new Contract(faucetAddress, FAUCET_ABI, signer);
      setTxStatus(t('wallet.web3FaucetPending'));
      const tx = await faucet.claim(tokenAddress);
      await tx.wait();
      setLastTxHash(tx.hash as string);
      setTxStatus(t('wallet.web3FaucetSuccess', { asset: assetSymbol, tx: tx.hash.slice(0, 12) }));
      await refreshBalance(provider, addr);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('wallet.web3FaucetErr'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDirectDeposit = async () => {
    if (!intent || !vaultAddress || !tokenAddress) return;
    setErrorMsg(null);
    setTxStatus(null);
    setLastTxHash(null);
    setBusyAction('deposit');
    try {
      const parsedAmount = parseUnits(amount.trim() || '0', decimals);
      if (parsedAmount <= 0n) {
        throw new Error(t('wallet.web3AmountGtZero'));
      }

      const provider = await getEthProvider();
      const signer = await provider.getSigner();
      const addr = await signer.getAddress();
      if (expectedDepositor && !isSameEvmAddress(addr, expectedDepositor)) {
        throw new Error(
          t('wallet.web3DepositorMismatch', {
            connected: addr,
            expected: expectedDepositor,
          }),
        );
      }
      const token = new Contract(tokenAddress, ERC20_ABI, signer);
      const vault = new Contract(vaultAddress, VAULT_ABI, signer);

      const currentAllowance = (await token.allowance(addr, vaultAddress)) as bigint;
      if (currentAllowance < parsedAmount) {
        setTxStatus(t('wallet.web3Approving', { amount, asset: assetSymbol }));
        const approveTx = await token.approve(vaultAddress, parsedAmount);
        await approveTx.wait();
      }

      setTxStatus(t('wallet.web3Depositing', { amount, asset: assetSymbol }));
      const depositTx = await vault.deposit(tokenAddress, parsedAmount, intent.accountReference);
      await depositTx.wait();
      setLastTxHash(depositTx.hash as string);
      setTxStatus(t('wallet.web3DepositSuccess', { tx: depositTx.hash.slice(0, 14) }));
      await refreshBalance(provider, addr);
      onDepositSubmitted?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('wallet.web3DepositErr'));
    } finally {
      setBusyAction(null);
    }
  };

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
