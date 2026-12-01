import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { adminApi } from '../../api/admin';
import { Card, Badge, Button, Spinner } from '../ui';
import { formatDateTime } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

function getActionVariant(action: string): 'green' | 'red' | 'yellow' | 'blue' | 'purple' | 'gray' {
  if (action.includes('CREATED') || action.includes('ACTIVATED') || action.includes('COMPLETED') || action.includes('OPENED') || action.includes('UNLOCKED')) {
    return 'green';
  }
  if (action.includes('SUSPENDED') || action.includes('LOCKED') || action.includes('REJECTED') || action.includes('DEACTIVATED')) {
    return 'red';
  }
  if (action.includes('UPDATED')) {
    return 'blue';
  }
  return 'gray';
}

export function AdminAuditTab() {
  const { t } = useI18n();
  const [targetTypeFilter, setTargetTypeFilter] = useState<string>('');

  const {
    data: pages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ['admin', 'audit-logs', targetTypeFilter || 'ALL'],
    queryFn: ({ pageParam }) =>
      adminApi.getAuditLogs({
        targetType: targetTypeFilter || undefined,
        cursor: pageParam,
        limit: 25,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined,
  });

  const logs = pages?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card
      title={t('admin.auditTitle')}
      noPadding
      action={
        <div className="flex items-center gap-1.5 text-xs">
          {(['', 'ASSET', 'TRADING_PAIR', 'USER', 'WITHDRAWAL'] as const).map((targetType) => (
            <button
              key={targetType || 'ALL'}
              type="button"
              onClick={() => setTargetTypeFilter(targetType)}
              className={`px-2.5 py-1 rounded border font-medium transition-colors cursor-pointer ${
                targetTypeFilter === targetType
                  ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                  : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
              }`}
            >
              {targetType || t('admin.auditAllTypes')}
            </button>
          ))}
        </div>
      }
    >
      {isLoading ? (
        <div className="p-8 flex justify-center">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                  <th className="py-3 px-4 font-medium">{t('admin.colTime')}</th>
                  <th className="py-3 px-4 font-medium">ADMIN</th>
                  <th className="py-3 px-4 font-medium">{t('admin.audColAction')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.audColTarget')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.audColDiffReason')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#5e6673]">
                      {t('admin.auditEmpty')}
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#1a1e26] transition-colors align-top">
                      <td className="py-3 px-4 text-[#848e9c] whitespace-nowrap font-numeric">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-white font-medium">
                        {log.adminEmail}
                      </td>
                      <td className="py-3 px-4">
                        <Badge variant={getActionVariant(log.action)} size="sm">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-[#eaecef]">
                        <div className="font-semibold">{log.targetType}</div>
                        <div className="text-[10px] font-mono text-[#848e9c]">
                          {log.targetId.slice(0, 12)}...
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[11px] font-mono text-[#b7bdc6] max-w-md break-words">
                        {log.reason && (
                          <div className="text-[#f5b642] font-sans mb-1">
                            {t('admin.audReasonPrefix')} {log.reason}
                          </div>
                        )}
                        {log.before && (
                          <div className="text-[#848e9c]">
                            <span className="text-[#f6465d]">{t('admin.audBeforeLabel')}</span> {JSON.stringify(log.before)}
                          </div>
                        )}
                        {log.after && (
                          <div>
                            <span className="text-[#0ecb81]">{t('admin.audAfterLabel')}</span> {JSON.stringify(log.after)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {hasNextPage && (
            <div className="p-3 border-t border-[#232933] flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void fetchNextPage()}
                isLoading={isFetchingNextPage}
              >
                {t('admin.audLoadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
