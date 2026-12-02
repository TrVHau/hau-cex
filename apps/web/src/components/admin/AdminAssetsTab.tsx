import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { adminApi } from '../../api/admin';
import { Card, Badge, Button, Spinner, CoinIcon, Input } from '../ui';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { AdminAsset } from '../../types';

interface AdminAssetsTabProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

interface AssetFormState {
  mode: 'create' | 'edit';
  assetId?: string;
  symbol: string;
  name: string;
  decimals: string;
  contractAddress: string;
  withdrawalFee: string;
  minWithdrawal: string;
  dailyWithdrawalLimit: string;
  depositEnabled: boolean;
  tradingEnabled: boolean;
  withdrawalEnabled: boolean;
}

const DEFAULT_FORM: AssetFormState = {
  mode: 'create',
  symbol: '',
  name: '',
  decimals: '6',
  contractAddress: '',
  withdrawalFee: '0',
  minWithdrawal: '0',
  dailyWithdrawalLimit: '',
  depositEnabled: true,
  tradingEnabled: true,
  withdrawalEnabled: true,
};

export function AdminAssetsTab({ onSuccess, onError }: AdminAssetsTabProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [formState, setFormState] = useState<AssetFormState | null>(null);

  const {
    data: assetsPages,
    isLoading: loadingAssets,
    hasNextPage: hasNextAssets,
    isFetchingNextPage: fetchingNextAssets,
    fetchNextPage: fetchNextAssets,
  } = useInfiniteQuery({
    queryKey: ['admin', 'assets'],
    queryFn: ({ pageParam }) => adminApi.getAssets({ cursor: pageParam, limit: 20 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined,
  });

  const refreshAssets = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'assets'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
  };

  const activateAsset = useMutation({
    mutationFn: (id: string) => adminApi.activateAsset(id),
    onSuccess: () => {
      refreshAssets();
      onSuccess(t('admin.astActivatedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const deactivateAsset = useMutation({
    mutationFn: (id: string) => adminApi.deactivateAsset(id),
    onSuccess: () => {
      refreshAssets();
      onSuccess(t('admin.astDeactivatedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const saveAsset = useMutation({
    mutationFn: async (state: AssetFormState) => {
      const addr = state.contractAddress.trim() || null;
      const dailyLimit = state.dailyWithdrawalLimit.trim() || null;
      if (state.mode === 'create') {
        return adminApi.createAsset({
          symbol: state.symbol.trim().toUpperCase(),
          name: state.name.trim(),
          decimals: Number(state.decimals),
          ...(addr ? { contractAddress: addr } : {}),
          withdrawalFee: state.withdrawalFee.trim() || '0',
          minWithdrawal: state.minWithdrawal.trim() || '0',
          ...(dailyLimit ? { dailyWithdrawalLimit: dailyLimit } : {}),
          depositEnabled: state.depositEnabled,
          tradingEnabled: state.tradingEnabled,
          withdrawalEnabled: state.withdrawalEnabled,
        });
      }
      return adminApi.updateAsset(state.assetId!, {
        name: state.name.trim(),
        contractAddress: addr,
        withdrawalFee: state.withdrawalFee.trim() || '0',
        minWithdrawal: state.minWithdrawal.trim() || '0',
        dailyWithdrawalLimit: dailyLimit,
        depositEnabled: state.depositEnabled,
        tradingEnabled: state.tradingEnabled,
        withdrawalEnabled: state.withdrawalEnabled,
      });
    },
    onSuccess: (_, state) => {
      refreshAssets();
      setFormState(null);
      onSuccess(
        state.mode === 'create'
          ? t('admin.astCreatedMsg', { symbol: state.symbol.trim().toUpperCase() })
          : t('admin.astUpdatedMsg', { symbol: state.symbol }),
      );
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const openEdit = (asset: AdminAsset) => {
    setFormState({
      mode: 'edit',
      assetId: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      decimals: String(asset.decimals),
      contractAddress: asset.contractAddress ?? '',
      withdrawalFee: asset.withdrawalFee ?? '0',
      minWithdrawal: asset.minWithdrawal ?? '0',
      dailyWithdrawalLimit: asset.dailyWithdrawalLimit ?? '',
      depositEnabled: asset.depositEnabled,
      tradingEnabled: asset.tradingEnabled,
      withdrawalEnabled: asset.withdrawalEnabled ?? true,
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!formState) return;
    saveAsset.mutate(formState);
  };

  const assetItems = assetsPages?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <Card
        title={t('admin.assetsTitle')}
        noPadding
        action={
          <Button
            variant="primary"
            size="xs"
            onClick={() => setFormState({ ...DEFAULT_FORM })}
          >
            <Plus className="w-3.5 h-3.5" />
            {t('admin.createAsset')}
          </Button>
        }
      >
        {loadingAssets ? (
          <div className="p-8 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                    <th className="py-3 px-4 font-medium">SYMBOL</th>
                    <th className="py-3 px-4 font-medium">{t('admin.astColNameContract')}</th>
                    <th className="py-3 px-4 font-medium text-right">DECIMALS</th>
                    <th className="py-3 px-4 font-medium text-right">{t('admin.astColFeeMin')}</th>
                    <th className="py-3 px-4 font-medium">{t('admin.astColPermissions')}</th>
                    <th className="py-3 px-4 font-medium">{t('admin.wdColStatus')}</th>
                    <th className="py-3 px-4 font-medium text-right">{t('admin.wdColAction')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212a]">
                  {assetItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#5e6673]">
                        {t('admin.astEmpty')}
                      </td>
                    </tr>
                  ) : (
                    assetItems.map((asset) => (
                      <tr key={asset.id} className="hover:bg-[#1a1e26] transition-colors">
                        <td className="py-3 px-4 font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <CoinIcon symbol={asset.symbol} size="sm" />
                            <span>{asset.symbol}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#eaecef]">
                          <div>{asset.name}</div>
                          {asset.contractAddress && (
                            <div className="text-[10px] font-mono text-[#848e9c]">
                              {asset.contractAddress.slice(0, 10)}...{asset.contractAddress.slice(-6)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">
                          {asset.decimals}
                        </td>
                        <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">
                          <div>Fee: {asset.withdrawalFee ?? '0'}</div>
                          <div className="text-[10px] text-[#848e9c]">
                            Min: {asset.minWithdrawal ?? '0'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant={asset.depositEnabled ? 'blue' : 'gray'} size="sm">
                              Dep: {asset.depositEnabled ? 'ON' : 'OFF'}
                            </Badge>
                            <Badge variant={asset.tradingEnabled ? 'blue' : 'gray'} size="sm">
                              Trade: {asset.tradingEnabled ? 'ON' : 'OFF'}
                            </Badge>
                            <Badge variant={asset.withdrawalEnabled !== false ? 'blue' : 'gray'} size="sm">
                              Wd: {asset.withdrawalEnabled !== false ? 'ON' : 'OFF'}
                            </Badge>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {asset.status === 'ACTIVE' ? (
                            <Badge variant="green">ACTIVE</Badge>
                          ) : (
                            <Badge variant="gray">INACTIVE</Badge>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => openEdit(asset)}
                            >
                              <Pencil className="w-3 h-3" />
                              {t('common.edit')}
                            </Button>
                            {asset.status === 'ACTIVE' ? (
                              <Button
                                variant="danger"
                                size="xs"
                                onClick={() => deactivateAsset.mutate(asset.id)}
                                isLoading={
                                  deactivateAsset.isPending && deactivateAsset.variables === asset.id
                                }
                              >
                                {t('admin.astDisableBtn')}
                              </Button>
                            ) : (
                              <Button
                                variant="buy"
                                size="xs"
                                onClick={() => activateAsset.mutate(asset.id)}
                                isLoading={
                                  activateAsset.isPending && activateAsset.variables === asset.id
                                }
                              >
                                {t('admin.astEnableBtn')}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {hasNextAssets && (
              <div className="p-3 border-t border-[#232933] flex justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void fetchNextAssets()}
                  isLoading={fetchingNextAssets}
                >
                  {t('admin.astLoadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>

      {formState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#14171d] border border-[#2b3240] rounded-xl p-5 space-y-3 shadow-2xl"
          >
            <div className="text-sm font-bold text-white">
              {formState.mode === 'create'
                ? t('admin.astModalCreateTitle')
                : t('admin.astModalEditTitle', { symbol: formState.symbol })}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="SYMBOL"
                value={formState.symbol}
                disabled={formState.mode === 'edit'}
                required
                placeholder="SOL"
                onChange={(e) => setFormState({ ...formState, symbol: e.target.value })}
              />
              <Input
                label="DECIMALS"
                type="number"
                min="0"
                max="18"
                value={formState.decimals}
                disabled={formState.mode === 'edit'}
                required
                onChange={(e) => setFormState({ ...formState, decimals: e.target.value })}
              />
            </div>

            <Input
              label={t('admin.astNameLabel')}
              value={formState.name}
              required
              placeholder="Solana"
              onChange={(e) => setFormState({ ...formState, name: e.target.value })}
            />

            <Input
              label={t('admin.astContractLabel')}
              value={formState.contractAddress}
              placeholder="0x..."
              onChange={(e) => setFormState({ ...formState, contractAddress: e.target.value })}
            />

            <div className="grid grid-cols-3 gap-2">
              <Input
                label={t('admin.astWdFeeLabel')}
                type="number"
                step="any"
                min="0"
                value={formState.withdrawalFee}
                onChange={(e) => setFormState({ ...formState, withdrawalFee: e.target.value })}
              />
              <Input
                label={t('admin.astMinWdLabel')}
                type="number"
                step="any"
                min="0"
                value={formState.minWithdrawal}
                onChange={(e) => setFormState({ ...formState, minWithdrawal: e.target.value })}
              />
              <Input
                label="LIMIT 24H"
                type="number"
                step="any"
                min="0"
                placeholder={t('admin.astDailyLimitPlaceholder')}
                value={formState.dailyWithdrawalLimit}
                onChange={(e) => setFormState({ ...formState, dailyWithdrawalLimit: e.target.value })}
              />
            </div>

            <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#eaecef]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.depositEnabled}
                  onChange={(e) => setFormState({ ...formState, depositEnabled: e.target.checked })}
                  className="accent-[#f5b642]"
                />
                <span>Deposit</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.tradingEnabled}
                  onChange={(e) => setFormState({ ...formState, tradingEnabled: e.target.checked })}
                  className="accent-[#f5b642]"
                />
                <span>Trading</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.withdrawalEnabled}
                  onChange={(e) => setFormState({ ...formState, withdrawalEnabled: e.target.checked })}
                  className="accent-[#f5b642]"
                />
                <span>Withdrawal</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setFormState(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" size="sm" isLoading={saveAsset.isPending}>
                {formState.mode === 'create' ? t('admin.astSubmitCreate') : t('admin.saveChanges')}
              </Button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
