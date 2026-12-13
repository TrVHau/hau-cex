import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, CheckCircle2, XCircle } from 'lucide-react';
import { adminApi } from '../../api/admin';
import { invalidateQueryKeys, useCursorInfiniteQuery } from '../../hooks/useApi';
import { Badge, Button, Card, EmptyTableRow, LoadMoreFooter, LoadingState, PillTabs } from '../ui';
import {
  formatDateTime,
  formatDecimal,
  getWithdrawalStatusVariant,
  parseApiError,
  truncateMiddle,
} from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { WithdrawalStatus } from '../../types';

interface AdminWithdrawalsTabProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

export function AdminWithdrawalsTab({ onSuccess, onError }: AdminWithdrawalsTabProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [withdrawalStatusFilter, setWithdrawalStatusFilter] = useState<WithdrawalStatus | ''>('');

  const {
    data: withdrawalsPages,
    isLoading: loadingWithdrawals,
    hasNextPage: hasNextWithdrawals,
    isFetchingNextPage: fetchingNextWithdrawals,
    fetchNextPage: fetchNextWithdrawals,
  } = useCursorInfiniteQuery({
    queryKey: ['admin', 'withdrawals', withdrawalStatusFilter],
    queryFn: (cursor) =>
      adminApi.getWithdrawals({
        status: withdrawalStatusFilter || undefined,
        cursor,
        limit: 20,
      }),
  });

  const refresh = () =>
    invalidateQueryKeys(
      queryClient,
      ['admin', 'withdrawals'],
      ['admin', 'treasury'],
      ['admin', 'audit-logs'],
      ['wallets'],
    );

  const completeWithdrawal = useMutation({
    mutationFn: ({ id, txHash }: { id: string; txHash?: string }) =>
      adminApi.completeWithdrawal(id, txHash),
    onSuccess: () => {
      refresh();
      onSuccess(t('admin.wdApprovedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const rejectWithdrawal = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      adminApi.rejectWithdrawal(id, reason),
    onSuccess: () => {
      refresh();
      onSuccess(t('admin.wdRejectedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const withdrawalItems = withdrawalsPages?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card noPadding className="overflow-hidden">
      <div className="p-4 border-b border-[#232933] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <ArrowUpRight className="w-4 h-4 text-[#f6465d]" />
            {t('admin.wdMgmtTitle', { count: withdrawalItems.length })}
          </h2>
          <p className="text-xs text-[#848e9c] mt-0.5">
            {t('admin.wdMgmtDesc')}
          </p>
        </div>
        <PillTabs
          compact
          activeKey={withdrawalStatusFilter}
          onChange={setWithdrawalStatusFilter}
          tabs={(['', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const).map((st) => ({
            key: st,
            label: st || t('common.all'),
          }))}
        />
      </div>

      {loadingWithdrawals ? (
        <LoadingState className="py-12" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                  <th className="py-3 px-4 font-medium">{t('admin.colTime')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.wdColUser')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.colAsset')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.wdColQty')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.wdColDest')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.wdColStatus')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.wdColAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {withdrawalItems.length === 0 ? (
                  <EmptyTableRow colSpan={7} message={t('admin.wdEmpty')} className="py-10" />
                ) : (
                  withdrawalItems.map((w) => (
                    <tr key={w.id} className="hover:bg-[#1a1e26]">
                      <td className="py-3 px-4 text-[#848e9c]">{formatDateTime(w.createdAt)}</td>
                      <td className="py-3 px-4 text-white font-medium">{w.userEmail}</td>
                      <td className="py-3 px-4 font-bold text-white">{w.assetSymbol}</td>
                      <td className="py-3 px-4 text-right font-mono text-white">
                        {formatDecimal(w.amount, 6)}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#848e9c]">{w.toAddress}</td>
                      <td className="py-3 px-4">
                        <Badge variant={getWithdrawalStatusVariant(w.status)}>
                          {w.status}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {w.status === 'PENDING' || w.status === 'PROCESSING' ? (
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="primary"
                              size="xs"
                              onClick={() => {
                                const txHash = window.prompt(t('admin.wdPromptTx'));
                                if (txHash !== null) {
                                  completeWithdrawal.mutate({
                                    id: w.id,
                                    txHash: txHash.trim() || undefined,
                                  });
                                }
                              }}
                              isLoading={
                                completeWithdrawal.isPending && completeWithdrawal.variables?.id === w.id
                              }
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {t('admin.wdApproveBtn')}
                            </Button>
                            <Button
                              variant="danger"
                              size="xs"
                              onClick={() => {
                                const reason = window.prompt(t('admin.wdPromptReject'));
                                if (reason !== null) {
                                  rejectWithdrawal.mutate({
                                    id: w.id,
                                    reason: reason.trim() || undefined,
                                  });
                                }
                              }}
                              isLoading={
                                rejectWithdrawal.isPending && rejectWithdrawal.variables?.id === w.id
                              }
                            >
                              <XCircle className="w-3 h-3" />
                              {t('admin.wdRejectBtn')}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[#5e6673] font-mono">
                            {w.txHash ? truncateMiddle(w.txHash, 10, 0) : (w.failureReason ?? '—')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <LoadMoreFooter
            hasNextPage={hasNextWithdrawals}
            isFetchingNextPage={fetchingNextWithdrawals}
            onLoadMore={() => { void fetchNextWithdrawals(); }}
            label={t('admin.wdLoadMore')}
          />
        </>
      )}
    </Card>
  );
}
