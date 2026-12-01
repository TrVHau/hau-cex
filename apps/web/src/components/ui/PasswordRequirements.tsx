import { Check, Circle } from 'lucide-react';
import { getPasswordChecks } from '../../lib/passwordPolicy';
import { useI18n } from '../../lib/i18nContext';

interface PasswordRequirementsProps {
  password: string;
}

export function PasswordRequirements({ password }: PasswordRequirementsProps) {
  const { t } = useI18n();
  const checks = getPasswordChecks(password);
  const items = [
    { ok: checks.minLength, label: t('auth.pwdMinLen') },
    { ok: checks.hasUpper, label: t('auth.pwdUpper') },
    { ok: checks.hasLower, label: t('auth.pwdLower') },
    { ok: checks.hasDigit, label: t('auth.pwdDigit') },
    { ok: checks.hasSpecial, label: t('auth.pwdSpecial') },
    { ok: checks.noSpaces, label: t('auth.pwdNoSpace') },
  ];

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] bg-[#1b2028]/70 border border-[#282f3c] rounded-lg px-3 py-2">
      {items.map((item) => (
        <div
          key={item.label}
          className={`flex items-center gap-1.5 ${item.ok ? 'text-[#0ecb81]' : 'text-[#848e9c]'}`}
        >
          {item.ok ? (
            <Check className="w-3 h-3 shrink-0" />
          ) : (
            <Circle className="w-2.5 h-2.5 shrink-0 opacity-60" />
          )}
          <span>{item.label}</span>
        </div>
      ))}
    </div>
  );
}
