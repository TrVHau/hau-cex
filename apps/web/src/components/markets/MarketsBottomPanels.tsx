import Decimal from 'decimal.js';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Globe, ShieldCheck, TrendingUp } from 'lucide-react';
import { Button, Modal } from '../ui';
import { formatDecimal } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Market } from '../../types';

interface MarketsBottomPanelsProps {
  markets: Market[];
  readyMarketsCount: number;
  pausedMarketsCount: number;
  total24hVolUsdt: Decimal;
  showGlobalModal: boolean;
  showPolicyModal: boolean;
  onCloseGlobalModal: () => void;
  onOpenPolicyModal: () => void;
  onClosePolicyModal: () => void;
}

export function MarketsBottomPanels({
  markets,
  readyMarketsCount,
  pausedMarketsCount,
  total24hVolUsdt,
  showGlobalModal,
  showPolicyModal,
  onCloseGlobalModal,
  onOpenPolicyModal,
  onClosePolicyModal,
}: MarketsBottomPanelsProps) {
  const navigate = useNavigate();
  const { t } = useI18n();

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white mb-1">
              <TrendingUp className="w-4 h-4 text-[#f5b642]" />
              {t('markets.feeScheduleTitle')}
            </div>
            <p className="text-xs text-[#848e9c]">{t('markets.feeScheduleDesc')}</p>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 font-numeric text-xs">
              {markets.slice(0, 4).map((m) => (
                <div
                  key={m.id}
                  onClick={() => navigate(`/trade/${m.symbol}`)}
                  className="p-3 bg-[#1b2028] rounded-lg border border-[#282f3c] hover:border-[#f5b642]/50 cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-sans font-bold text-white">
                      {m.baseAsset}/{m.quoteAsset}
                    </span>
                    <span className="text-[#0ecb81] font-semibold">
                      Maker {formatDecimal(new Decimal(m.makerFeeRate || 0).mul(100).toFixed(), 2)}% / Taker{' '}
                      {formatDecimal(new Decimal(m.takerFeeRate || 0).mul(100).toFixed(), 2)}%
                    </span>
                  </div>
                  <div className="text-[11px] text-[#848e9c] flex justify-between">
                    <span>Tick: {m.tickSize}</span>
                    <span>Min Qty: {m.minOrderQty}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="text-[11px] text-[#5e6673] mt-4 pt-3 border-t border-[#1c212a]">
            {t('markets.feeRegistryNote')}
          </div>
        </div>

        <div className="lg:col-span-4 bg-[#14171d] border border-[#232933] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
              <ShieldCheck className="w-4 h-4 text-[#f5b642]" />
              {t('markets.safetyTitle')}
            </div>
            <ul className="text-xs text-[#848e9c] space-y-2.5 mt-3">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81] shrink-0 mt-0.5" />
                <span>{t('markets.safety1')}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81] shrink-0 mt-0.5" />
                <span>{t('markets.safety2')}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81] shrink-0 mt-0.5" />
                <span>{t('markets.safety3')}</span>
              </li>
            </ul>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenPolicyModal}
            className="w-full mt-4 text-xs font-semibold"
          >
            {t('markets.policyBtn')}
          </Button>
        </div>
      </div>

      {showGlobalModal && (
        <Modal
          onClose={onCloseGlobalModal}
          title={t('markets.globalOverviewTitle')}
          icon={<Globe className="w-4 h-4" />}
          maxWidthClassName="max-w-md"
        >
          <div className="space-y-4">
            <div className="space-y-2.5 text-xs font-numeric">
              <div className="flex justify-between p-2.5 bg-[#1b2028] rounded-lg">
                <span className="text-[#848e9c] font-sans">{t('markets.globalListed')}</span>
                <span className="text-white font-bold">{markets.length}</span>
              </div>
              <div className="flex justify-between p-2.5 bg-[#1b2028] rounded-lg">
                <span className="text-[#848e9c] font-sans">{t('markets.globalActive')}</span>
                <span className="text-[#0ecb81] font-bold">{readyMarketsCount}</span>
              </div>
              <div className="flex justify-between p-2.5 bg-[#1b2028] rounded-lg">
                <span className="text-[#848e9c] font-sans">{t('markets.globalPaused')}</span>
                <span className="text-[#f5b642] font-bold">{pausedMarketsCount}</span>
              </div>
              <div className="flex justify-between p-2.5 bg-[#1b2028] rounded-lg">
                <span className="text-[#848e9c] font-sans">{t('markets.globalVol')}</span>
                <span className="text-white font-bold">${total24hVolUsdt.toFixed(2)}</span>
              </div>
            </div>
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={onCloseGlobalModal}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {showPolicyModal && (
        <Modal
          onClose={onClosePolicyModal}
          title={t('markets.policyTitle')}
          icon={<ShieldCheck className="w-4 h-4" />}
          maxWidthClassName="max-w-lg"
        >
          <div className="space-y-4">
            <ul className="text-xs text-[#848e9c] space-y-2 leading-relaxed">
              <li>• {t('markets.policy1')}</li>
              <li>• {t('markets.policy2')}</li>
              <li>• {t('markets.policy3')}</li>
              <li>• {t('markets.policy4')}</li>
            </ul>
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={onClosePolicyModal}>
                {t('markets.gotIt')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
