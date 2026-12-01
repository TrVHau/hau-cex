import { Bell, Settings } from 'lucide-react';
import { useI18n } from '../../lib/i18nContext';
import type { UserPreferences } from '../../types';

interface PreferenceTabProps {
  preferences?: UserPreferences;
  savedMsg: string | null;
  onSavePref: (patch: Partial<UserPreferences>) => void;
}

export function NotificationsTab({ preferences, savedMsg, onSavePref }: PreferenceTabProps) {
  const { t } = useI18n();
  const notifOrders = preferences?.notifOrders ?? true;
  const notifSecurity = preferences?.notifSecurity ?? true;
  const notifNewsletter = preferences?.notifNewsletter ?? false;

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-[#232933] pb-3">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Bell className="w-4 h-4 text-[#f5b642]" />
          {t('profile.notifTitle')}
        </div>
        {savedMsg && <span className="text-xs text-[#0ecb81] font-semibold">{savedMsg}</span>}
      </div>
      <p className="text-xs text-[#848e9c]">
        {t('profile.notifSyncNote')}
      </p>

      <div className="space-y-3">
        <div className="flex items-center justify-between p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c]">
          <div>
            <div className="text-xs font-semibold text-white">{t('profile.notifOrdersTitle')}</div>
            <div className="text-[11px] text-[#848e9c]">
              {t('profile.notifOrdersDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={notifOrders}
            onChange={(e) => onSavePref({ notifOrders: e.target.checked })}
            className="accent-[#f5b642] w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c]">
          <div>
            <div className="text-xs font-semibold text-white">{t('profile.notifSecurityTitle')}</div>
            <div className="text-[11px] text-[#848e9c]">
              {t('profile.notifSecurityDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={notifSecurity}
            onChange={(e) => onSavePref({ notifSecurity: e.target.checked })}
            className="accent-[#f5b642] w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c]">
          <div>
            <div className="text-xs font-semibold text-white">{t('profile.notifSystemTitle')}</div>
            <div className="text-[11px] text-[#848e9c]">
              {t('profile.notifSystemDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={notifNewsletter}
            onChange={(e) => onSavePref({ notifNewsletter: e.target.checked })}
            className="accent-[#f5b642] w-4 h-4 cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
}

export function SystemPreferencesTab({
  preferences,
  savedMsg,
  onSavePref,
}: PreferenceTabProps) {
  const { language, setLanguage, t } = useI18n();
  const prefCurrency = preferences?.baseCurrency ?? 'USDT';
  const prefConfirmOrder = preferences?.confirmOrder ?? true;

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-[#232933] pb-3">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Settings className="w-4 h-4 text-[#f5b642]" />
          {t('profile.sysPrefTitle')}
        </div>
        {savedMsg && <span className="text-xs text-[#0ecb81] font-semibold">{savedMsg}</span>}
      </div>

      <div className="space-y-4 text-xs">
        <div>
          <label className="block text-[#848e9c] mb-1.5 font-medium">
            {t('profile.baseCurrencyLabel')}
          </label>
          <select
            value={prefCurrency}
            onChange={(e) =>
              onSavePref({ baseCurrency: e.target.value as 'USDT' | 'USD' | 'VND' })
            }
            className="bg-[#1b2028] border border-[#282f3c] text-white rounded-lg p-2.5 w-full outline-none"
          >
            <option value="USDT">USDT (Tether USD)</option>
            <option value="USD">USD (United States Dollar)</option>
            <option value="VND">VND (Vietnamese Dong)</option>
          </select>
        </div>

        <div>
          <label className="block text-[#848e9c] mb-1.5 font-medium">
            {t('profile.languageLabel')}
          </label>
          <select
            value={language}
            onChange={(e) => {
              const nextLang = e.target.value as 'en' | 'vi';
              setLanguage(nextLang, { persist: false });
              onSavePref({ language: nextLang });
            }}
            className="bg-[#1b2028] border border-[#282f3c] text-white rounded-lg p-2.5 w-full outline-none"
          >
            <option value="en">English (US)</option>
            <option value="vi">Tiếng Việt (Vietnamese)</option>
          </select>
          <p className="text-[11px] text-[#5e6673] mt-1">{t('profile.languageHint')}</p>
        </div>

        <div className="flex items-center justify-between p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c]">
          <div>
            <div className="text-xs font-semibold text-white">{t('profile.confirmOrderPrefTitle')}</div>
            <div className="text-[11px] text-[#848e9c]">
              {t('profile.confirmOrderPrefDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefConfirmOrder}
            onChange={(e) => onSavePref({ confirmOrder: e.target.checked })}
            className="accent-[#f5b642] w-4 h-4 cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
}
