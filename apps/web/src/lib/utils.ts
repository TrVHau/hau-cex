import axios from 'axios';
import Decimal from 'decimal.js';
import { isAddress } from 'ethers';
import { isSameEvmAddress } from './evmAddress';
import type { DepositStatus, OrderStatus, WithdrawalStatus } from '../types';

export type BadgeVariant = 'green' | 'red' | 'yellow' | 'gray' | 'blue' | 'purple';

/**
 * Format một giá trị tài chính với đúng precision.
 * KHÔNG bao giờ dùng JS number cho balance/price/qty — dùng hàm này.
 */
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
    const d = new Decimal(value);
    const decimals = new Decimal(tickSize).decimalPlaces();
    return d.toFixed(decimals);
  } catch {
    return '—';
  }
}

interface ApiErrorPayload {
  code?: string;
  message?: string | string[];
  error?: { code?: string; message?: string };
}

/** Lấy error code từ AxiosError response (hỗ trợ cả custom { error: { code } } lẫn flat { code }) */
export function getApiErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError<ApiErrorPayload>(error)) return undefined;
  return error.response?.data?.error?.code ?? error.response?.data?.code;
}

/** Parse error message từ backend response (hỗ trợ cả NestJS HttpException lẫn custom { error: { code, message } }) */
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

/** Tạo idempotency key ngẫu nhiên */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/** Format thời gian ngắn gọn */
export function formatTime(isoString: string): string {
  const d = new Date(isoString);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(isoString: string): string {
  const d = new Date(isoString);
  return d.toLocaleString('vi-VN');
}

/** Export dữ liệu ra file CSV trên trình duyệt */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const escapeCell = (cell: string | number | null | undefined): string => {
    const raw = cell === null || cell === undefined ? '' : String(cell);
    const escaped = raw.replace(/"/g, '""');
    return `"${escaped}"`;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Map DepositStatus sang label và Badge variant đồng bộ */
export function getDepositStatusMeta(status: DepositStatus | string): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'CREDITED':
      return { label: 'CREDITED', variant: 'green' };
    case 'CONFIRMING':
    case 'DETECTED':
      return { label: status, variant: 'blue' };
    case 'PENDING':
      return { label: 'PENDING', variant: 'yellow' };
    case 'FAILED':
      return { label: 'FAILED', variant: 'red' };
    case 'EXPIRED':
    default:
      return { label: status, variant: 'gray' };
  }
}

export function getOrderStatusVariant(status: OrderStatus | string): BadgeVariant {
  switch (status) {
    case 'FILLED':
      return 'green';
    case 'TRIGGER_PENDING':
      return 'purple';
    case 'OPEN':
    case 'PARTIALLY_FILLED':
      return 'blue';
    case 'PENDING':
    case 'CANCEL_PENDING':
      return 'yellow';
    case 'CANCELLED':
    case 'REJECTED':
      return 'red';
    default:
      return 'gray';
  }
}

export function getWithdrawalStatusVariant(status: WithdrawalStatus | string): BadgeVariant {
  switch (status) {
    case 'COMPLETED':
      return 'green';
    case 'PENDING':
      return 'yellow';
    case 'PROCESSING':
      return 'blue';
    case 'FAILED':
      return 'red';
    default:
      return 'gray';
  }
}

export function truncateMiddle(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return tail > 0
    ? `${value.slice(0, head)}...${value.slice(-tail)}`
    : `${value.slice(0, head)}...`;
}

export { isSameEvmAddress };

export function isValidEvmAddress(value: string): boolean {
  return isAddress(value.trim());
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
  const fixed = value.toFixed(decimals);
  const [intPart, fracPart] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${grouped}.${fracPart}` : grouped;
}

/** Quy đổi và định dạng giá trị danh mục theo tiền tệ cơ sở (USDT / USD / VND) */
export function formatDisplayCurrency(
  usdtAmount: string | Decimal,
  baseCurrency: 'USDT' | 'USD' | 'VND' = 'USDT',
): string {
  try {
    const val = usdtAmount instanceof Decimal ? usdtAmount : new Decimal(usdtAmount || '0');
    if (baseCurrency === 'VND') {
      return `${formatGroupedDecimal(val.mul(VND_RATE), 0)} VND`;
    }
    const formatted = formatGroupedDecimal(val, 2);
    return baseCurrency === 'USD' ? `$${formatted}` : `${formatted} USDT`;
  } catch {
    return baseCurrency === 'USD' ? '$0.00' : baseCurrency === 'VND' ? '0 VND' : '0.00 USDT';
  }
}
