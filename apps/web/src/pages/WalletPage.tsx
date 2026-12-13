import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, Check, Lock, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { useDeposits, useMarkets, useWallets } from '../hooks/useApi';
import { useCurrentUser, usePreferences } from '../hooks/useAuth';
import { DepositModal } from '../components/wallet/DepositModal';
import { WithdrawModal } from '../components/wallet/WithdrawModal';
import { TransferModal } from '../components/wallet/TransferModal';
import { WalletAssetsTable } from '../components/wallet/WalletAssetsTable';
import { DepositHistoryTable } from '../components/wallet/DepositHistoryTable';
import { WithdrawalHistoryTable } from '../components/wallet/WithdrawalHistoryTable';
import { TransferHistoryTable } from '../components/wallet/TransferHistoryTable';
import { WalletBottomCards } from '../components/wallet/WalletBottomCards';
import { Badge, Button, PageHeader, StatCard } from '../components/ui';
import { formatDisplayCurrency } from '../lib/utils';
import { computePortfolioValuation } from '../lib/portfolio';
import { useI18n } from '../lib/i18nContext';

export function WalletPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: user } = useCurrentUser();
  const { data: preferences } = usePreferences();
  const baseCurrency = preferences?.baseCurrency ?? 'USDT';
  const { data: balances = [], isLoading } = useWallets();
  const { data: markets = [] } = useMarkets();
  const { data: deposits = [], isLoading: loadingDeposits } = useDeposits();

  const [depositModal, setDepositModal] = useState<{ open: boolean; asset?: string }>({ open: false });
  const [withdrawModal, setWithdrawModal] = useState<{ open: boolean; asset?: string }>({ open: false });
  const [transferModal, setTransferModal] = useState<{ open: boolean; asset?: string }>({ open: false });

  const actionParam = searchParams.get('action');
  const assetParam = searchParams.get('asset');
  const isDepositOpen = depositModal.open || actionParam === 'deposit';
  const depositInitialAsset = depositModal.asset ?? assetParam ?? undefined;

  const openDepositModal = (asset?: string) => setDepositModal({ open: true, asset });
  const closeDepositModal = () => {
    setDepositModal({ open: false });
    if (actionParam === 'deposit' || assetParam) setSearchParams({}, { replace: true });
  };

  const depositAssets = Array.from(
    new Set(['USDT', 'USDC', 'ETH', ...balances.map((b) => b.asset), ...markets.flatMap((m) => [m.baseAsset, m.quoteAsset]), 'BTC']),
  );

  const { totalUsd, availableUsd, lockedUsd, totalBtc, availableBtc, lockedBtc } =
    computePortfolioValuation(balances, markets, 6);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <PageHeader
        title={t('wallet.title')}
        badge={<Badge variant="yellow" size="sm"><ShieldCheck className="w-3 h-3 text-[#f5b642]" />{t('wallet.verified')}</Badge>}
        subtitle={t('wallet.subtitle')}
        actions={
          <>
            <Button variant="primary" size="sm" onClick={() => openDepositModal()} className="font-semibold text-xs">
              <ArrowDownRight className="w-3.5 h-3.5" />{t('wallet.deposit')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setWithdrawModal({ open: true })} className="text-xs font-semibold">
              <ArrowUpRight className="w-3.5 h-3.5 text-[#f6465d]" />{t('wallet.withdraw')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setTransferModal({ open: true })} className="text-xs font-semibold">
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#f5b642]" />{t('wallet.transfer')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard
          title={t('wallet.estTotalEquity')}
          badge={<Wallet className="w-4 h-4 text-[#f5b642]" />}
          value={<div><div>{formatDisplayCurrency(totalUsd, baseCurrency)}</div><div className="text-xs font-normal text-[#848e9c] mt-1">≈ {totalBtc} BTC</div></div>}
          subtitle={<><TrendingUp className="w-3 h-3 text-[#0ecb81]" /><span>{t('wallet.assetsTracked', { count: balances.length })}</span></>}
        />
        <StatCard
          title={t('wallet.availEquity')}
          badge={<span className="w-4 h-4 rounded-full bg-[#0ecb81]/20 flex items-center justify-center text-[#0ecb81]"><Check className="w-3 h-3" /></span>}
          value={<div><div>{formatDisplayCurrency(availableUsd, baseCurrency)}</div><div className="text-xs font-normal text-[#848e9c] mt-1">≈ {availableBtc} BTC</div></div>}
          subtitle={t('wallet.readyForTrading')}
        />
        <StatCard
          title={t('wallet.lockedEquity')}
          badge={<Lock className="w-4 h-4 text-[#f5b642]" />}
          value={<div><div>{formatDisplayCurrency(lockedUsd, baseCurrency)}</div><div className="text-xs font-normal text-[#848e9c] mt-1">≈ {lockedBtc} BTC</div></div>}
          subtitle={t('wallet.committedOrders')}
        />
      </div>

      <WalletAssetsTable balances={balances} markets={markets} isLoading={isLoading} onDeposit={openDepositModal} />

      <DepositHistoryTable deposits={deposits} isLoading={loadingDeposits} onOpenDeposit={() => openDepositModal()} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <WithdrawalHistoryTable onOpenWithdraw={() => setWithdrawModal({ open: true })} />
        <TransferHistoryTable onOpenTransfer={() => setTransferModal({ open: true })} />
      </div>

      <WalletBottomCards user={user} />

      {isDepositOpen && <DepositModal onClose={closeDepositModal} assets={depositAssets} initialAsset={depositInitialAsset} deposits={deposits} />}
      {withdrawModal.open && <WithdrawModal onClose={() => setWithdrawModal({ open: false })} balances={balances} initialAsset={withdrawModal.asset} />}
      {transferModal.open && <TransferModal onClose={() => setTransferModal({ open: false })} balances={balances} initialAsset={transferModal.asset} />}
    </div>
  );
}
