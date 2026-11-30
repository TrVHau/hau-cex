import { Check, Circle } from 'lucide-react';
import { getPasswordChecks } from '../../lib/passwordPolicy';

interface PasswordRequirementsProps {
  password: string;
}

export function PasswordRequirements({ password }: PasswordRequirementsProps) {
  const checks = getPasswordChecks(password);
  const items = [
    { ok: checks.minLength, label: 'Tối thiểu 8 ký tự' },
    { ok: checks.hasUpper, label: 'Ít nhất 1 chữ hoa (A-Z)' },
    { ok: checks.hasLower, label: 'Ít nhất 1 chữ thường (a-z)' },
    { ok: checks.hasDigit, label: 'Ít nhất 1 chữ số (0-9)' },
    { ok: checks.hasSpecial, label: 'Ít nhất 1 ký tự đặc biệt (!@#$...)' },
    { ok: checks.noSpaces, label: 'Không chứa khoảng trắng' },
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
