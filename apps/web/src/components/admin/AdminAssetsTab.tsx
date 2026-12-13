import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { adminApi } from '../../api/admin';
import { invalidateQueryKeys, useCursorInfiniteQuery } from '../../hooks/useApi';
import { Badge, Button, Card, CoinIcon, EmptyTableRow, LoadMoreFooter, LoadingState } from '../ui';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { AdminAsset } from '../../types';
import { AssetFormModal, type AssetFormState } from './AssetFormModal';

interface AdminAssetsTabProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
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
  } = useCursorInfiniteQuery({
    queryKey: ['admin', 'assets'],
    queryFn: (cursor) => adminApi.getAssets({ cursor, limit: 20 }),
  });

  const refreshAssets = () =>
    invalidateQueryKeys(queryClient, ['admin', 'assets'], ['admin', 'audit-logs']);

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
          <LoadingState />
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
                    <EmptyTableRow colSpan={7} message={t('admin.astEmpty')} />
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
                            <Badge
                              variant={asset.withdrawalEnabled !== false ? 'blue' : 'gray'}
                              size="sm"
                            >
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
                            <Button variant="secondary" size="xs" onClick={() => openEdit(asset)}>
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

            <LoadMoreFooter
              hasNextPage={hasNextAssets}
              isFetchingNextPage={fetchingNextAssets}
              onLoadMore={() => { void fetchNextAssets(); }}
              label={t('admin.astLoadMore')}
            />
          </>
        )}
      </Card>

      {formState && (
        <AssetFormModal
          formState={formState}
          isSubmitting={saveAsset.isPending}
          onChange={setFormState}
          onClose={() => setFormState(null)}
          onSubmit={handleSubmit}
        />
      )}
    </>
  );
}
