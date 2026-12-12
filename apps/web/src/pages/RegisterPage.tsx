import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRegister } from '../hooks/useAuth';
import { Input, Button, Alert } from '../components/ui';
import { AuthPageLayout } from '../components/auth/AuthPageLayout';
import { PasswordRequirements } from '../components/ui/PasswordRequirements';
import { useI18n } from '../lib/i18nContext';
import { parseApiError } from '../lib/utils';
import { validateStrongPassword } from '../lib/passwordPolicy';

export function RegisterPage() {
  const navigate = useNavigate();
  const register = useRegister();
  const { t } = useI18n();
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
    <AuthPageLayout
      subtitle={t('auth.registerSubtitle')}
      footerText={t('auth.haveAccount')}
      footerLinkText={t('auth.signInLink')}
      footerLinkTo="/login"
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
    </AuthPageLayout>
  );
}
