import { ArrowLeftRight } from 'lucide-react';
import { Badge, Button, LoadingState } from '../ui';
import { useTransfers } from '../../hooks/useApi';
import { formatDateTime, formatDecimal } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

interface TransferHistoryTableProps {
  onOpenTransfer: () => void;
}

export function TransferHistoryTable({ onOpenTransfer }: TransferHistoryTableProps) {
  const { t } = useI18n();
  const { data: transfers = [], isLoading } = useTransfers();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[#232933] flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <ArrowLeftRight className="w-4 h-4 text-[#f5b642]" />
          {t('wallet.recentTransfers')}
          <span className="text-xs font-normal text-[#5e6673]">({transfers.length})</span>
        </div>
        <Button variant="outline" size="xs" onClick={onOpenTransfer}>
          {t('wallet.btnTransferShort')}
        </Button>
      </div>
      {isLoading ? (
        <LoadingState />
      ) : transfers.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#5e6673]">{t('wallet.noTransfers')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#5e6673] border-b border-[#232933] bg-[#0e1116]">
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colTime')}</th>
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colDir')}</th>
                <th className="py-2 px-3 text-left font-medium">{t('wallet.colPeerEmail')}</th>
                <th className="py-2 px-3 text-right font-medium">{t('wallet.colAmount')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2028] font-numeric">
              {transfers.slice(0, 8).map((item) => (
                <tr key={item.id} className="hover:bg-[#1a1e26]">
                  <td className="py-2 px-3 text-[#848e9c] font-sans">
                    {formatDateTime(item.createdAt)}
                  </td>
                  <td className="py-2 px-3 font-sans">
                    <Badge variant={item.direction === 'IN' ? 'green' : 'yellow'} size="sm">
                      {item.direction}
                    </Badge>
                  </td>
                  <td className="py-2 px-3 text-[#eaecef] font-sans truncate max-w-[160px]">
                    {item.direction === 'OUT' ? item.recipientEmail : item.senderEmail}
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-semibold ${
                      item.direction === 'IN' ? 'text-[#0ecb81]' : 'text-[#f6465d]'
                    }`}
                  >
                    {item.direction === 'IN' ? '+' : '-'}
                    {formatDecimal(item.amount, 6)} {item.assetSymbol}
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
