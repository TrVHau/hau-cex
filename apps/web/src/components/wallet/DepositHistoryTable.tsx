import { Clock } from 'lucide-react';
import { Badge, Button, LoadingState } from '../ui';
import { formatDateTime, formatDecimal, getDepositStatusMeta, truncateMiddle } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { DepositIntent } from '../../types';

interface DepositHistoryTableProps {
  deposits: DepositIntent[];
  isLoading: boolean;
  onOpenDeposit: () => void;
}

export function DepositHistoryTable({
  deposits,
  isLoading,
  onOpenDeposit,
}: DepositHistoryTableProps) {
  const { t } = useI18n();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[#232933] flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Clock className="w-4 h-4 text-[#f5b642]" />
          {t('wallet.recentDeposits')}
          <span className="text-xs font-normal text-[#5e6673]">({deposits.length})</span>
        </div>
        <Button variant="outline" size="xs" onClick={onOpenDeposit}>
          {t('wallet.newDepositIntent')}
        </Button>
      </div>

      {isLoading ? (
        <LoadingState />
      ) : deposits.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#5e6673]">{t('wallet.noDeposits')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#5e6673] border-b border-[#232933] bg-[#0e1116]">
                <th className="py-2.5 px-4 text-left font-medium">{t('wallet.colCreatedAt')}</th>
                <th className="py-2.5 px-4 text-left font-medium">{t('wallet.colAsset')}</th>
                <th className="py-2.5 px-4 text-right font-medium">{t('wallet.colAmount')}</th>
                <th className="py-2.5 px-4 text-left font-medium">{t('wallet.colStatus')}</th>
                <th className="py-2.5 px-4 text-left font-medium">{t('wallet.colAccountRef')}</th>
                <th className="py-2.5 px-4 text-left font-medium">{t('wallet.colTxHash')}</th>
                <th className="py-2.5 px-4 text-right font-medium">{t('wallet.colExpires')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2028] font-numeric">
              {deposits.slice(0, 10).map((dep) => {
                const meta = getDepositStatusMeta(dep.status);
                return (
                  <tr key={dep.depositId} className="hover:bg-[#1a1e26]">
                    <td className="py-2.5 px-4 text-[#848e9c] font-sans">
                      {formatDateTime(dep.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-white font-sans">{dep.asset}</td>
                    <td className="py-2.5 px-4 text-right text-[#eaecef]">
                      {dep.amount ? formatDecimal(dep.amount, 6) : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-sans">
                      <Badge variant={meta.variant} size="sm">
                        {meta.label}
                        {dep.confirmationCount !== undefined && dep.status === 'CONFIRMING'
                          ? ` (${dep.confirmationCount})`
                          : ''}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#848e9c]">
                      {truncateMiddle(dep.accountReference)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#848e9c]">
                      {dep.txHash ? truncateMiddle(dep.txHash) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right text-[#848e9c] font-sans">
                      {formatDateTime(dep.expiresAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
