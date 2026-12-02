import { NavLink, useNavigate, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  BarChart2,
  ArrowLeftRight,
  Wallet,
  ListOrdered,
  History,
  FileText,
  User,
  Shield,
  LogOut,
  LogIn,
  UserPlus,
  X,
} from 'lucide-react';
import { useCurrentUser, useLogout } from '../../hooks/useAuth';
import { useI18n } from '../../lib/i18nContext';

interface SidebarProps {
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({ mobileOpen = false, onCloseMobile }: SidebarProps) {
  const { data: user } = useCurrentUser();
  const logout = useLogout();
  const navigate = useNavigate();
  const { t } = useI18n();

  const navItems = [
    { to: '/', label: t('nav.dashboard'), icon: LayoutDashboard, exact: true },
    { to: '/markets', label: t('nav.markets'), icon: BarChart2 },
    { to: '/trade/BTC_USDT', label: t('nav.trade'), icon: ArrowLeftRight },
    { to: '/wallet', label: t('nav.wallet'), icon: Wallet },
    { to: '/orders', label: t('nav.orders'), icon: ListOrdered },
    { to: '/trades', label: t('nav.trades'), icon: History },
    { to: '/ledger', label: t('nav.ledger'), icon: FileText },
    { to: '/profile', label: t('nav.profile'), icon: User },
  ];

  const closeAndNavigate = (path: string) => {
    onCloseMobile?.();
    navigate(path);
  };

  const sidebarContent = (
    <aside className="w-56 bg-[#0b0e11] border-r border-[#1c212a] flex flex-col justify-between shrink-0 select-none min-h-screen sticky top-0 h-screen overflow-hidden">
      <div className="flex flex-col flex-1 overflow-y-auto">
        {/* Brand Logo */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-[#1c212a] shrink-0">
          <Link
            to="/"
            onClick={onCloseMobile}
            className="flex items-center hover:opacity-90 transition-opacity min-w-0"
          >
            <img src="/logo.png" alt="HAU-CEX Logo" className="h-10 max-h-10 max-w-full w-auto object-contain" />
          </Link>
          {mobileOpen && onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="md:hidden p-1 rounded text-[#848e9c] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Menu */}
        <nav className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.exact}
                onClick={onCloseMobile}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-[#1e232d] text-[#f5b642] font-semibold border-l-2 border-[#f5b642]'
                      : 'text-[#848e9c] hover:text-[#eaecef] hover:bg-[#14171d]'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}

          {user?.role === 'ADMIN' && (
            <NavLink
              to="/admin"
              onClick={onCloseMobile}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-[#1e232d] text-[#f5b642] font-semibold border-l-2 border-[#f5b642]'
                    : 'text-[#848e9c] hover:text-[#eaecef] hover:bg-[#14171d]'
                }`
              }
            >
              <Shield className="w-4 h-4 shrink-0 text-[#f5b642]" />
              <span>{t('nav.admin')}</span>
            </NavLink>
          )}
        </nav>
      </div>

      {/* Auth & System Status */}
      <div className="p-3 border-t border-[#1c212a] shrink-0 space-y-3">
        {user ? (
          <button
            onClick={() => {
              onCloseMobile?.();
              logout.mutate();
            }}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#848e9c] hover:text-[#eaecef] hover:bg-[#14171d] border border-[#232933] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('nav.signOut')}</span>
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={() => closeAndNavigate('/login')}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium text-[#eaecef] bg-[#14171d] hover:bg-[#1e232d] border border-[#232933] cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{t('nav.signIn')}</span>
            </button>
            <button
              onClick={() => closeAndNavigate('/register')}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold text-black bg-[#f5b642] hover:bg-[#e5a835] cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t('nav.register')}</span>
            </button>
          </div>
        )}

        <div className="p-2.5 rounded-lg bg-[#14171d]/60 border border-[#1c212a]">
          <div className="text-[10px] font-semibold tracking-wider text-[#5e6673] uppercase mb-1">
            {t('sidebar.systemStatus')}
          </div>
          <div className="flex items-center gap-2 text-xs text-[#eaecef]">
            <span className="w-2 h-2 rounded-full bg-[#0ecb81] animate-pulse" />
            <span className="text-[11px] text-[#0ecb81] font-medium">{t('sidebar.operational')}</span>
          </div>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden md:flex shrink-0">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-50 flex">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
