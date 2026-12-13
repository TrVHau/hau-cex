import { Check, Key, Lock, Mail, Smartphone } from 'lucide-react';
import type { UserPreferences } from '../../types';
import { Badge, Button, PreferenceToggleRow } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { ActiveSessionsCard } from './ActiveSessionsCard';

interface SecurityTabProps {
  email: string;
  twoFactorEnabled: boolean;
  notifLogin: boolean;
  onSavePref: (patch: Partial<UserPreferences>) => void;
  onOpenChangePassword: () => void;
  onOpenTwoFactor: () => void;
}

export function SecurityTab({
  email,
  twoFactorEnabled,
  notifLogin,
  onSavePref,
  onOpenChangePassword,
  onOpenTwoFactor,
}: SecurityTabProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-5">
      {/* 1. Secure Password Management Card */}
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-sm font-bold text-white mb-1">
              <Key className="w-4 h-4 text-[#f5b642]" />
              {t('profile.loginPwdTitle')}
            </div>
            <p className="text-xs text-[#848e9c]">{t('profile.loginPwdDesc')}</p>
          </div>
          <Badge variant="green" size="sm">
            <Check className="w-3 h-3 text-[#0ecb81]" />
            {t('profile.configured')}
          </Badge>
        </div>

        <div className="p-4 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#232933] flex items-center justify-center text-[#f5b642]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">{t('profile.pwdStatus')}</div>
              <div className="text-xs font-mono tracking-widest text-[#848e9c] mt-0.5">
                ••••••••••••••••
              </div>
            </div>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenChangePassword}
            className="text-xs font-semibold shrink-0 cursor-pointer"
          >
            {t('profile.changePassword')}
          </Button>
        </div>

        <PreferenceToggleRow
          title={t('profile.loginAlertsTitle')}
          description={t('profile.loginAlertsDesc')}
          checked={notifLogin}
          onChange={(checked) => onSavePref({ notifLogin: checked })}
          compact
        />
      </div>

      {/* 2. Two-Factor Authentication Card */}
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5">
        <div className="flex items-center gap-2.5 text-sm font-bold text-white mb-1">
          <Lock className="w-4 h-4 text-[#f5b642]" />
          {t('profile.twoFaSetup')}
        </div>
        <p className="text-xs text-[#848e9c] mb-4">{t('profile.twoFaDesc')}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-[#f5b642]" />
                <span className="text-xs font-bold text-white">{t('profile.googleAuthTitle')}</span>
              </div>
              <Badge variant={twoFactorEnabled ? 'green' : 'gray'} size="sm">
                {twoFactorEnabled ? t('profile.enabled') : t('profile.disabled')}
              </Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2">{t('profile.googleAuthDesc')}</div>
            <Button
              variant={twoFactorEnabled ? 'secondary' : 'primary'}
              size="xs"
              onClick={onOpenTwoFactor}
              className="w-fit self-end text-xs"
            >
              {twoFactorEnabled ? t('profile.manage') : t('profile.setup')}
            </Button>
          </div>

          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#0ecb81]" />
                <span className="text-xs font-bold text-white">{t('profile.registeredEmail')}</span>
              </div>
              <Badge variant="green" size="sm">{t('profile.activeBadge')}</Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2 break-all">
              {t('profile.primaryLoginId', { email })}
            </div>
            <span className="text-[10px] text-[#5e6673] self-end">{t('profile.lockedSecurity')}</span>
          </div>

          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between opacity-75">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-[#848e9c]" />
                <span className="text-xs font-bold text-white">{t('profile.smsAuth')}</span>
              </div>
              <Badge variant="gray" size="sm">{t('profile.notSupported')}</Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2">{t('profile.smsAuthDesc')}</div>
          </div>

          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between opacity-75">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Key className="w-4 h-4 text-[#848e9c]" />
                <span className="text-xs font-bold text-white">{t('profile.fidoTitle')}</span>
              </div>
              <Badge variant="gray" size="sm">{t('profile.notSupported')}</Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2">{t('profile.fidoDesc')}</div>
          </div>
        </div>
      </div>

      {/* 3. Real Active Sessions Card */}
      <ActiveSessionsCard />
    </div>
  );
}
