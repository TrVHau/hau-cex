import { CopyButton } from '../ui';
import { useI18n } from '../../lib/i18nContext';

interface CopyableFieldRowProps {
  label: string;
  value: string;
}

export function CopyableFieldRow({ label, value }: CopyableFieldRowProps) {
  const { t } = useI18n();
  return (
    <div className="bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] text-[#5e6673] mb-0.5">{label}</div>
        <div className="text-xs font-mono text-[#eaecef] truncate">{value}</div>
      </div>
      <CopyButton value={value} title={t('wallet.copyTitle')} label={t('wallet.copy')} copiedLabel={t('wallet.copied')} />
    </div>
  );
}
