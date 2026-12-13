import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Alert, Badge, Button, LoadingState } from '../ui';
import { useCancelWithdrawal, useWithdrawals } from '../../hooks/useApi';
import {
  formatDateTime,
  formatDecimal,
  getWithdrawalStatusVariant,
  parseApiError,
  truncateMiddle,
} from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

interface WithdrawalHistoryTableProps {
  onOpenWithdraw: () => void;
}

export function WithdrawalHistoryTable({ onOpenWithdraw }: WithdrawalHistoryTableProps) {
  const { t } = useI18n();
  const { data: withdrawals = [], isLoading } = useWithdrawals();
  const cancelWithdrawal = useCancelWithdrawal();
  const [cancelError, setCancelError] = useState<string | null>(null);

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[#232933] flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <ArrowUpRight className="w-4 h-4 text-[#f6465d]" />
          {t('wallet.recentWithdrawals')}
          <span className="text-xs font-normal text-[#5e6673]">({withdrawals.length})</span>
        </div>
        <Button variant="outline" size="xs" onClick={onOpenWithdraw}>
          {t('wallet.btnWithdrawShort')}
        </Button>
      </div>
      {cancelError && (
        <Alert
          type="error"
          message={cancelError}
          onClose={() => setCancelError(null)}
          className="m-3"
        />
      )}
      {isLoading ? (
        <LoadingState />
      ) : withdrawals.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#5e6673]">{t('wallet.noWithdrawals')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#5e6673] border-b border-[#232933] bg-[#0e1116]">
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colTime')}</th>
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colAsset')}</th>
                <th className="py-2 px-3 text-right font-medium">{t('wallet.colAmount')}</th>
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colStatus')}</th>
                <th className="py-2 px-3 text-right font-medium">{t('wallet.colAction')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2028] font-numeric">
              {withdrawals.slice(0, 8).map((w) => (
                <tr key={w.id} className="hover:bg-[#1a1e26]">
                  <td className="py-2 px-3 text-[#848e9c] font-sans">
                    {formatDateTime(w.createdAt)}
                  </td>
                  <td className="py-2 px-3 font-bold text-white font-sans">{w.assetSymbol}</td>
                  <td className="py-2 px-3 text-right text-[#eaecef]">
                    {formatDecimal(w.amount, 6)}
                  </td>
                  <td className="py-2 px-3 font-sans">
                    <Badge variant={getWithdrawalStatusVariant(w.status)} size="sm">
                      {w.status}
                    </Badge>
                  </td>
                  <td className="py-2 px-3 text-right font-sans">
                    {w.status === 'PENDING' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelError(null);
                          cancelWithdrawal.mutate(w.id, {
                            onError: (err) => setCancelError(parseApiError(err)),
                          });
                        }}
                        disabled={cancelWithdrawal.isPending && cancelWithdrawal.variables === w.id}
                        className="text-xs text-[#f6465d] hover:underline cursor-pointer"
                      >
                        {t('common.cancel')}
                      </button>
                    ) : (
                      <span className="text-[#5e6673] font-mono text-[10px]">
                        {w.txHash ? truncateMiddle(w.txHash, 8, 0) : '—'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
