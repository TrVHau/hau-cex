import { Edit3, LogOut, ShieldCheck } from 'lucide-react';
import { Badge, Button, CopyButton } from '../ui';
import { useI18n } from '../../lib/i18nContext';

interface ProfileBannerProps {
  displayName: string;
  email: string;
  userId: string;
  role: string;
  memberSince: string;
  onSignOut: () => void;
  onEditProfile: () => void;
}

export function ProfileBanner({
  displayName,
  email,
  userId,
  role,
  memberSince,
  onSignOut,
  onEditProfile,
}: ProfileBannerProps) {
  const { t } = useI18n();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-2xl p-6 relative overflow-hidden">
      <div className="absolute top-0 right-0 w-96 h-48 bg-gradient-to-l from-[#f5b642]/10 to-transparent pointer-events-none" />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
        <div className="flex items-center gap-5">
          <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-[#f5b642] to-[#ffda85] text-black font-black text-2xl flex items-center justify-center shadow-lg shrink-0">
            {displayName.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-white tracking-tight">{displayName}</h1>
              <Badge variant="yellow" size="sm">
                <ShieldCheck className="w-3 h-3 text-[#f5b642]" />
                {t('profile.verified')}
              </Badge>
            </div>
            <div className="text-xs text-[#848e9c] mt-1 flex items-center gap-2">
              <span>{email}</span>
              <span>•</span>
              <span>UID: {userId.slice(0, 8)}...</span>
              <CopyButton value={userId} title={t('profile.copyUidTitle')} />
            </div>
            <div className="text-[11px] text-[#5e6673] mt-1 tracking-wider uppercase font-semibold">
              {t('profile.memberSince', { date: memberSince, role })}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={onSignOut}
            className="text-xs cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t('nav.signOut')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={onEditProfile}
            className="text-xs font-bold cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            {t('profile.editProfile')}
          </Button>
        </div>
      </div>
    </div>
  );
}
