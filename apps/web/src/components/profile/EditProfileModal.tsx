import { useState } from 'react';
import { Edit3, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useUpdateProfile } from '../../hooks/useAuth';
import { Button, Modal } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import { parseApiError } from '../../lib/utils';

interface EditProfileModalProps {
  currentFullName: string;
  email: string;
  onClose: () => void;
}

export function EditProfileModal({ currentFullName, email, onClose }: EditProfileModalProps) {
  const { t } = useI18n();
  const updateProfileMutation = useUpdateProfile();
  const [fullNameInput, setFullNameInput] = useState(currentFullName);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);
    try {
      await updateProfileMutation.mutateAsync({ fullName: fullNameInput });
      setProfileSuccess(t('profile.editProfileSuccess'));
      setTimeout(() => {
        onClose();
      }, 1200);
    } catch (err: unknown) {
      setProfileError(parseApiError(err));
    }
  };

  return (
    <Modal
      onClose={onClose}
      title={t('profile.editProfile')}
      subtitle={t('profile.editProfileSubtitle')}
      icon={<Edit3 className="w-5 h-5" />}
      iconClassName="w-9 h-9 rounded-xl bg-[#f5b642]/10 text-[#f5b642]"
      maxWidthClassName="max-w-md"
      panelClassName="bg-[#14171d] border border-[#2b3240] rounded-2xl"
      backdropClassName="bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      bodyClassName="p-6"
      closeIconSize="md"
    >
      <form onSubmit={(e) => { void handleSave(e); }} className="space-y-4">
          {profileError && (
            <div className="p-3 bg-[#f6465d]/10 border border-[#f6465d]/30 rounded-lg flex items-center gap-2.5 text-xs text-[#f6465d]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{profileError}</span>
            </div>
          )}
          {profileSuccess && (
            <div className="p-3 bg-[#0ecb81]/10 border border-[#0ecb81]/30 rounded-lg flex items-center gap-2.5 text-xs text-[#0ecb81]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{profileSuccess}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#848e9c] mb-1.5">
              {t('profile.fullNameLabel')}
            </label>
            <input
              type="text"
              value={fullNameInput}
              onChange={(e) => setFullNameInput(e.target.value)}
              placeholder={t('profile.namePlaceholder')}
              maxLength={100}
              className="w-full bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-2.5 px-3 text-xs text-white outline-none transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#848e9c] mb-1.5">
              {t('profile.emailLabel')}
            </label>
            <input
              type="email"
              value={email}
              disabled
              className="w-full bg-[#171a21] border border-[#232933] rounded-lg py-2.5 px-3 text-xs text-[#5e6673] cursor-not-allowed outline-none"
            />
            <span className="text-[10px] text-[#5e6673] mt-1 block">
              {t('profile.emailImmutableNote')}
            </span>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
              className="cursor-pointer text-xs"
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={updateProfileMutation.isPending}
              className="cursor-pointer text-xs font-bold"
            >
              {updateProfileMutation.isPending ? t('common.saving') : t('profile.saveChanges')}
            </Button>
          </div>
        </form>
      </Modal>
  );
}
