import { useState, type FormEvent } from 'react';
import { ShieldCheck, Copy, CheckCircle2, KeyRound } from 'lucide-react';
import { Alert, Button, Input, Modal } from '../ui';
import { useSetup2fa, useVerify2fa, useDisable2fa } from '../../hooks/useAuth';
import { useCopyToClipboard } from '../../hooks/useUiHelpers';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { TwoFactorSetupResponse } from '../../types';

interface TwoFactorModalProps {
  enabled: boolean;
  onClose: () => void;
}

export function TwoFactorModal({ enabled, onClose }: TwoFactorModalProps) {
  const { t } = useI18n();
  const setup2fa = useSetup2fa();
  const verify2fa = useVerify2fa();
  const disable2fa = useDisable2fa();
  const { isCopied, copy } = useCopyToClipboard();

  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleInitSetup = () => {
    setup2fa.mutate(undefined, {
      onSuccess: (res) => {
        setSetupData(res);
      },
    });
  };

  const handleVerify = (e: FormEvent) => {
    e.preventDefault();
    verify2fa.mutate(code.trim(), {
      onSuccess: () => {
        setSuccessMsg(t('profile.twoFaEnabledSuccess'));
        window.setTimeout(() => onClose(), 1000);
      },
    });
  };

  const handleDisable = (e: FormEvent) => {
    e.preventDefault();
    disable2fa.mutate(
      { password, code: code.trim() },
      {
        onSuccess: () => {
          setSuccessMsg(t('profile.twoFaDisabledSuccess'));
          window.setTimeout(() => onClose(), 1000);
        },
      },
    );
  };

  return (
    <Modal
      onClose={onClose}
      title={enabled ? t('profile.twoFaManageTitle') : t('profile.twoFaSetupTitle')}
      subtitle={t('profile.twoFaRfcSub')}
      icon={<ShieldCheck className="w-5 h-5" />}
      iconClassName="w-9 h-9 rounded-xl bg-[#f5b642]/15 text-[#f5b642]"
      maxWidthClassName="max-w-md"
      panelClassName="bg-[#14171d] border border-[#2b3240] rounded-2xl"
      backdropClassName="bg-black/75 backdrop-blur-sm"
      bodyClassName="p-5 space-y-4"
    >
      {successMsg && <Alert type="success" message={successMsg} />}

          {!enabled ? (
            <>
              {!setupData ? (
                <div className="space-y-4">
                  <p className="text-xs text-[#848e9c] leading-relaxed">
                    {t('profile.twoFaIntro')}
                  </p>
                  {setup2fa.isError && <Alert type="error" message={parseApiError(setup2fa.error)} />}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                      {t('common.cancel')}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      isLoading={setup2fa.isPending}
                      onClick={handleInitSetup}
                    >
                      {t('profile.generate2faSecret')}
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleVerify} className="space-y-4">
                  <div className="bg-[#1b2028] border border-[#282f3c] rounded-xl p-3.5 space-y-2">
                    <div className="text-[11px] font-semibold text-[#848e9c] uppercase">
                      {t('profile.twoFaStep1')}
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#0e1116] border border-[#232933] rounded-lg px-3 py-2">
                      <span className="font-mono text-xs text-[#f5b642] break-all">
                        {setupData.secret}
                      </span>
                      <button
                        type="button"
                        onClick={() => { void copy(setupData.secret, 'secret'); }}
                        className="shrink-0 text-xs text-[#848e9c] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        {isCopied('secret') ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="text-[10px] text-[#5e6673] font-mono break-all">
                      URI: {setupData.otpauthUrl}
                    </div>
                  </div>

                  <Input
                    label={t('profile.twoFaStep2Label')}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    required
                  />

                  {verify2fa.isError && <Alert type="error" message={parseApiError(verify2fa.error)} />}

                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                      {t('common.close')}
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      isLoading={verify2fa.isPending}
                      disabled={code.length !== 6}
                    >
                      {t('profile.confirmEnable2fa')}
                    </Button>
                  </div>
                </form>
              )}
            </>
          ) : (
            <form onSubmit={handleDisable} className="space-y-4">
              <div className="p-3 bg-[#f5b642]/10 border border-[#f5b642]/30 rounded-lg text-xs text-[#f5b642] flex items-center gap-2">
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>{t('profile.disable2faWarn')}</span>
              </div>

              <Input
                label={t('profile.accountPwdLabel')}
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              <Input
                label={t('profile.current2faCodeLabel')}
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                required
              />

              {disable2fa.isError && <Alert type="error" message={parseApiError(disable2fa.error)} />}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                  {t('common.close')}
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  size="sm"
                  isLoading={disable2fa.isPending}
                  disabled={!password || code.length !== 6}
                >
                  {t('profile.disable2faBtn')}
                </Button>
              </div>
            </form>
          )}
    </Modal>
  );
}
