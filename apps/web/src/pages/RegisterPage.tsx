import { useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Languages } from 'lucide-react';
import { useRegister } from '../hooks/useAuth';
import { Input, Button, Alert } from '../components/ui';
import { PasswordRequirements } from '../components/ui/PasswordRequirements';
import { useI18n } from '../lib/i18nContext';
import { parseApiError } from '../lib/utils';
import { validateStrongPassword } from '../lib/passwordPolicy';

export function RegisterPage() {
  const navigate = useNavigate();
  const register = useRegister();
  const { language, setLanguage, t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }
    const pwdError = validateStrongPassword(password, t);
    if (pwdError) {
      setError(pwdError);
      return;
    }

    try {
      await register.mutateAsync({ email, password, confirmPassword });
      navigate('/markets');
    } catch (err) {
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
          <p className="text-gray-400 mt-2 text-sm">{t('auth.registerSubtitle')}</p>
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
            placeholder={t('auth.passwordHint')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />

          <PasswordRequirements password={password} />

          <Input
            label={t('auth.confirmPassword')}
            type="password"
            placeholder={t('auth.confirmPasswordPlaceholder')}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={register.isPending}
            className="w-full"
          >
            {t('auth.registerBtn')}
          </Button>
        </form>

        <p className="text-center text-sm text-gray-400 mt-4">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="text-blue-400 hover:text-blue-300">
            {t('auth.signInLink')}
          </Link>
        </p>
      </div>
    </div>
  );
}
