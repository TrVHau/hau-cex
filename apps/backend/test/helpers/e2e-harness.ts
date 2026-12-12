import { HttpStatus, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { type App } from 'supertest/types';
import { Redis } from 'ioredis';
import { AppModule } from '../../src/app.module';
import { configureApiApp } from '../../src/app.setup';
import { ORDERBOOK_CACHE_PREFIX } from '../../src/common';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { LedgerBalanceType, LedgerEntryType } from '../../src/generated/prisma';
import { RedisIoAdapter } from '../../src/modules/market/gateways/redis-io.adapter';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface WalletDto {
  id: string;
  assetSymbol: string;
  assetName: string;
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
}

export interface OrderDto {
  orderId: string;
  symbol: string;
  side: string;
  type: string;
  timeInForce?: string;
  status: string;
  price: string | null;
  stopPrice?: string | null;
  quoteBudget?: string | null;
  quantity: string;
  filledQuantity: string;
  remainingQuantity: string;
  lockedAmount?: string;
  remainingLockedAmount?: string;
}

export interface OrderBookDto {
  bids: [string, string][];
  asks: [string, string][];
}

export interface ApiResponse<T> {
  data: T;
  requestId: string;
}

export const BASE = '/api/v1';
export const PASSWORD = '123456';
export const BTC_USDT = 'BTC_USDT';
export const FEE_RATE = 0.001;

export const SEED = {
  alice: { usdt: { avail: 7000, locked: 3000 }, btc: { avail: 0.5, locked: 0 } },
  bob: { usdt: { avail: 5000, locked: 1998 }, btc: { avail: 0.5, locked: 0 } },
  treasury: { usdt: { avail: 1000000, locked: 0 } },
};

export interface E2eContext {
  app: INestApplication<App>;
  prisma: PrismaService;
  redis: Redis;
  marketId: string;
  aliceId: string;
  bobId: string;
  treasuryId: string;
  usdtId: string;
  btcId: string;
  aliceToken: string;
  bobToken: string;
  adminToken: string;
  baseUrl?: string;
  close: () => Promise<void>;
}

let _ikeyCounter = 1;
export function ikey(): string {
  return `e2e-${Date.now()}-${_ikeyCounter++}`;
}

export async function waitFor(
  condition: () => Promise<boolean>,
  timeoutMs = 15_000,
  intervalMs = 150,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

export function unwrap<T>(res: Response): T {
  const body = res.body as ApiResponse<T>;
  return body.data;
}

export async function clearRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys('rl:*');
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}

export async function login(
  app: INestApplication<App>,
  email: string,
): Promise<TokenPair> {
  const res = await request(app.getHttpServer())
    .post(`${BASE}/auth/login`)
    .send({ email, password: PASSWORD })
    .expect(HttpStatus.OK);
  return unwrap<TokenPair>(res);
}

export async function bootstrapE2eContext(opts?: {
  listen?: boolean;
  withRedisAdapter?: boolean;
}): Promise<E2eContext> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  configureApiApp(app);

  let redisIoAdapter: RedisIoAdapter | null = null;
  if (opts?.withRedisAdapter) {
    const adapter = new RedisIoAdapter(app);
    try {
      await adapter.connectToRedis(
        process.env['REDIS_URL'] || 'redis://localhost:6379',
      );
      app.useWebSocketAdapter(adapter);
      redisIoAdapter = adapter;
    } catch {
      // Fallback cleanly to default in-memory Socket.IO adapter
    }
  }

  let baseUrl: string | undefined;
  if (opts?.listen) {
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  } else {
    await app.init();
  }

  const prisma = app.get(PrismaService);
  const redis = app.get<Redis>('REDIS_CLIENT');
  await clearRateLimits(redis);

  const [market, alice, bob, treasury, usdt, btc] = await Promise.all([
    prisma.tradingPair.findUniqueOrThrow({ where: { symbol: BTC_USDT } }),
    prisma.user.findUniqueOrThrow({ where: { email: 'alice@haucex.com' } }),
    prisma.user.findUniqueOrThrow({ where: { email: 'bob@haucex.com' } }),
    prisma.user.findUniqueOrThrow({ where: { email: 'treasury@haucex.com' } }),
    prisma.asset.findUniqueOrThrow({ where: { symbol: 'USDT' } }),
    prisma.asset.findUniqueOrThrow({ where: { symbol: 'BTC' } }),
  ]);

  const [aliceAuth, bobAuth, adminAuth] = await Promise.all([
    login(app, 'alice@haucex.com'),
    login(app, 'bob@haucex.com'),
    login(app, 'admin@haucex.com'),
  ]);

  return {
    app,
    prisma,
    redis,
    marketId: market.id,
    aliceId: alice.id,
    bobId: bob.id,
    treasuryId: treasury.id,
    usdtId: usdt.id,
    btcId: btc.id,
    aliceToken: aliceAuth.accessToken,
    bobToken: bobAuth.accessToken,
    adminToken: adminAuth.accessToken,
    baseUrl,
    close: async () => {
      await redisIoAdapter?.close();
      await app.close();
    },
  };
}

export async function getWallets(
  app: INestApplication<App>,
  token: string,
): Promise<WalletDto[]> {
  const res = await request(app.getHttpServer())
    .get(`${BASE}/wallets`)
    .set('Authorization', `Bearer ${token}`)
    .expect(HttpStatus.OK);
  return unwrap<WalletDto[]>(res);
}

export async function getWallet(
  app: INestApplication<App>,
  token: string,
  assetSymbol: string,
): Promise<WalletDto> {
  const wallets = await getWallets(app, token);
  const w = wallets.find((x) => x.assetSymbol === assetSymbol);
  if (!w) throw new Error(`Wallet for asset ${assetSymbol} not found`);
  return w;
}

export async function placeOrder(
  app: INestApplication<App>,
  token: string,
  opts: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type?: 'LIMIT' | 'MARKET' | 'STOP_LIMIT';
    timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'POST_ONLY';
    price?: string;
    stopPrice?: string;
    quantity?: string;
    quoteAmount?: string;
  },
): Promise<OrderDto> {
  const res = await request(app.getHttpServer())
    .post(`${BASE}/orders`)
    .set('Authorization', `Bearer ${token}`)
    .set('idempotency-key', ikey())
    .send({
      symbol: opts.symbol,
      side: opts.side,
      type: opts.type ?? 'LIMIT',
      ...(opts.timeInForce ? { timeInForce: opts.timeInForce } : {}),
      ...(opts.price !== undefined ? { price: opts.price } : {}),
      ...(opts.stopPrice !== undefined ? { stopPrice: opts.stopPrice } : {}),
      ...(opts.quantity !== undefined ? { quantity: opts.quantity } : {}),
      ...(opts.quoteAmount !== undefined ? { quoteAmount: opts.quoteAmount } : {}),
    })
    .expect(HttpStatus.CREATED);
  return unwrap<OrderDto>(res);
}

export async function amendOrder(
  app: INestApplication<App>,
  token: string,
  orderId: string,
  dto: { price?: string; quantity?: string },
): Promise<OrderDto> {
  const res = await request(app.getHttpServer())
    .patch(`${BASE}/orders/${orderId}`)
    .set('Authorization', `Bearer ${token}`)
    .send(dto)
    .expect(HttpStatus.OK);
  return unwrap<OrderDto>(res);
}

export async function getOrder(
  app: INestApplication<App>,
  token: string,
  orderId: string,
): Promise<OrderDto> {
  const res = await request(app.getHttpServer())
    .get(`${BASE}/orders/${orderId}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(HttpStatus.OK);
  return unwrap<OrderDto>(res);
}

export async function cancelOrder(
  app: INestApplication<App>,
  token: string,
  orderId: string,
): Promise<void> {
  await request(app.getHttpServer())
    .post(`${BASE}/orders/${orderId}/cancel`)
    .set('Authorization', `Bearer ${token}`)
    .expect(HttpStatus.OK);
}

export async function cancelAllOrders(
  app: INestApplication<App>,
  token: string,
  symbol?: string,
): Promise<{ cancelledCount: number; orderIds: string[] }> {
  const path = symbol
    ? `${BASE}/orders?symbol=${encodeURIComponent(symbol)}`
    : `${BASE}/orders`;
  const res = await request(app.getHttpServer())
    .delete(path)
    .set('Authorization', `Bearer ${token}`)
    .expect(HttpStatus.OK);
  return unwrap<{ cancelledCount: number; orderIds: string[] }>(res);
}

export async function waitOrderStatus(
  app: INestApplication<App>,
  token: string,
  orderId: string,
  ...statuses: string[]
): Promise<OrderDto> {
  let order: OrderDto = { orderId } as OrderDto;
  await waitFor(async () => {
    order = await getOrder(app, token, orderId);
    return statuses.includes(order.status);
  });
  return order;
}

export async function getOrderBook(
  app: INestApplication<App>,
  symbol: string,
): Promise<OrderBookDto> {
  const res = await request(app.getHttpServer())
    .get(`${BASE}/markets/${symbol}/order-book`)
    .expect(HttpStatus.OK);
  return unwrap<OrderBookDto>(res);
}

export async function waitOrderBook(
  app: INestApplication<App>,
  symbol: string,
  predicate: (book: OrderBookDto) => boolean,
  timeoutMs = 10_000,
): Promise<OrderBookDto> {
  let latest: OrderBookDto = { bids: [], asks: [] };
  await waitFor(async () => {
    latest = await getOrderBook(app, symbol);
    return predicate(latest);
  }, timeoutMs);
  return latest;
}

export async function waitMarketReady(
  prisma: PrismaService,
  marketId: string,
  timeoutMs = 15_000,
): Promise<void> {
  await waitFor(async () => {
    const mkt = await prisma.tradingPair.findUniqueOrThrow({
      where: { id: marketId },
    });
    return mkt.status === 'READY';
  }, timeoutMs);
}

export async function openMarket(
  app: INestApplication<App>,
  prisma: PrismaService,
  marketId: string,
  adminToken: string,
): Promise<void> {
  await request(app.getHttpServer())
    .post(`${BASE}/admin/markets/${marketId}/open`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(HttpStatus.OK);

  await waitMarketReady(prisma, marketId);
}

export async function ensureMarketReady(ctx: E2eContext): Promise<void> {
  const mkt = await ctx.prisma.tradingPair.findUniqueOrThrow({
    where: { id: ctx.marketId },
  });
  if (mkt.status === 'READY') return;
  if (mkt.status === 'SUSPENDED') {
    await openMarket(ctx.app, ctx.prisma, ctx.marketId, ctx.adminToken);
    return;
  }
  // RECOVERING — wait for OpenMarketBootstrapService to finish
  await waitMarketReady(ctx.prisma, ctx.marketId);
}

/**
 * Reset Go Engine active book cleanly via CancelAll, then wipe transactional tables
 * and restore seeded wallet balances alongside matching INITIAL_BALANCE ledger entries.
 */
export async function resetTradingState(ctx: E2eContext): Promise<void> {
  await clearRateLimits(ctx.redis);
  await ensureMarketReady(ctx);

  await Promise.all([
    cancelAllOrders(ctx.app, ctx.aliceToken, BTC_USDT),
    cancelAllOrders(ctx.app, ctx.bobToken, BTC_USDT),
  ]);

  await waitFor(async () => {
    const activeCount = await ctx.prisma.order.count({
      where: {
        tradingPairId: ctx.marketId,
        status: {
          in: ['PENDING', 'TRIGGER_PENDING', 'OPEN', 'PARTIALLY_FILLED', 'CANCEL_PENDING'],
        },
      },
    });
    return activeCount === 0;
  }, 15_000);

  await ctx.prisma.$transaction(async (tx) => {
    await tx.trade.deleteMany({});
    await tx.processedEvent.deleteMany({});
    await tx.outboxEvent.deleteMany({});
    await tx.order.deleteMany({});
    await tx.ledgerEntry.deleteMany({
      where: { userId: { in: [ctx.aliceId, ctx.bobId, ctx.treasuryId] } },
    });

    const resetWallet = async (
      userId: string,
      assetId: string,
      avail: string,
      locked: string,
    ) => {
      const wallet = await tx.wallet.upsert({
        where: { userId_assetId: { userId, assetId } },
        update: { availableBalance: avail, lockedBalance: locked },
        create: { userId, assetId, availableBalance: avail, lockedBalance: locked },
      });

      const entries: Array<{
        walletId: string;
        userId: string;
        assetId: string;
        entryType: LedgerEntryType;
        balanceType: LedgerBalanceType;
        amount: string;
        beforeBalance: string;
        afterBalance: string;
        referenceType: string;
        referenceId: string;
        operationId: string;
      }> = [];

      if (Number(avail) > 0) {
        entries.push({
          walletId: wallet.id,
          userId,
          assetId,
          entryType: LedgerEntryType.INITIAL_BALANCE,
          balanceType: LedgerBalanceType.AVAILABLE,
          amount: avail,
          beforeBalance: '0',
          afterBalance: avail,
          referenceType: 'SYSTEM',
          referenceId: userId,
          operationId: randomUUID(),
        });
      }
      if (Number(locked) > 0) {
        entries.push({
          walletId: wallet.id,
          userId,
          assetId,
          entryType: LedgerEntryType.ORDER_LOCK,
          balanceType: LedgerBalanceType.LOCKED,
          amount: locked,
          beforeBalance: '0',
          afterBalance: locked,
          referenceType: 'SYSTEM',
          referenceId: userId,
          operationId: randomUUID(),
        });
      }
      if (entries.length > 0) {
        await tx.ledgerEntry.createMany({ data: entries });
      }
    };

    await resetWallet(
      ctx.aliceId,
      ctx.usdtId,
      String(SEED.alice.usdt.avail),
      String(SEED.alice.usdt.locked),
    );
    await resetWallet(
      ctx.aliceId,
      ctx.btcId,
      String(SEED.alice.btc.avail),
      String(SEED.alice.btc.locked),
    );
    await resetWallet(
      ctx.bobId,
      ctx.usdtId,
      String(SEED.bob.usdt.avail),
      String(SEED.bob.usdt.locked),
    );
    await resetWallet(
      ctx.bobId,
      ctx.btcId,
      String(SEED.bob.btc.avail),
      String(SEED.bob.btc.locked),
    );
    await resetWallet(
      ctx.treasuryId,
      ctx.usdtId,
      String(SEED.treasury.usdt.avail),
      String(SEED.treasury.usdt.locked),
    );
    await resetWallet(ctx.treasuryId, ctx.btcId, '0', '0');
  });

  await ctx.redis.del(
    `${ORDERBOOK_CACHE_PREFIX}${BTC_USDT}`,
    `${ORDERBOOK_CACHE_PREFIX}${ctx.marketId}`,
  );
}
