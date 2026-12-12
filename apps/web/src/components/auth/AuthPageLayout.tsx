import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Languages } from 'lucide-react';
import { useI18n } from '../../lib/i18nContext';

interface AuthPageLayoutProps {
  subtitle: string;
  footerText: string;
  footerLinkText: string;
  footerLinkTo: string;
  children: ReactNode;
}

export function AuthPageLayout({
  subtitle,
  footerText,
  footerLinkText,
  footerLinkTo,
  children,
}: AuthPageLayoutProps) {
  const { language, setLanguage } = useI18n();

  return (
    <div className="min-h-screen bg-gray-900 flex items-center justify-center px-4 relative">
      <button
        type="button"
        onClick={() => setLanguage(language === 'en' ? 'vi' : 'en')}
        className="absolute top-4 right-4 px-2.5 py-1.5 rounded-lg bg-gray-800 border border-gray-700 hover:border-yellow-500/60 flex items-center gap-1.5 text-xs font-semibold text-gray-200 cursor-pointer"
      >
        <Languages className="w-3.5 h-3.5 text-yellow-400" />
        {language.toUpperCase()}
      </button>
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <Link to="/" className="inline-flex flex-col items-center gap-3 group">
            <img
              src="/logo-icon.png"
              alt="HAU CEX"
              className="w-16 h-16 rounded-2xl shadow-xl transition-transform group-hover:scale-105"
            />
            <img src="/logo.png" alt="HAU CEX" className="h-7 w-auto object-contain" />
          </Link>
          <p className="text-gray-400 mt-2 text-sm">{subtitle}</p>
        </div>

        {children}

        <p className="text-center text-sm text-gray-400 mt-4">
          {footerText}{' '}
          <Link to={footerLinkTo} className="text-blue-400 hover:text-blue-300">
            {footerLinkText}
          </Link>
        </p>
      </div>
    </div>
  );
}
