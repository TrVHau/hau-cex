import { useState } from 'react';
import { Bell, Lock, Settings, User as UserIcon } from 'lucide-react';
import {
  useCurrentUser,
  useLogout,
  usePreferences,
  useSessions,
  useUpdatePreferences,
} from '../hooks/useAuth';
import { PillTabs } from '../components/ui';
import { ProfileBanner } from '../components/profile/ProfileBanner';
import { ProfileStatusSidebar } from '../components/profile/ProfileStatusSidebar';
import { TwoFactorModal } from '../components/profile/TwoFactorModal';
import { SecurityTab } from '../components/profile/SecurityTab';
import { AccountInfoTab } from '../components/profile/AccountInfoTab';
import { NotificationsTab, SystemPreferencesTab } from '../components/profile/PreferencesTabs';
import { WebhooksPanel } from '../components/profile/WebhooksPanel';
import { ChangePasswordModal } from '../components/profile/ChangePasswordModal';
import { EditProfileModal } from '../components/profile/EditProfileModal';
import type { UserPreferences } from '../types';
import { useI18n } from '../lib/i18nContext';

export function ProfilePage() {
  const { t } = useI18n();
  const { data: user } = useCurrentUser();
  const logout = useLogout();
  const { data: sessions = [] } = useSessions();
  const { data: preferences } = usePreferences();
  const updatePreferences = useUpdatePreferences();

  const [activeTab, setActiveTab] = useState<'SECURITY' | 'INFO' | 'NOTIF' | 'PREF'>('SECURITY');

  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isTwoFactorOpen, setIsTwoFactorOpen] = useState(false);
  const [prefsSavedMsg, setPrefsSavedMsg] = useState<string | null>(null);

  const savePrefPatch = (patch: Partial<UserPreferences>) => {
    updatePreferences.mutate(patch, {
      onSuccess: () => {
        setPrefsSavedMsg(t('profile.prefSaved'));
        window.setTimeout(() => setPrefsSavedMsg(null), 1800);
      },
    });
  };

  const displayName = user?.fullName || (user?.email ? user.email.split('@')[0] : 'Trader');
  const email = user?.email ?? 'trader@haucex.io';
  const role = user?.role ?? 'USER';
  const userId = user?.userId || (user as { id?: string })?.id || 'Unknown';
  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      })
    : 'July 2026';

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <ProfileBanner
        displayName={displayName}
        email={email}
        userId={userId}
        role={role}
        memberSince={memberSince}
        onSignOut={() => logout.mutate()}
        onEditProfile={() => setIsEditProfileOpen(true)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-5">
          <PillTabs
            activeKey={activeTab}
            onChange={setActiveTab}
            tabs={([
              { key: 'SECURITY', label: t('profile.tabSecurity'), icon: Lock },
              { key: 'INFO', label: t('profile.tabInfo'), icon: UserIcon },
              { key: 'NOTIF', label: t('profile.tabNotif'), icon: Bell },
              { key: 'PREF', label: t('profile.tabPref'), icon: Settings },
            ] as const).map(({ key, label, icon: Icon }) => ({
              key,
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </span>
              ),
            }))}
          />

          {activeTab === 'SECURITY' && (
            <SecurityTab
              email={email}
              twoFactorEnabled={Boolean(user?.twoFactorEnabled)}
              notifLogin={preferences?.notifLogin ?? true}
              onSavePref={savePrefPatch}
              onOpenChangePassword={() => setIsChangePasswordOpen(true)}
              onOpenTwoFactor={() => setIsTwoFactorOpen(true)}
            />
          )}

          {activeTab === 'INFO' && (
            <AccountInfoTab
              displayName={displayName}
              email={email}
              role={role}
              userId={userId}
              createdAt={user?.createdAt}
              lastLoginAt={user?.lastLoginAt}
              onOpenEditProfile={() => setIsEditProfileOpen(true)}
            />
          )}

          {activeTab === 'NOTIF' && (
            <div className="space-y-5">
              <NotificationsTab
                preferences={preferences}
                savedMsg={prefsSavedMsg}
                onSavePref={savePrefPatch}
              />
              <WebhooksPanel />
            </div>
          )}

          {activeTab === 'PREF' && (
            <SystemPreferencesTab
              preferences={preferences}
              savedMsg={prefsSavedMsg}
              onSavePref={savePrefPatch}
            />
          )}
        </div>

        <ProfileStatusSidebar
          status={user?.status}
          twoFactorEnabled={Boolean(user?.twoFactorEnabled)}
          sessionsCount={sessions.length}
          onSelectSecurityTab={() => setActiveTab('SECURITY')}
          onSelectInfoTab={() => setActiveTab('INFO')}
        />
      </div>

      {isTwoFactorOpen && (
        <TwoFactorModal
          enabled={Boolean(user?.twoFactorEnabled)}
          onClose={() => setIsTwoFactorOpen(false)}
        />
      )}

      {isChangePasswordOpen && (
        <ChangePasswordModal onClose={() => setIsChangePasswordOpen(false)} />
      )}

      {isEditProfileOpen && (
        <EditProfileModal
          currentFullName={user?.fullName || ''}
          email={email}
          onClose={() => setIsEditProfileOpen(false)}
        />
      )}
    </div>
  );
}
