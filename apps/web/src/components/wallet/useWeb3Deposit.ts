import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserProvider, Contract, formatUnits, parseUnits } from 'ethers';
import { isSameEvmAddress } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { DepositConfig, DepositIntent } from '../../types';
import {
  ERC20_ABI,
  EVM_NETWORKS,
  FAUCET_ABI,
  VAULT_ABI,
  type EthereumWindow,
} from './web3Config';

interface UseWeb3DepositParams {
  config?: DepositConfig;
  intent?: DepositIntent | null;
  onWalletConnected: (address: string) => void;
  onDepositSubmitted?: () => void;
}

export function useWeb3Deposit({
  config,
  intent,
  onWalletConnected,
  onDepositSubmitted,
}: UseWeb3DepositParams) {
  const { t } = useI18n();
  const [connectedAddress, setConnectedAddress] = useState<string | null>(null);
  const [onChainBalance, setOnChainBalance] = useState<string | null>(null);
  const [amount, setAmount] = useState('100');
  const [busyAction, setBusyAction] = useState<'connect' | 'faucet' | 'deposit' | null>(null);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onWalletConnectedRef = useRef(onWalletConnected);
  useEffect(() => {
    onWalletConnectedRef.current = onWalletConnected;
  }, [onWalletConnected]);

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

  const refreshBalance = useCallback(
    async (provider: BrowserProvider, account: string) => {
      if (!tokenAddress) return;
      try {
        const token = new Contract(tokenAddress, ERC20_ABI, provider);
        const rawBal = (await token.balanceOf(account)) as bigint;
        setOnChainBalance(formatUnits(rawBal, decimals));
      } catch {
        // ignore if RPC or contract unavailable
      }
    },
    [tokenAddress, decimals],
  );

  useEffect(() => {
    const win = window as EthereumWindow;
    const eth = win.ethereum;
    if (!eth?.on) return;

    const handleAccountsChanged = (accountsArg: unknown) => {
      const next =
        Array.isArray(accountsArg) && typeof accountsArg[0] === 'string'
          ? accountsArg[0]
          : null;
      setConnectedAddress(next);
      if (next) {
        onWalletConnectedRef.current(next);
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
  }, [refreshBalance]);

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
      onWalletConnectedRef.current(addr);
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

  return {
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
  };
}
