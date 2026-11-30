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
): string {
  const priceStr = price ? price.toFixed(18) : 'MARKET';
  const budgetStr = quoteAmount ? quoteAmount.toFixed(18) : '';
  const raw = `${symbol}|${side}|${type}|${timeInForce}|${priceStr}|${quantity.toFixed(18)}|${budgetStr}`;
  return createHash('sha256').update(raw).digest('hex');
}
