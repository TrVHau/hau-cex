import { Languages, Menu } from 'lucide-react';
import { useI18n } from '../../lib/i18nContext';
import { TopBarSearch } from './TopBarSearch';
import { TopBarNotifications } from './TopBarNotifications';
import { TopBarUserMenu } from './TopBarUserMenu';

interface TopBarProps {
  onOpenMobileMenu?: () => void;
}

export function TopBar({ onOpenMobileMenu }: TopBarProps) {
  const { language, setLanguage, t } = useI18n();

  return (
    <header className="h-16 bg-[#0b0e11] border-b border-[#1c212a] flex items-center justify-between gap-3 px-4 md:px-6 shrink-0 relative z-20">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        {onOpenMobileMenu && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Toggle navigation menu"
            className="md:hidden p-2 rounded-lg bg-[#14171d] border border-[#232933] text-[#848e9c] hover:text-white cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}
        <TopBarSearch />
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => setLanguage(language === 'en' ? 'vi' : 'en')}
          className="h-8 px-2.5 rounded-lg bg-[#14171d] border border-[#232933] hover:border-[#f5b642]/60 flex items-center gap-1.5 text-[11px] font-semibold text-[#eaecef] transition-colors cursor-pointer"
          title={t('profile.languageLabel')}
        >
          <Languages className="w-3.5 h-3.5 text-[#f5b642]" />
          <span>{language.toUpperCase()}</span>
        </button>

        <TopBarNotifications />
        <TopBarUserMenu />
      </div>
    </header>
  );
}
