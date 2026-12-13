import axios from 'axios';
import Decimal from 'decimal.js';
import { isSameEvmAddress } from './evmAddress';
import type { DepositStatus, OrderStatus, WithdrawalStatus } from '../types';

export type BadgeVariant = 'green' | 'red' | 'yellow' | 'gray' | 'blue' | 'purple';

export { isSameEvmAddress };

/** Format một giá trị tài chính với đúng precision (không dùng JS number). */
export function formatDecimal(value: string | null | undefined, precision = 8): string {
  if (value === null || value === undefined || value === '') return '—';
  try {
    return new Decimal(value).toFixed(precision);
  } catch {
    return '—';
  }
}

export function formatPrice(value: string | null | undefined, tickSize = '0.01'): string {
  if (value === null || value === undefined || value === '') return '—';
  try {
    return new Decimal(value).toFixed(new Decimal(tickSize).decimalPlaces());
  } catch {
    return '—';
  }
}

export function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(isoString: string): string {
  return new Date(isoString).toLocaleString('vi-VN');
}

export function truncateMiddle(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return tail > 0 ? `${value.slice(0, head)}...${value.slice(-tail)}` : `${value.slice(0, head)}...`;
}

export function toDecimalOrNull(value: string | null | undefined): Decimal | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  try {
    return new Decimal(value.trim());
  } catch {
    return null;
  }
}

export function isPositiveDecimal(value: string | null | undefined): boolean {
  const dec = toDecimalOrNull(value);
  return dec !== null && dec.gt(0);
}

const VND_RATE = new Decimal(import.meta.env.VITE_VND_RATE ?? '25400');

function formatGroupedDecimal(value: Decimal, decimals: number): string {
  const [intPart, fracPart] = value.toFixed(decimals).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${grouped}.${fracPart}` : grouped;
}

export function formatDisplayCurrency(
  usdtAmount: string | Decimal,
  baseCurrency: 'USDT' | 'USD' | 'VND' = 'USDT',
): string {
  try {
    const val = usdtAmount instanceof Decimal ? usdtAmount : new Decimal(usdtAmount || '0');
    if (baseCurrency === 'VND') return `${formatGroupedDecimal(val.mul(VND_RATE), 0)} VND`;
    const formatted = formatGroupedDecimal(val, 2);
    return baseCurrency === 'USD' ? `$${formatted}` : `${formatted} USDT`;
  } catch {
    return baseCurrency === 'USD' ? '$0.00' : baseCurrency === 'VND' ? '0 VND' : '0.00 USDT';
  }
}

interface ApiErrorPayload {
  code?: string;
  message?: string | string[];
  error?: { code?: string; message?: string };
}

export function getApiErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError<ApiErrorPayload>(error)) return undefined;
  return error.response?.data?.error?.code ?? error.response?.data?.code;
}

export function parseApiError(error: unknown): string {
  if (axios.isAxiosError<ApiErrorPayload>(error)) {
    const customMsg = error.response?.data?.error?.message;
    if (typeof customMsg === 'string' && customMsg.trim()) return customMsg;
    const msg = error.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(', ');
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return 'Đã xảy ra lỗi không xác định';
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const escapeCell = (cell: string | number | null | undefined) =>
    `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const DEPOSIT_META: Record<string, BadgeVariant> = {
  CREDITED: 'green',
  CONFIRMING: 'blue',
  DETECTED: 'blue',
  PENDING: 'yellow',
  FAILED: 'red',
};

const ORDER_VARIANTS: Record<string, BadgeVariant> = {
  FILLED: 'green',
  TRIGGER_PENDING: 'purple',
  OPEN: 'blue',
  PARTIALLY_FILLED: 'blue',
  PENDING: 'yellow',
  CANCEL_PENDING: 'yellow',
  CANCELLED: 'red',
  REJECTED: 'red',
};

const WITHDRAWAL_VARIANTS: Record<string, BadgeVariant> = {
  COMPLETED: 'green',
  PENDING: 'yellow',
  PROCESSING: 'blue',
  FAILED: 'red',
};

export function getDepositStatusMeta(status: DepositStatus | string): { label: string; variant: BadgeVariant } {
  return { label: status, variant: DEPOSIT_META[status] ?? 'gray' };
}

export function getOrderStatusVariant(status: OrderStatus | string): BadgeVariant {
  return ORDER_VARIANTS[status] ?? 'gray';
}

export function getWithdrawalStatusVariant(status: WithdrawalStatus | string): BadgeVariant {
  return WITHDRAWAL_VARIANTS[status] ?? 'gray';
}
