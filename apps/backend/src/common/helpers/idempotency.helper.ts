import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma';

export function hashOrderPayload(
  symbol: string,
  side: string,
  type: string,
  price: Prisma.Decimal | null,
  quantity: Prisma.Decimal,
  quoteAmount?: Prisma.Decimal | null,
  timeInForce = 'GTC',
  stopPrice?: Prisma.Decimal | null,
  callbackRate?: Prisma.Decimal | null,
  activationPrice?: Prisma.Decimal | null,
): string {
  const priceStr = price ? price.toFixed(18) : 'MARKET';
  const stopStr = stopPrice ? stopPrice.toFixed(18) : '';
  const budgetStr = quoteAmount ? quoteAmount.toFixed(18) : '';
  const rateStr = callbackRate ? callbackRate.toFixed(4) : '';
  const actStr = activationPrice ? activationPrice.toFixed(18) : '';
  const raw = `${symbol}|${side}|${type}|${timeInForce}|${priceStr}|${stopStr}|${quantity.toFixed(18)}|${budgetStr}|${rateStr}|${actStr}`;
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
