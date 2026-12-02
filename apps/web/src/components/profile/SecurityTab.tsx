import {
  Smartphone,
  Mail,
  Key,
  Lock,
  Laptop,
  Check,
  Clock,
  Trash2,
} from 'lucide-react';
import {
  useSessions,
  useRevokeSession,
  useRevokeAllOtherSessions,
} from '../../hooks/useAuth';
import type { UserPreferences } from '../../types';
import { Button, Badge } from '../ui';
import { useI18n } from '../../lib/i18nContext';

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
  const { data: sessions = [], isLoading: isLoadingSessions } = useSessions();
  const revokeSessionMutation = useRevokeSession();
  const revokeAllOtherSessionsMutation = useRevokeAllOtherSessions();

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
            <p className="text-xs text-[#848e9c]">
              {t('profile.loginPwdDesc')}
            </p>
          </div>
          <Badge variant="green" size="sm">
            <Check className="w-3 h-3 text-[#0ecb81]" />
            {t('profile.configured')}
          </Badge>
        </div>

        {/* Secure display: Masked dots, no password exposure */}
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

        <div className="flex items-center justify-between p-3 bg-[#1b2028] rounded-lg border border-[#282f3c]">
          <div>
            <div className="text-xs font-semibold text-white">{t('profile.loginAlertsTitle')}</div>
            <div className="text-[10px] text-[#848e9c]">
              {t('profile.loginAlertsDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={notifLogin}
            onChange={(e) => onSavePref({ notifLogin: e.target.checked })}
            className="accent-[#f5b642] w-4 h-4 cursor-pointer"
          />
        </div>
      </div>

      {/* 2. Two-Factor Authentication Card */}
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5">
        <div className="flex items-center gap-2.5 text-sm font-bold text-white mb-1">
          <Lock className="w-4 h-4 text-[#f5b642]" />
          {t('profile.twoFaSetup')}
        </div>
        <p className="text-xs text-[#848e9c] mb-4">
          {t('profile.twoFaDesc')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Google Auth */}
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
            <div className="text-[11px] text-[#848e9c] my-2">
              {t('profile.googleAuthDesc')}
            </div>
            <Button
              variant={twoFactorEnabled ? 'secondary' : 'primary'}
              size="xs"
              onClick={onOpenTwoFactor}
              className="w-fit self-end text-xs"
            >
              {twoFactorEnabled ? t('profile.manage') : t('profile.setup')}
            </Button>
          </div>

          {/* Email Account */}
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

          {/* SMS Auth */}
          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between opacity-75">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-[#848e9c]" />
                <span className="text-xs font-bold text-white">{t('profile.smsAuth')}</span>
              </div>
              <Badge variant="gray" size="sm">{t('profile.notSupported')}</Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2">
              {t('profile.smsAuthDesc')}
            </div>
          </div>

          {/* Security Key */}
          <div className="p-3.5 bg-[#1b2028] rounded-xl border border-[#282f3c] flex flex-col justify-between opacity-75">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Key className="w-4 h-4 text-[#848e9c]" />
                <span className="text-xs font-bold text-white">{t('profile.fidoTitle')}</span>
              </div>
              <Badge variant="gray" size="sm">{t('profile.notSupported')}</Badge>
            </div>
            <div className="text-[11px] text-[#848e9c] my-2">
              {t('profile.fidoDesc')}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Real Active Sessions Card */}
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2.5 text-sm font-bold text-white">
            <Laptop className="w-4 h-4 text-[#f5b642]" />
            {t('profile.activeSessionsTitle', { count: sessions.length })}
          </div>
          {sessions.filter((s) => !s.isCurrent).length > 0 && (
            <button
              onClick={() => revokeAllOtherSessionsMutation.mutate()}
              disabled={revokeAllOtherSessionsMutation.isPending}
              className="text-xs font-bold text-[#f6465d] hover:underline cursor-pointer disabled:opacity-50"
            >
              {revokeAllOtherSessionsMutation.isPending
                ? t('profile.revoking')
                : t('profile.revokeAllOther')}
            </button>
          )}
        </div>
        <p className="text-xs text-[#848e9c] mb-4">
          {t('profile.sessionsDesc')}
        </p>

        {isLoadingSessions ? (
          <div className="p-4 text-center text-xs text-[#848e9c]">
            {t('profile.loadingSessions')}
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-4 text-center text-xs text-[#848e9c]">
            {t('profile.noSessions')}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {[...sessions]
              .sort(
                (a, b) =>
                  Number(b.isCurrent) - Number(a.isCurrent) ||
                  new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
              )
              .map((sess) => (
              <div
                key={sess.id}
                className="p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Laptop
                    className={`w-5 h-5 shrink-0 ${
                      sess.isCurrent ? 'text-[#0ecb81]' : 'text-[#848e9c]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                      {sess.isCurrent ? t('profile.currentSession') : t('profile.activeSession')}
                      {sess.isCurrent && (
                        <Badge variant="green" size="sm">
                          {t('profile.currentDevice')}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[10px] text-[#848e9c] flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>{t('profile.startedAt', { time: new Date(sess.createdAt).toLocaleString() })}</span>
                      <span>•</span>
                      <span className="font-mono text-[#5e6673]">
                        ID: {sess.id.slice(0, 8)}...
                      </span>
                    </div>
                  </div>
                </div>

                {!sess.isCurrent && (
                  <button
                    onClick={() => revokeSessionMutation.mutate(sess.id)}
                    disabled={revokeSessionMutation.isPending}
                    className="text-xs font-semibold text-[#f6465d] hover:underline cursor-pointer flex items-center gap-1 p-1.5 rounded hover:bg-[#f6465d]/10 transition-colors shrink-0"
                    title={t('profile.revokeTitle')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('profile.revoke')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
