import { useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import {
  Landmark,
  BarChart2,
  Coins,
  Users,
  RefreshCw,
  Shield,
  ArrowUpRight,
  FileText,
  ExternalLink,
} from 'lucide-react';
import { Badge, Button, Alert } from '../components/ui';
import { AdminTreasuryTab } from '../components/admin/AdminTreasuryTab';
import { AdminWithdrawalsTab } from '../components/admin/AdminWithdrawalsTab';
import { AdminMarketsTab } from '../components/admin/AdminMarketsTab';
import { AdminAssetsTab } from '../components/admin/AdminAssetsTab';
import { AdminUsersTab } from '../components/admin/AdminUsersTab';
import { AdminAuditTab } from '../components/admin/AdminAuditTab';
import { useI18n } from '../lib/i18nContext';

type AdminTab = 'treasury' | 'markets' | 'assets' | 'users' | 'withdrawals' | 'audit';

const API_DOCS_URL = (() => {
  const apiUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000/api/v1';
  return `${apiUrl.replace(/\/api\/v1\/?$/, '')}/api/docs`;
})();

export function AdminPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<AdminTab>('treasury');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const isFetchingTreasury =
    useIsFetching({ queryKey: ['admin', 'treasury', 'overview'] }) > 0;

  const handleSuccess = (message: string) => {
    setActionError(null);
    setActionSuccess(message);
  };

  const handleError = (message: string) => {
    setActionSuccess(null);
    setActionError(message);
  };

  const tabs: Array<{ key: AdminTab; label: string; icon: typeof Landmark }> = [
    { key: 'treasury', label: t('admin.tabTreasury'), icon: Landmark },
    { key: 'withdrawals', label: t('admin.tabWithdrawals'), icon: ArrowUpRight },
    { key: 'markets', label: t('admin.tabMarkets'), icon: BarChart2 },
    { key: 'assets', label: t('admin.tabAssets'), icon: Coins },
    { key: 'users', label: t('admin.tabUsers'), icon: Users },
    { key: 'audit', label: t('admin.tabAudit'), icon: FileText },
  ];

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <Shield className="w-6 h-6 text-[#f5b642]" />
            <span>{t('admin.title')}</span>
            <Badge variant="yellow">ADMIN</Badge>
          </h1>
          <p className="text-xs text-[#848e9c] mt-1">
            {t('admin.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={API_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1e232d] hover:bg-[#282f3c] text-[#eaecef] border border-[#2b3240] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#f5b642]" />
            {t('admin.openApiDocs')}
          </a>
          {activeTab === 'treasury' && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void queryClient.invalidateQueries({ queryKey: ['admin', 'treasury'] });
              }}
              isLoading={isFetchingTreasury}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('admin.refreshData')}
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <Alert
          type="error"
          message={actionError}
          onClose={() => setActionError(null)}
        />
      )}
      {actionSuccess && (
        <Alert
          type="success"
          message={actionSuccess}
          onClose={() => setActionSuccess(null)}
        />
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#232933]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2.5 text-sm font-medium flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#f5b642] border-[#f5b642]'
                  : 'text-[#848e9c] border-transparent hover:text-[#eaecef]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'treasury' && <AdminTreasuryTab />}
      {activeTab === 'withdrawals' && (
        <AdminWithdrawalsTab onSuccess={handleSuccess} onError={handleError} />
      )}
      {activeTab === 'markets' && (
        <AdminMarketsTab onSuccess={handleSuccess} onError={handleError} />
      )}
      {activeTab === 'assets' && (
        <AdminAssetsTab onSuccess={handleSuccess} onError={handleError} />
      )}
      {activeTab === 'users' && (
        <AdminUsersTab onSuccess={handleSuccess} onError={handleError} />
      )}
      {activeTab === 'audit' && <AdminAuditTab />}
    </div>
  );
}
