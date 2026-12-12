import type { Prisma } from '../../generated/prisma';
import { MarketNotFoundException } from '../../common';
import type { PrismaService } from '../../core/prisma/prisma.service';

export {
  MARKET_CONSUMER_GROUP,
  MARKET_EVENTS_STREAM,
  ORDERBOOK_CACHE_PREFIX,
} from '../../common';

export async function findPairBySymbolOrThrow<
  TSelect extends Prisma.TradingPairSelect | undefined = undefined,
  TInclude extends Prisma.TradingPairInclude | undefined = undefined,
>(
  prisma: PrismaService,
  symbol: string,
  options?: { select?: TSelect; include?: TInclude },
) {
  const pair = await prisma.tradingPair.findUnique({
    where: { symbol: symbol.toUpperCase() },
    ...(options?.select ? { select: options.select } : {}),
    ...(options?.include ? { include: options.include } : {}),
  });

  if (!pair) {
    throw new MarketNotFoundException();
  }
  return pair as Prisma.TradingPairGetPayload<{
    select: TSelect;
    include: TInclude;
  }>;
}
