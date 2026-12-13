import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { CheckCircle2, Copy, Search, X } from 'lucide-react';
import { useCopyToClipboard } from '../../hooks/useUiHelpers';

export type BadgeVariant = 'green' | 'red' | 'yellow' | 'gray' | 'blue' | 'purple';

// ─── Layout & Feedback Primitives ──────────────────────────────────────────
export function Card({
  children,
  className = '',
  title,
  action,
  noPadding = false,
}: {
  children: ReactNode;
  className?: string;
  title?: string | ReactNode;
  action?: ReactNode;
  noPadding?: boolean;
}) {
  return (
    <div className={`bg-[#14171d] border border-[#232933] rounded-xl overflow-hidden ${className}`}>
      {title && (
        <div className="px-5 py-3.5 border-b border-[#232933] flex items-center justify-between">
          <div className="text-sm font-semibold text-[#eaecef]">{title}</div>
          {action && <div>{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-5'}>{children}</div>
    </div>
  );
}

export function PageHeader({
  icon,
  title,
  badge,
  subtitle,
  actions,
}: {
  icon?: ReactNode;
  title: string;
  badge?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <div className="flex items-center gap-2.5">
          {icon}
          <h1 className="text-2xl font-bold text-white tracking-tight">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="text-xs text-[#848e9c] mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2.5">{actions}</div>}
    </div>
  );
}

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  green: 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/30',
  red: 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/30',
  yellow: 'bg-[#f5b642]/15 text-[#f5b642] border-[#f5b642]/30',
  gray: 'bg-[#848e9c]/15 text-[#848e9c] border-[#848e9c]/30',
  blue: 'bg-[#3b82f6]/15 text-[#60a5fa] border-[#3b82f6]/30',
  purple: 'bg-[#8b5cf6]/15 text-[#a78bfa] border-[#8b5cf6]/30',
};

export function Badge({
  children,
  variant = 'gray',
  size = 'sm',
  className = '',
}: {
  children: ReactNode;
  variant?: BadgeVariant;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const sizeClass = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';
  return (
    <span className={`inline-flex items-center gap-1 font-medium rounded border ${BADGE_VARIANTS[variant]} ${sizeClass} ${className}`}>
      {children}
    </span>
  );
}

const BTN_VARIANTS = {
  primary: 'bg-[#f5b642] hover:bg-[#e5a835] text-black font-semibold',
  secondary: 'bg-[#1e232d] hover:bg-[#282f3c] text-[#eaecef] border border-[#2b3240]',
  buy: 'bg-[#0ecb81] hover:bg-[#0bb371] text-white font-semibold',
  sell: 'bg-[#f6465d] hover:bg-[#df3b51] text-white font-semibold',
  outline: 'border border-[#2b3240] hover:border-[#f5b642] text-[#eaecef] hover:text-[#f5b642] bg-transparent',
  ghost: 'bg-transparent hover:bg-[#1e232d] text-[#848e9c] hover:text-[#eaecef]',
  danger: 'bg-[#f6465d]/20 hover:bg-[#f6465d]/30 text-[#f6465d] border border-[#f6465d]/40',
};

const BTN_SIZES = {
  xs: 'px-2 py-1 text-xs rounded',
  sm: 'px-3 py-1.5 text-xs rounded-md',
  md: 'px-4 py-2 text-sm rounded-lg',
  lg: 'px-5 py-2.5 text-base rounded-lg',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BTN_VARIANTS;
  size?: keyof typeof BTN_SIZES;
  isLoading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  disabled,
  children,
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={Boolean(disabled || isLoading)}
      className={`inline-flex items-center justify-center gap-2 transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
    >
      {isLoading ? (
        <>
          <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
          <span>{children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  suffix?: ReactNode;
  prefixIcon?: ReactNode;
}

export function Input({ label, error, suffix, prefixIcon, className = '', ...props }: InputProps) {
  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && <label className="text-xs font-medium text-[#848e9c]">{label}</label>}
      <div className="relative flex items-center">
        {prefixIcon && <div className="absolute left-3 text-[#5e6673] pointer-events-none">{prefixIcon}</div>}
        <input
          {...props}
          className={`w-full bg-[#1b2028] border ${
            error ? 'border-[#f6465d]' : 'border-[#282f3c] focus:border-[#f5b642]'
          } rounded-lg py-2 text-sm text-[#eaecef] placeholder-[#5e6673] outline-none transition-colors ${
            prefixIcon ? 'pl-9' : 'pl-3'
          } ${suffix ? 'pr-14' : 'pr-3'} ${className}`}
        />
        {suffix && <div className="absolute right-3 text-xs text-[#848e9c] font-medium pointer-events-none">{suffix}</div>}
      </div>
      {error && <span className="text-xs text-[#f6465d]">{error}</span>}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  widthClass = 'w-56',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  widthClass?: string;
}) {
  return (
    <div className="relative">
      <Search className="w-3.5 h-3.5 text-[#5e6673] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`bg-[#1b2028] border border-[#282f3c] focus:border-[#f5b642] rounded-lg py-1.5 pl-8 pr-3 text-xs text-[#eaecef] placeholder-[#5e6673] outline-none transition-colors ${widthClass}`}
      />
    </div>
  );
}

export function PillTabs<T extends string>({
  tabs,
  activeKey,
  onChange,
  compact = false,
}: {
  tabs: ReadonlyArray<{ key: T; label: ReactNode }>;
  activeKey: T;
  onChange: (key: T) => void;
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-1 bg-[#0b0e11] p-1 rounded-lg border border-[#1c212a] w-fit">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={`px-3 ${compact ? 'py-1' : 'py-1.5'} rounded-md text-xs font-semibold transition-all cursor-pointer ${
            activeKey === tab.key ? 'bg-[#1e232d] text-[#f5b642] shadow-sm' : 'text-[#848e9c] hover:text-[#eaecef]'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function UnderlineTabs<T extends string>({
  tabs,
  activeKey,
  onChange,
}: {
  tabs: ReadonlyArray<{ key: T; label: ReactNode }>;
  activeKey: T;
  onChange: (key: T) => void;
}) {
  return (
    <div className="flex items-center gap-5 text-xs font-semibold">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={`pb-1 transition-colors cursor-pointer ${
            activeKey === tab.key ? 'text-[#f5b642] border-b-2 border-[#f5b642]' : 'text-[#848e9c] hover:text-[#eaecef]'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function StatCard({
  title,
  value,
  subtitle,
  badge,
  icon,
  className = '',
}: {
  title: ReactNode;
  value: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-[#14171d] border border-[#232933] rounded-xl p-4 flex flex-col justify-between ${className}`}>
      <div className="flex items-center justify-between text-xs text-[#848e9c] mb-2">
        <span className="font-medium flex items-center gap-1.5">
          {icon && <span className="text-[#f5b642]">{icon}</span>}
          {title}
        </span>
        {badge}
      </div>
      <div className="text-xl sm:text-2xl font-bold text-[#eaecef] font-numeric tracking-tight">{value}</div>
      {subtitle && <div className="text-xs text-[#848e9c] mt-1.5 flex items-center gap-1.5">{subtitle}</div>}
    </div>
  );
}

const ALERT_VARIANTS = {
  error: 'bg-[#f6465d]/10 border-[#f6465d]/30 text-[#f6465d]',
  success: 'bg-[#0ecb81]/10 border-[#0ecb81]/30 text-[#0ecb81]',
  warning: 'bg-[#f5b642]/10 border-[#f5b642]/30 text-[#f5b642]',
  info: 'bg-[#3b82f6]/10 border-[#3b82f6]/30 text-[#60a5fa]',
};

export function Alert({
  type,
  message,
  onClose,
  className = '',
}: {
  type: keyof typeof ALERT_VARIANTS;
  message: string;
  onClose?: () => void;
  className?: string;
}) {
  return (
    <div
      role={type === 'error' || type === 'warning' ? 'alert' : 'status'}
      className={`border rounded-lg px-4 py-3 text-sm flex items-center justify-between ${ALERT_VARIANTS[type]} ${className}`}
    >
      <span>{message}</span>
      {onClose && (
        <button type="button" onClick={onClose} className="ml-4 opacity-70 hover:opacity-100 cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <div
      className={`inline-block border-2 border-[#232933] border-t-[#f5b642] rounded-full animate-spin ${className}`}
      style={{ width: 24, height: 24 }}
    />
  );
}

export function LoadingPage() {
  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <Spinner className="w-8 h-8" />
    </div>
  );
}

export function LoadingState({ className = 'p-8' }: { className?: string }) {
  return (
    <div className={`${className} flex justify-center`}>
      <Spinner />
    </div>
  );
}

export function EmptyTableRow({
  colSpan,
  message,
  className = 'py-8',
}: {
  colSpan: number;
  message: string;
  className?: string;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className={`${className} text-center text-[#5e6673] font-sans`}>
        {message}
      </td>
    </tr>
  );
}

export function LoadMoreFooter({
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  label,
  size = 'sm',
  borderClassName = 'border-[#232933]',
}: {
  hasNextPage?: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
  label: string;
  size?: 'xs' | 'sm';
  borderClassName?: string;
}) {
  if (!hasNextPage) return null;
  return (
    <div className={`p-3 border-t ${borderClassName} flex justify-center`}>
      <Button variant="secondary" size={size} onClick={onLoadMore} isLoading={isFetchingNextPage}>
        {label}
      </Button>
    </div>
  );
}

export function PreferenceToggleRow({
  title,
  description,
  checked,
  onChange,
  compact = false,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  compact?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between bg-[#1b2028] rounded-lg border border-[#282f3c] ${compact ? 'p-3' : 'p-3.5'}`}>
      <div>
        <div className="text-xs font-semibold text-white">{title}</div>
        <div className={`${compact ? 'text-[10px]' : 'text-[11px]'} text-[#848e9c]`}>{description}</div>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-[#f5b642] w-4 h-4 cursor-pointer"
      />
    </div>
  );
}

export function CopyButton({
  value,
  title,
  label,
  copiedLabel,
}: {
  value: string;
  title?: string;
  label?: string;
  copiedLabel?: string;
}) {
  const { isCopied, copy } = useCopyToClipboard();
  const copied = isCopied();
  return (
    <button
      type="button"
      onClick={() => { void copy(value); }}
      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-[#1e232d] text-[#848e9c] hover:text-white cursor-pointer"
      title={title}
    >
      {copied ? (
        <>
          <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81]" />
          {copiedLabel && <span className="text-[#0ecb81]">{copiedLabel}</span>}
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5" />
          {label && <span>{label}</span>}
        </>
      )}
    </button>
  );
}

export function CopyableSecretBanner({
  notice,
  secret,
  copyTitle,
}: {
  notice: string;
  secret: string;
  copyTitle?: string;
}) {
  return (
    <div className="p-3 bg-[#0ecb81]/10 border border-[#0ecb81]/30 rounded-lg space-y-1.5 text-xs">
      <div className="font-semibold text-[#0ecb81]">{notice}</div>
      <div className="flex items-center justify-between gap-2 bg-[#0e1116] border border-[#232933] rounded px-2.5 py-1.5">
        <span className="font-mono text-[#eaecef] break-all">{secret}</span>
        <CopyButton value={secret} title={copyTitle} />
      </div>
    </div>
  );
}
