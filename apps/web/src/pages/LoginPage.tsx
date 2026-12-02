import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLogin } from '../hooks/useAuth';
import { Input, Button, Alert } from '../components/ui';
import { AuthPageLayout } from '../components/auth/AuthPageLayout';
import { useI18n } from '../lib/i18nContext';
import { getApiErrorCode, parseApiError } from '../lib/utils';

export function LoginPage() {
  const navigate = useNavigate();
  const login = useLogin();
  const { t } = useI18n();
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
      const parsedMsg = parseApiError(err);
      if (
        getApiErrorCode(err) === 'TWO_FACTOR_REQUIRED' ||
        parsedMsg.toLowerCase().includes('two-factor')
      ) {
        setRequires2fa(true);
        setError(t('auth.twoFaRequiredMsg'));
        return;
      }
      setError(parsedMsg);
    }
  };

  return (
    <AuthPageLayout
      subtitle={t('auth.loginSubtitle')}
      footerText={t('auth.noAccount')}
      footerLinkText={t('auth.registerNow')}
      footerLinkTo="/register"
    >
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
    </AuthPageLayout>
  );
}
