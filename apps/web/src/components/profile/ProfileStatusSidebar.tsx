import { CheckCircle2, Shield } from 'lucide-react';
import { Badge } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { ApiKeysPanel } from './ApiKeysPanel';

interface ProfileStatusSidebarProps {
  status?: string;
  twoFactorEnabled: boolean;
  sessionsCount: number;
  onSelectSecurityTab: () => void;
  onSelectInfoTab: () => void;
}

export function ProfileStatusSidebar({
  status,
  twoFactorEnabled,
  sessionsCount,
  onSelectSecurityTab,
  onSelectInfoTab,
}: ProfileStatusSidebarProps) {
  const { t } = useI18n();

  return (
    <div className="lg:col-span-4 space-y-5">
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <div className="text-sm font-bold text-white">{t('profile.accountStatusCard')}</div>
          <Badge variant={status === 'LOCKED' ? 'red' : 'green'} size="sm">
            {status ?? 'ACTIVE'}
          </Badge>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#848e9c]">{t('profile.twoFaProtection')}</span>
            <span
              className={`font-semibold flex items-center gap-1 ${
                twoFactorEnabled ? 'text-[#0ecb81]' : 'text-[#848e9c]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {twoFactorEnabled ? t('profile.enabled') : t('profile.disabled')}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-[#848e9c]">{t('profile.activeSessions')}</span>
            <span className="text-white font-numeric font-bold">{sessionsCount}</span>
          </div>

          <div className="pt-2 border-t border-[#1c212a] space-y-2 text-xs">
            <button
              onClick={onSelectSecurityTab}
              className="w-full flex items-center justify-between text-[#848e9c] hover:text-[#eaecef] py-1 cursor-pointer"
            >
              <span>{t('profile.securityCenter')}</span>
              <span>→</span>
            </button>
            <button
              onClick={onSelectInfoTab}
              className="w-full flex items-center justify-between text-[#848e9c] hover:text-[#eaecef] py-1 cursor-pointer"
            >
              <span>{t('profile.accountDetails')}</span>
              <span>→</span>
            </button>
          </div>
        </div>
      </div>

      <ApiKeysPanel />

      <div className="bg-gradient-to-br from-[#1b2028] to-[#14171d] border border-[#f5b642]/30 rounded-xl p-5">
        <div className="flex items-center justify-between mb-1">
          <div className="text-sm font-bold text-[#f5b642]">{t('profile.referralTitle')}</div>
          <Badge variant="gray" size="sm">{t('profile.comingSoon')}</Badge>
        </div>
        <p className="text-xs text-[#848e9c]">{t('profile.referralDesc')}</p>
      </div>

      <div className="text-center text-[10px] text-[#5e6673] flex items-center justify-center gap-1.5">
        <Shield className="w-3.5 h-3.5" />
        {t('profile.securityFooter')}
      </div>
    </div>
  );
}
