import { useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Languages } from 'lucide-react';
import { useLogin } from '../hooks/useAuth';
import { Input, Button, Alert } from '../components/ui';
import { useI18n } from '../lib/i18nContext';
import { parseApiError } from '../lib/utils';

export function LoginPage() {
  const navigate = useNavigate();
  const login = useLogin();
  const { language, setLanguage, t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      await login.mutateAsync({
        email,
        password,
        ...(requires2fa && totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
      });
      navigate('/markets');
    } catch (err) {
      const data = (err as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
      if (
        data?.code === 'TWO_FACTOR_REQUIRED' ||
        data?.message?.toLowerCase().includes('two-factor')
      ) {
        setRequires2fa(true);
        setError(t('auth.twoFaRequiredMsg'));
        return;
      }
      setError(parseApiError(err));
    }
  };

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
            <img src="/logo-icon.png" alt="HAU CEX" className="w-16 h-16 rounded-2xl shadow-xl transition-transform group-hover:scale-105" />
            <img src="/logo.png" alt="HAU CEX" className="h-7 w-auto object-contain" />
          </Link>
          <p className="text-gray-400 mt-2 text-sm">{t('auth.loginSubtitle')}</p>
        </div>

        <form
          onSubmit={(e) => { void handleSubmit(e); }}
          className="bg-gray-800 border border-gray-700 rounded-xl p-6 space-y-4"
        >
          {error && <Alert type="error" message={error} onClose={() => setError(null)} />}

          <Input
            label={t('auth.email')}
            type="email"
            placeholder="email@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />

          <Input
            label={t('auth.password')}
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {requires2fa && (
            <Input
              label={t('auth.twoFaLabel')}
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="123456"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
              required
              autoFocus
            />
          )}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={login.isPending}
            className="w-full"
          >
            {t('auth.signInBtn')}
          </Button>
        </form>

        <p className="text-center text-sm text-gray-400 mt-4">
          {t('auth.noAccount')}{' '}
          <Link to="/register" className="text-blue-400 hover:text-blue-300">
            {t('auth.registerNow')}
          </Link>
        </p>
      </div>
    </div>
  );
}
