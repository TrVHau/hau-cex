import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Shield, User } from 'lucide-react';
import { useCurrentUser, useLogout } from '../../hooks/useAuth';
import { useDismissOnOutsideAndEscape } from '../../hooks/useUiHelpers';
import { useI18n } from '../../lib/i18nContext';

export function TopBarUserMenu() {
  const { data: user } = useCurrentUser();
  const logout = useLogout();
  const navigate = useNavigate();
  const { t } = useI18n();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const dismiss = useCallback(() => setDropdownOpen(false), []);
  useDismissOnOutsideAndEscape(dropdownRef, dropdownOpen, dismiss);

  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : 'GU';

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setDropdownOpen(!dropdownOpen)}
        className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-[#14171d] transition-colors cursor-pointer"
      >
        <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[#f5b642] to-[#ffda85] text-black font-bold text-xs flex items-center justify-center shadow">
          {initials}
        </div>
        <div className="hidden sm:flex flex-col text-left">
          <span className="text-xs font-semibold text-[#eaecef]">
            {user ? user.email.split('@')[0] : t('topbar.guest')}
          </span>
          <span className="text-[10px] text-[#0ecb81] flex items-center gap-1 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0ecb81]" />
            {user?.role === 'ADMIN'
              ? t('topbar.roleAdmin')
              : user?.twoFactorEnabled
                ? t('topbar.role2fa')
                : t('topbar.roleTrader')}
          </span>
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-[#848e9c]" />
      </button>

      {dropdownOpen && (
        <div className="absolute right-0 mt-2 w-48 bg-[#14171d] border border-[#232933] rounded-xl shadow-xl py-1 text-xs text-[#eaecef] z-50 animate-in fade-in">
          <div className="px-3 py-2 border-b border-[#232933]">
            <div className="font-semibold truncate">{user?.email ?? t('topbar.notLoggedIn')}</div>
            <div className="text-[10px] text-[#848e9c]">
              {t('topbar.roleLabel', { role: user?.role ?? 'GUEST' })}
            </div>
          </div>
          <button
            onClick={() => {
              setDropdownOpen(false);
              navigate('/profile');
            }}
            className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[#1e232d] transition-colors cursor-pointer"
          >
            <User className="w-3.5 h-3.5 text-[#848e9c]" />
            {t('topbar.profileSettings')}
          </button>
          {user?.role === 'ADMIN' && (
            <button
              onClick={() => {
                setDropdownOpen(false);
                navigate('/admin');
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[#1e232d] transition-colors cursor-pointer text-[#f5b642]"
            >
              <Shield className="w-3.5 h-3.5" />
              {t('topbar.adminDashboard')}
            </button>
          )}
          {user && (
            <button
              onClick={() => {
                setDropdownOpen(false);
                logout.mutate();
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[#1e232d] text-[#f6465d] transition-colors cursor-pointer border-t border-[#232933]"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t('nav.signOut')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
