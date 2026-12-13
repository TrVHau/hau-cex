import { useNavigate } from 'react-router-dom';
import { ArrowLeftRight, CheckCircle2, ShieldCheck, TrendingUp } from 'lucide-react';
import { Badge, Button } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import type { StoredUser } from '../../types';

interface WalletBottomCardsProps {
  user?: StoredUser | null;
}

export function WalletBottomCards({ user }: WalletBottomCardsProps) {
  const navigate = useNavigate();
  const { t } = useI18n();

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-white mb-3">
            <ShieldCheck className="w-4 h-4 text-[#f5b642]" />
            {t('wallet.securityChecklist')}
          </div>
          <ul className="text-xs space-y-3">
            <li className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#eaecef]">
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    user?.twoFactorEnabled ? 'text-[#0ecb81]' : 'text-[#5e6673]'
                  }`}
                />
                <span>{t('wallet.twoFaAuth')}</span>
              </div>
              {user?.twoFactorEnabled ? (
                <Badge variant="green" size="sm">{t('wallet.enabled')}</Badge>
              ) : (
                <button
                  onClick={() => navigate('/profile')}
                  className="text-xs text-[#f5b642] hover:underline cursor-pointer"
                >
                  {t('wallet.enable')}
                </button>
              )}
            </li>
            <li className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#eaecef]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81]" />
                <span>{t('wallet.accountStatus')}</span>
              </div>
              <Badge variant="green" size="sm">{user?.status ?? 'ACTIVE'}</Badge>
            </li>
            <li className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#eaecef]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#f5b642]" />
                <span>{t('wallet.sessionMgmt')}</span>
              </div>
              <button
                onClick={() => navigate('/profile')}
                className="text-xs text-[#f5b642] hover:underline cursor-pointer"
              >
                {t('wallet.manage')}
              </button>
            </li>
          </ul>
        </div>
      </div>

      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-white mb-3">
            <TrendingUp className="w-4 h-4 text-[#0ecb81]" />
            {t('wallet.auditTools')}
          </div>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => navigate('/ledger')}
              className="w-full p-2.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between hover:border-[#363d4a] cursor-pointer text-left"
            >
              <div>
                <div className="text-xs font-semibold text-white">{t('wallet.financialLedger')}</div>
                <div className="text-[10px] text-[#848e9c]">{t('wallet.financialLedgerDesc')}</div>
              </div>
              <span className="text-xs text-[#f5b642] font-semibold">{t('wallet.openArrow')}</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/orders')}
              className="w-full p-2.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between hover:border-[#363d4a] cursor-pointer text-left"
            >
              <div>
                <div className="text-xs font-semibold text-white">{t('wallet.activeLockedOrders')}</div>
                <div className="text-[10px] text-[#848e9c]">{t('wallet.activeLockedOrdersDesc')}</div>
              </div>
              <span className="text-xs text-[#f5b642] font-semibold">{t('wallet.viewArrow')}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-white mb-1">
            <ArrowLeftRight className="w-4 h-4 text-[#f5b642]" />
            {t('wallet.spotTerminal')}
          </div>
          <p className="text-xs text-[#848e9c] mt-1">{t('wallet.spotTerminalDesc')}</p>
        </div>

        <div className="mt-4">
          <Button
            variant="primary"
            size="md"
            onClick={() => navigate('/trade/BTC_USDT')}
            className="w-full font-bold"
          >
            {t('wallet.tradeBtcUsdt')}
          </Button>
        </div>
      </div>
    </div>
  );
}
