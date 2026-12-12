import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toDeterministicUuid(seed: string): string {
  const trimmed = seed.trim();
  if (UUID_REGEX.test(trimmed)) return trimmed.toLowerCase();
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function hashOrderPayload(
  symbol: string,
  side: string,
  type: string,
  price: Prisma.Decimal | null,
  quantity: Prisma.Decimal | null,
  quoteAmount?: Prisma.Decimal | null,
  timeInForce = 'GTC',
  stopPrice?: Prisma.Decimal | null,
  callbackRate?: Prisma.Decimal | null,
  activationPrice?: Prisma.Decimal | null,
): string {
  const priceStr = price ? price.toFixed(18) : 'MARKET';
  const qtyStr = quantity ? quantity.toFixed(18) : 'QUOTE_BUDGET';
  const stopStr = stopPrice ? stopPrice.toFixed(18) : '';
  const budgetStr = quoteAmount ? quoteAmount.toFixed(18) : '';
  const rateStr = callbackRate ? callbackRate.toFixed(4) : '';
  const actStr = activationPrice ? activationPrice.toFixed(18) : '';
  const raw = `${symbol}|${side}|${type}|${timeInForce}|${priceStr}|${stopStr}|${qtyStr}|${budgetStr}|${rateStr}|${actStr}`;
  return createHash('sha256').update(raw).digest('hex');
}

export function hashOcoOrderPayload(
  symbol: string,
  side: string,
  quantity: Prisma.Decimal,
  limitPrice: Prisma.Decimal,
  stopPrice: Prisma.Decimal,
  stopLimitPrice: Prisma.Decimal,
  timeInForce = 'GTC',
): string {
  const raw = `OCO|${symbol}|${side}|${timeInForce}|${quantity.toFixed(18)}|${limitPrice.toFixed(18)}|${stopPrice.toFixed(18)}|${stopLimitPrice.toFixed(18)}`;
  return createHash('sha256').update(raw).digest('hex');
}
