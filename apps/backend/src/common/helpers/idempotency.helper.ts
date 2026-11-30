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
): string {
  const priceStr = price ? price.toFixed(18) : 'MARKET';
  const stopStr = stopPrice ? stopPrice.toFixed(18) : '';
  const budgetStr = quoteAmount ? quoteAmount.toFixed(18) : '';
  const raw = `${symbol}|${side}|${type}|${timeInForce}|${priceStr}|${stopStr}|${quantity.toFixed(18)}|${budgetStr}`;
  return createHash('sha256').update(raw).digest('hex');
}
