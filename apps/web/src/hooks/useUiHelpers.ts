import { useState, useRef, useEffect, useCallback, type RefObject } from 'react';
import { useCurrentUser } from './useAuth';
import { isPositiveDecimal, toDecimalOrNull } from '../lib/utils';
import { useI18n } from '../lib/i18nContext';
import type { WalletBalance } from '../types';

export function useDismissOnOutsideAndEscape(
  ref: RefObject<HTMLElement | null>,
  isOpen: boolean,
  onDismiss: () => void,
): void {
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onDismiss();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [ref, isOpen, onDismiss]);
}

export function useCopyToClipboard(resetDelayMs = 1800) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = useCallback(
    async (value: string, key = 'default') => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          setCopiedKey(null);
          timerRef.current = null;
        }, resetDelayMs);
      } catch {
        // ignore clipboard permission errors
      }
    },
    [resetDelayMs],
  );

  return { copiedKey, isCopied: (key = 'default') => copiedKey === key, copy };
}

export type DateRangeFilter = 'ALL' | '24H' | '7D' | '30D';

const DATE_RANGE_ORDER: DateRangeFilter[] = ['ALL', '24H', '7D', '30D'];
const DATE_RANGE_MS: Record<DateRangeFilter, number | null> = {
  ALL: null,
  '24H': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
  '30D': 30 * 24 * 60 * 60 * 1000,
};

export function useDateRangeFilter(initial: DateRangeFilter = 'ALL') {
  const [dateRange, setDateRange] = useState<DateRangeFilter>(initial);

  const cycleDateRange = useCallback(() => {
    setDateRange((prev) => DATE_RANGE_ORDER[(DATE_RANGE_ORDER.indexOf(prev) + 1) % DATE_RANGE_ORDER.length]);
  }, []);

  const filterByDateRange = useCallback(
    <T>(items: T[], getIsoDate: (item: T) => string): T[] => {
      const maxAgeMs = DATE_RANGE_MS[dateRange];
      if (maxAgeMs === null) return items;
      const nowMs = Date.now();
      return items.filter((item) => {
        const ts = new Date(getIsoDate(item)).getTime();
        return Number.isFinite(ts) && nowMs - ts <= maxAgeMs;
      });
    },
    [dateRange],
  );

  return { dateRange, setDateRange, cycleDateRange, filterByDateRange };
}

export function useAssetBalanceForm(options: {
  balances: WalletBalance[];
  initialAsset?: string;
  onResetMutation?: () => void;
}) {
  const { balances, initialAsset, onResetMutation } = options;
  const { t } = useI18n();
  const { data: user } = useCurrentUser();

  const assets = balances.length > 0 ? balances.map((b) => b.asset) : ['USDT', 'BTC'];
  const defaultAsset =
    initialAsset && assets.includes(initialAsset)
      ? initialAsset
      : (balances.find((b) => isPositiveDecimal(b.available))?.asset ?? assets[0]);

  const [selectedAsset, setSelectedAsset] = useState(defaultAsset);
  const [amount, setAmount] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const currentBalance = balances.find((b) => b.asset === selectedAsset);
  const available = currentBalance?.available ?? '0';

  const selectAsset = (asset: string) => {
    setSelectedAsset(asset);
    setValidationError(null);
    setSuccessMsg(null);
    onResetMutation?.();
  };

  const handleSetMax = () => {
    const dec = toDecimalOrNull(available);
    if (dec && dec.gt(0)) setAmount(dec.toFixed());
  };

  const validateAmountAnd2fa = (
    invalidAmountKey: string,
    gtZeroKey: string,
  ): string | null => {
    const amtDec = toDecimalOrNull(amount);
    const availDec = toDecimalOrNull(available);
    if (!amtDec || !availDec) {
      setValidationError(t(invalidAmountKey as never));
      return null;
    }
    if (amtDec.lte(0)) {
      setValidationError(t(gtZeroKey as never));
      return null;
    }
    if (amtDec.gt(availDec)) {
      setValidationError(t('wallet.insufficientAvail', { asset: selectedAsset }));
      return null;
    }
    if (user?.twoFactorEnabled && !/^\d{6}$/.test(totpCode.trim())) {
      setValidationError(t('wallet.enter6Digit2fa'));
      return null;
    }
    return amtDec.toFixed();
  };

  return {
    assets,
    selectedAsset,
    available,
    amount,
    setAmount,
    totpCode,
    setTotpCode,
    twoFactorEnabled: Boolean(user?.twoFactorEnabled),
    validationError,
    setValidationError,
    successMsg,
    setSuccessMsg,
    selectAsset,
    handleSetMax,
    validateAmountAnd2fa,
  };
}
