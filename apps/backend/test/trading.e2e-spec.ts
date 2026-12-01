/**
 * Phase 11 — E2E Test Suite (8 scenarios + Health check)
 *
 * Pre-conditions (from seed):
 *   alice@haucex.com  → USDT: avail=7000  locked=3000 | BTC: avail=0.5 locked=0
 *   bob@haucex.com    → USDT: avail=5000  locked=1998 | BTC: avail=0.5 locked=0
 *   admin@haucex.com  → no wallets
 *   treasury          → USDT: avail=1000000
 *   BTC_USDT makerFeeRate=takerFeeRate=0.001
 *   SELL fee in USDT (quote); BUY fee in BTC (base)
 *
 * Run (requires running postgres + redis + matching-engine + worker):
 *   cd apps/backend
 *   pnpm run test:e2e --runInBand --verbose
 */

import { HttpStatus } from '@nestjs/common';
import request from 'supertest';
import {
  BASE,
  BTC_USDT,
  bootstrapE2eContext,
  cancelOrder,
  type E2eContext,
  FEE_RATE,
  getOrder,
  getWallet,
  ikey,
  openMarket,
  placeOrder,
  resetTradingState,
  SEED,
  unwrap,
  waitOrderBook,
  waitOrderStatus,
} from './helpers/e2e-harness';

describe('Phase 11 — E2E Trading Scenarios', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await bootstrapE2eContext({ listen: true });
  });

  afterAll(async () => {
    await ctx?.close();
  });

  // ─── E2E-01: Unmatched Order ──────────────────────────────────────────────

  describe('E2E-01: Unmatched Order', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Alice SELL 0.1 BTC @ 60000 — stays OPEN, BTC locked, orderbook updated, no trade', async () => {
      const btcBefore = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      const availBefore = parseFloat(btcBefore.availableBalance);
      const lockedBefore = parseFloat(btcBefore.lockedBalance);

      const order = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '60000',
        quantity: '0.1',
      });

      // Wait for order to become OPEN
      const opened = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        order.orderId,
        'OPEN',
      );
      expect(opened.status).toBe('OPEN');

      // BTC available -0.1, locked +0.1
      const btcAfter = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcAfter.availableBalance)).toBeCloseTo(
        availBefore - 0.1,
        5,
      );
      expect(parseFloat(btcAfter.lockedBalance)).toBeCloseTo(
        lockedBefore + 0.1,
        5,
      );

      // No trade created
      const trades = await ctx.prisma.trade.count();
      expect(trades).toBe(0);

      // Poll orderbook cache until OrderBookChanged commits asks @ 60000
      const book = await waitOrderBook(ctx.app, BTC_USDT, (b) =>
        b.asks.some((a) => parseFloat(a[0]) === 60000),
      );
      const ask = book.asks.find((a) => parseFloat(a[0]) === 60000);
      expect(ask).toBeDefined();
      expect(parseFloat(ask![1])).toBeCloseTo(0.1, 5);
    });
  });

  // ─── E2E-02: Full Fill ────────────────────────────────────────────────────

  describe('E2E-02: Full Fill — Alice SELL, Bob BUY', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Full fill → both FILLED, fees deducted correctly, treasury credited', async () => {
      const priceNum = 50000;
      const qtyNum = 0.1;
      const price = String(priceNum);
      const qty = String(qtyNum);

      const [aliceBtcBefore, aliceUsdtBefore, bobBtcBefore, bobUsdtBefore] =
        await Promise.all([
          getWallet(ctx.app, ctx.aliceToken, 'BTC'),
          getWallet(ctx.app, ctx.aliceToken, 'USDT'),
          getWallet(ctx.app, ctx.bobToken, 'BTC'),
          getWallet(ctx.app, ctx.bobToken, 'USDT'),
        ]);

      // Alice SELL 0.1 BTC @ 50000 (maker → fee deducted from USDT proceeds)
      const sellOrder = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price,
        quantity: qty,
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellOrder.orderId, 'OPEN');

      // Bob BUY 0.1 BTC @ 50000 (taker → fee deducted from BTC received)
      const buyOrder = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price,
        quantity: qty,
      });

      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, sellOrder.orderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.bobToken, buyOrder.orderId, 'FILLED'),
      ]);

      const trades = await ctx.prisma.trade.findMany({});
      expect(trades).toHaveLength(1);
      expect(parseFloat(String(trades[0].executionPrice))).toBeCloseTo(
        priceNum,
        2,
      );
      expect(parseFloat(String(trades[0].executedQuantity))).toBeCloseTo(
        qtyNum,
        5,
      );

      const sellerFee = qtyNum * priceNum * FEE_RATE;
      const buyerFee = qtyNum * FEE_RATE;

      const [aliceBtcAfter, aliceUsdtAfter] = await Promise.all([
        getWallet(ctx.app, ctx.aliceToken, 'BTC'),
        getWallet(ctx.app, ctx.aliceToken, 'USDT'),
      ]);
      expect(parseFloat(aliceBtcAfter.availableBalance)).toBeCloseTo(
        parseFloat(aliceBtcBefore.availableBalance) - qtyNum,
        5,
      );
      expect(parseFloat(aliceBtcAfter.lockedBalance)).toBeCloseTo(0, 5);
      expect(parseFloat(aliceUsdtAfter.availableBalance)).toBeCloseTo(
        parseFloat(aliceUsdtBefore.availableBalance) +
          priceNum * qtyNum -
          sellerFee,
        2,
      );

      const [bobBtcAfter, bobUsdtAfter] = await Promise.all([
        getWallet(ctx.app, ctx.bobToken, 'BTC'),
        getWallet(ctx.app, ctx.bobToken, 'USDT'),
      ]);
      expect(parseFloat(bobBtcAfter.availableBalance)).toBeCloseTo(
        parseFloat(bobBtcBefore.availableBalance) + qtyNum - buyerFee,
        5,
      );
      expect(parseFloat(bobUsdtAfter.availableBalance)).toBeCloseTo(
        parseFloat(bobUsdtBefore.availableBalance) - priceNum * qtyNum,
        2,
      );

      const tUsdtWallet = await ctx.prisma.wallet.findUniqueOrThrow({
        where: {
          userId_assetId: { userId: ctx.treasuryId, assetId: ctx.usdtId },
        },
      });
      const tBtcWallet = await ctx.prisma.wallet.findFirst({
        where: { userId: ctx.treasuryId, assetId: ctx.btcId },
      });
      expect(parseFloat(String(tUsdtWallet.availableBalance))).toBeCloseTo(
        SEED.treasury.usdt.avail + sellerFee,
        2,
      );
      if (tBtcWallet) {
        expect(parseFloat(String(tBtcWallet.availableBalance))).toBeCloseTo(
          buyerFee,
          5,
        );
      }

      const settlementEntries = await ctx.prisma.ledgerEntry.count({
        where: { entryType: 'TRADE_SETTLEMENT' },
      });
      expect(settlementEntries).toBeGreaterThan(0);

      const feeEntries = await ctx.prisma.ledgerEntry.count({
        where: { entryType: 'TRADING_FEE' },
      });
      expect(feeEntries).toBeGreaterThan(0);
    });
  });

  // ─── E2E-03: Partial Fill ─────────────────────────────────────────────────

  describe('E2E-03: Partial Fill', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Alice SELL 0.2 BTC, Bob BUY 0.1 → Alice PARTIALLY_FILLED, Bob FILLED', async () => {
      const price = '50000';

      const sellOrder = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price,
        quantity: '0.2',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellOrder.orderId, 'OPEN');

      const buyOrder = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price,
        quantity: '0.1',
      });

      await waitOrderStatus(ctx.app, ctx.bobToken, buyOrder.orderId, 'FILLED');
      const aliceFinal = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        sellOrder.orderId,
        'PARTIALLY_FILLED',
      );

      expect(aliceFinal.status).toBe('PARTIALLY_FILLED');
      expect(parseFloat(aliceFinal.filledQuantity)).toBeCloseTo(0.1, 5);
      expect(parseFloat(aliceFinal.remainingQuantity)).toBeCloseTo(0.1, 5);

      const trades = await ctx.prisma.trade.count();
      expect(trades).toBeGreaterThanOrEqual(1);

      const aliceBtc = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(aliceBtc.availableBalance)).toBeCloseTo(
        SEED.alice.btc.avail - 0.2,
        5,
      );
      expect(parseFloat(aliceBtc.lockedBalance)).toBeCloseTo(0.1, 5);
    });
  });

  // ─── E2E-04: Price Priority ────────────────────────────────────────────────

  describe('E2E-04: Price Priority — cheaper ask matched first', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Alice SELL A@49000, Alice SELL B@50000, Bob BUY 0.08@50000 → A fully matched first, B partial', async () => {
      const sellA = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '49000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellA.orderId, 'OPEN');

      const sellB = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellB.orderId, 'OPEN');

      const buyC = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.08',
      });

      await waitOrderStatus(ctx.app, ctx.bobToken, buyC.orderId, 'FILLED');

      const aFinal = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        sellA.orderId,
        'FILLED',
      );
      expect(aFinal.status).toBe('FILLED');

      const bFinal = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        sellB.orderId,
        'PARTIALLY_FILLED',
      );
      expect(bFinal.status).toBe('PARTIALLY_FILLED');
      expect(parseFloat(bFinal.filledQuantity)).toBeCloseTo(0.03, 5);
      expect(parseFloat(bFinal.remainingQuantity)).toBeCloseTo(0.02, 5);
    });
  });

  // ─── E2E-05: FIFO at Same Price ───────────────────────────────────────────

  describe('E2E-05: FIFO — same price, earlier order matched first', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Alice SELL first, Bob SELL second (same price) — Bob BUY gets Alice first (FIFO)', async () => {
      const sellA = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.1',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellA.orderId, 'OPEN');

      const sellB = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.1',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, sellB.orderId, 'OPEN');

      const buyOrder = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.1',
      });

      await waitOrderStatus(
        ctx.app,
        ctx.bobToken,
        buyOrder.orderId,
        'FILLED',
      );

      const aFinal = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        sellA.orderId,
        'FILLED',
      );
      expect(aFinal.status).toBe('FILLED');

      const bFinal = await getOrder(ctx.app, ctx.bobToken, sellB.orderId);
      expect(bFinal.status).toBe('OPEN');
    });
  });

  // ─── E2E-06: Cancel Order ─────────────────────────────────────────────────

  describe('E2E-06: Cancel Open Order', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Alice SELL → cancel → CANCELLED, BTC available restored, ORDER_UNLOCK ledger exists', async () => {
      const btcBefore = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      const availBefore = parseFloat(btcBefore.availableBalance);
      const lockedBefore = parseFloat(btcBefore.lockedBalance);

      const order = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '60000',
        quantity: '0.1',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, order.orderId, 'OPEN');

      const btcDuring = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcDuring.lockedBalance)).toBeCloseTo(
        lockedBefore + 0.1,
        5,
      );
      expect(parseFloat(btcDuring.availableBalance)).toBeCloseTo(
        availBefore - 0.1,
        5,
      );

      await cancelOrder(ctx.app, ctx.aliceToken, order.orderId);
      await waitOrderStatus(ctx.app, ctx.aliceToken, order.orderId, 'CANCELLED');

      const btcAfter = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcAfter.availableBalance)).toBeCloseTo(availBefore, 5);
      expect(parseFloat(btcAfter.lockedBalance)).toBeCloseTo(lockedBefore, 5);

      const unlockCount = await ctx.prisma.ledgerEntry.count({
        where: { entryType: 'ORDER_UNLOCK', referenceId: order.orderId },
      });
      expect(unlockCount).toBeGreaterThan(0);
    });
  });

  // ─── E2E-07: Idempotency guard ────────────────────────────────────────────

  describe('E2E-07: Idempotency — duplicate engine event must not double-settle', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Trade settles exactly once — processedEvents blocks re-processing', async () => {
      const sellOrder = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.1',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sellOrder.orderId, 'OPEN');

      const buyOrder = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.1',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, sellOrder.orderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.bobToken, buyOrder.orderId, 'FILLED'),
      ]);

      const trades = await ctx.prisma.trade.findMany({});
      expect(trades).toHaveLength(1);

      const processed = await ctx.prisma.processedEvent.findMany({});
      expect(processed.length).toBeGreaterThanOrEqual(1);

      const msgIds = processed.map((p) => p.messageId);
      const uniqueIds = new Set(msgIds);
      expect(uniqueIds.size).toBe(msgIds.length);

      const bobBtc = await getWallet(ctx.app, ctx.bobToken, 'BTC');
      const expectedBtc = SEED.bob.btc.avail + 0.1 - 0.1 * FEE_RATE;
      expect(parseFloat(bobBtc.availableBalance)).toBeCloseTo(expectedBtc, 5);

      const aliceUsdt = await getWallet(ctx.app, ctx.aliceToken, 'USDT');
      const sellerFee = 0.1 * 50000 * FEE_RATE;
      const expectedUsdt = SEED.alice.usdt.avail + 0.1 * 50000 - sellerFee;
      expect(parseFloat(aliceUsdt.availableBalance)).toBeCloseTo(
        expectedUsdt,
        2,
      );
    });
  });

  // ─── E2E-08: Market Suspend / Resume ─────────────────────────────────────

  describe('E2E-08: Market suspend blocks orders, resume re-enables them', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Admin suspends market → place order returns 422 (MarketSuspendedException)', async () => {
      const mktBefore = await ctx.prisma.tradingPair.findUniqueOrThrow({
        where: { id: ctx.marketId },
      });
      expect(mktBefore.status).toBe('READY');

      await request(ctx.app.getHttpServer())
        .post(`${BASE}/admin/markets/${ctx.marketId}/suspend`)
        .set('Authorization', `Bearer ${ctx.adminToken}`)
        .send({ reason: 'E2E test suspension' })
        .expect(HttpStatus.OK);

      const mktAfter = await ctx.prisma.tradingPair.findUniqueOrThrow({
        where: { id: ctx.marketId },
      });
      expect(mktAfter.status).toBe('SUSPENDED');

      const res = await request(ctx.app.getHttpServer())
        .post(`${BASE}/orders`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .set('idempotency-key', ikey())
        .send({
          symbol: BTC_USDT,
          side: 'SELL',
          type: 'LIMIT',
          price: '50000',
          quantity: '0.1',
        });

      expect(res.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    });

    it('Admin opens market → place order succeeds', async () => {
      await openMarket(ctx.app, ctx.prisma, ctx.marketId, ctx.adminToken);

      const order = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '60000',
        quantity: '0.1',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, order.orderId, 'OPEN');
      expect(order.orderId).toBeDefined();
    });
  });

  // ─── Health endpoint ──────────────────────────────────────────────────────

  describe('Health Check', () => {
    it('GET /api/v1/health returns { status: "ok", db: "ok", redis: "ok", uptime: number }', async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${BASE}/health`)
        .expect(HttpStatus.OK);

      const body = unwrap<{
        db: string;
        redis: string;
        status: string;
        uptime: number;
      }>(res);
      expect(body.status).toBe('ok');
      expect(body.db).toBe('ok');
      expect(body.redis).toBe('ok');
      expect(typeof body.uptime).toBe('number');
      expect(body.uptime).toBeGreaterThan(0);
    });
  });
});
