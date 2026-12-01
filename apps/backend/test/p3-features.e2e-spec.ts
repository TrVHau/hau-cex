/**
 * P2 & P3 Feature E2E Test Suite
 *
 * Covers:
 *   1. MARKET BUY (quoteAmount + budget refund) & MARKET SELL
 *   2. Self-Trade Prevention (STP) & Cancel All
 *   3. Time-In-Force (POST_ONLY, FOK, IOC)
 *   4. AmendOrder (PATCH /orders/:orderId + POST_ONLY reject delta refund)
 *   5. STOP_LIMIT trigger cascade via TradeCreated
 *   6. Private WebSocket /ws (user.subscribe, order.updated, wallet.updated)
 *   7. Admin Assets/Markets CRUD + AdminAuditLog + Swagger /api/docs-json
 */

import { HttpStatus } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import {
  BASE,
  BTC_USDT,
  amendOrder,
  bootstrapE2eContext,
  cancelAllOrders,
  cancelOrder,
  type E2eContext,
  FEE_RATE,
  getOrder,
  getWallet,
  placeOrder,
  resetTradingState,
  SEED,
  unwrap,
  waitFor,
  waitOrderBook,
  waitOrderStatus,
} from './helpers/e2e-harness';

describe('P2 & P3 — Advanced Trading, WebSocket & Admin E2E', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await bootstrapE2eContext({ listen: true, withRedisAdapter: true });
  });

  afterAll(async () => {
    await ctx?.close();
  });

  // ─── 1. MARKET Orders ─────────────────────────────────────────────────────

  describe('P3-E2E-01: MARKET BUY (quoteAmount) & MARKET SELL', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('MARKET BUY by quoteAmount matches ask and unlocks unused budget; MARKET SELL matches resting bid', async () => {
      // Alice rests SELL 0.02 BTC @ 50000 (= 1000 USDT)
      const ask = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.02',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, ask.orderId, 'OPEN');
      await waitOrderBook(ctx.app, BTC_USDT, (b) =>
        b.asks.some((lvl) => parseFloat(lvl[0]) === 50000),
      );

      // Bob sends MARKET BUY with quoteAmount=1500 (500 USDT leftover must unlock)
      const mktBuy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        type: 'MARKET',
        quoteAmount: '1500',
      });
      const buyDone = await waitOrderStatus(
        ctx.app,
        ctx.bobToken,
        mktBuy.orderId,
        'FILLED',
        'CANCELLED',
      );
      await waitOrderStatus(ctx.app, ctx.aliceToken, ask.orderId, 'FILLED');

      expect(parseFloat(buyDone.filledQuantity)).toBeCloseTo(0.02, 5);

      const bobUsdt = await getWallet(ctx.app, ctx.bobToken, 'USDT');
      expect(parseFloat(bobUsdt.availableBalance)).toBeCloseTo(
        SEED.bob.usdt.avail - 1000,
        2,
      );
      expect(parseFloat(bobUsdt.lockedBalance)).toBeCloseTo(
        SEED.bob.usdt.locked,
        2,
      );

      const bobBtc = await getWallet(ctx.app, ctx.bobToken, 'BTC');
      expect(parseFloat(bobBtc.availableBalance)).toBeCloseTo(
        SEED.bob.btc.avail + 0.02 * (1 - FEE_RATE),
        5,
      );

      // Bob rests BID 0.02 @ 49000; Alice executes MARKET SELL 0.02
      const bid = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '49000',
        quantity: '0.02',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, bid.orderId, 'OPEN');

      const mktSell = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        type: 'MARKET',
        quantity: '0.02',
      });
      const sellDone = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        mktSell.orderId,
        'FILLED',
      );
      await waitOrderStatus(ctx.app, ctx.bobToken, bid.orderId, 'FILLED');
      expect(parseFloat(sellDone.filledQuantity)).toBeCloseTo(0.02, 5);
    });
  });

  // ─── 2. STP & Cancel All ──────────────────────────────────────────────────

  describe('P3-E2E-02: Self-Trade Prevention (STP) & Cancel All', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('STP cancels own maker instead of self-matching; Cancel All cancels multiple orders cleanly', async () => {
      const aliceAsk = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, aliceAsk.orderId, 'OPEN');

      const bobAsk = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, bobAsk.orderId, 'OPEN');

      // Alice BUY 0.05 @ 50000 -> must cancel aliceAsk via STP and match bobAsk
      const aliceBuy = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.05',
      });

      const [ownMaker, bobMaker, incoming] = await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, aliceAsk.orderId, 'CANCELLED'),
        waitOrderStatus(ctx.app, ctx.bobToken, bobAsk.orderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, aliceBuy.orderId, 'FILLED'),
      ]);
      expect(ownMaker.status).toBe('CANCELLED');
      expect(bobMaker.status).toBe('FILLED');
      expect(incoming.status).toBe('FILLED');

      const trades = await ctx.prisma.trade.findMany({});
      expect(trades).toHaveLength(1);
      expect(trades[0].makerOrderId).toBe(bobAsk.orderId);

      // Cancel All: Alice places 2 open orders then deletes all
      const open1 = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '61000',
        quantity: '0.02',
      });
      const open2 = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '62000',
        quantity: '0.03',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, open1.orderId, 'OPEN'),
        waitOrderStatus(ctx.app, ctx.aliceToken, open2.orderId, 'OPEN'),
      ]);

      const res = await cancelAllOrders(ctx.app, ctx.aliceToken, BTC_USDT);
      expect(res.cancelledCount).toBe(2);

      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, open1.orderId, 'CANCELLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, open2.orderId, 'CANCELLED'),
      ]);

      const aliceBtc = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(aliceBtc.lockedBalance)).toBeCloseTo(0, 5);
    });
  });

  // ─── 3. Time-In-Force: POST_ONLY, FOK, IOC ────────────────────────────────

  describe('P3-E2E-03: Time-In-Force (POST_ONLY / FOK / IOC)', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('POST_ONLY crossing rejects; FOK rejects insufficient & fills sufficient; IOC partial fills + cancels remainder', async () => {
      const ask = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.04',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, ask.orderId, 'OPEN');

      // POST_ONLY crosses best ask -> REJECTED
      const postOnly = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        timeInForce: 'POST_ONLY',
        price: '50000',
        quantity: '0.01',
      });
      const poDone = await waitOrderStatus(
        ctx.app,
        ctx.bobToken,
        postOnly.orderId,
        'REJECTED',
      );
      expect(poDone.status).toBe('REJECTED');

      // FOK exceeding ask liquidity (wants 0.06 > 0.04) -> REJECTED
      const fokFail = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        timeInForce: 'FOK',
        price: '50000',
        quantity: '0.06',
      });
      const fokFailDone = await waitOrderStatus(
        ctx.app,
        ctx.bobToken,
        fokFail.orderId,
        'REJECTED',
      );
      expect(fokFailDone.status).toBe('REJECTED');

      // FOK within ask liquidity (wants 0.02 <= 0.04) -> FILLED
      const fokOk = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        timeInForce: 'FOK',
        price: '50000',
        quantity: '0.02',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, fokOk.orderId, 'FILLED');
      await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        ask.orderId,
        'PARTIALLY_FILLED',
      );

      // IOC wants 0.05 against remaining 0.02 -> fills 0.02, cancels 0.03
      const ioc = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        timeInForce: 'IOC',
        price: '50000',
        quantity: '0.05',
      });
      const iocDone = await waitOrderStatus(
        ctx.app,
        ctx.bobToken,
        ioc.orderId,
        'CANCELLED',
      );
      await waitOrderStatus(ctx.app, ctx.aliceToken, ask.orderId, 'FILLED');
      expect(parseFloat(iocDone.filledQuantity)).toBeCloseTo(0.02, 5);

      const bobUsdt = await getWallet(ctx.app, ctx.bobToken, 'USDT');
      // Bob spent 0.04 * 50000 = 2000 USDT total; rejected & cancelled locked amounts unlocked
      expect(parseFloat(bobUsdt.availableBalance)).toBeCloseTo(
        SEED.bob.usdt.avail - 2000,
        2,
      );
      expect(parseFloat(bobUsdt.lockedBalance)).toBeCloseTo(
        SEED.bob.usdt.locked,
        2,
      );
    });
  });

  // ─── 4. AmendOrder ────────────────────────────────────────────────────────

  describe('P3-E2E-04: AmendOrder (PATCH /orders/:orderId)', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('Amends price/quantity and unlocks delta; POST_ONLY crossing amend is rejected and refunds delta', async () => {
      const sell = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '62000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, sell.orderId, 'OPEN');

      await amendOrder(ctx.app, ctx.aliceToken, sell.orderId, {
        price: '61000',
        quantity: '0.03',
      });
      await waitFor(async () => {
        const o = await getOrder(ctx.app, ctx.aliceToken, sell.orderId);
        return (
          parseFloat(o.price ?? '0') === 61000 &&
          parseFloat(o.quantity) === 0.03
        );
      });

      const aliceBtc = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(aliceBtc.lockedBalance)).toBeCloseTo(0.03, 5);
      expect(parseFloat(aliceBtc.availableBalance)).toBeCloseTo(
        SEED.alice.btc.avail - 0.03,
        5,
      );

      // Bob places POST_ONLY BUY @ 60000 (0.01 BTC => 600 USDT locked)
      const poBuy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        timeInForce: 'POST_ONLY',
        price: '60000',
        quantity: '0.01',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, poBuy.orderId, 'OPEN');

      // Amending POST_ONLY BUY to 61000 crosses Alice ask -> rejected, delta 10 USDT refunded
      await amendOrder(ctx.app, ctx.bobToken, poBuy.orderId, {
        price: '61000',
      });

      await waitFor(async () => {
        const w = await getWallet(ctx.app, ctx.bobToken, 'USDT');
        return Math.abs(parseFloat(w.lockedBalance) - (SEED.bob.usdt.locked + 600)) < 0.01;
      });
      const stillOpen = await getOrder(ctx.app, ctx.bobToken, poBuy.orderId);
      expect(stillOpen.status).toBe('OPEN');
      expect(parseFloat(stillOpen.price ?? '0')).toBeCloseTo(60000, 2);
    });
  });

  // ─── 5. STOP_LIMIT Trigger Engine ─────────────────────────────────────────

  describe('P3-E2E-05: STOP_LIMIT Trigger Cascade', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('STOP_LIMIT stays TRIGGER_PENDING until market trade hits stopPrice, then enters orderbook', async () => {
      // Seed initial lastTradePrice = 50000
      const seedSell = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.01',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, seedSell.orderId, 'OPEN');
      const seedBuy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.01',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, seedSell.orderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.bobToken, seedBuy.orderId, 'FILLED'),
      ]);

      // Alice places STOP_LIMIT SELL (stopPrice=48000 <= lastTradePrice=50000, limit=47500)
      const stopSell = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        type: 'STOP_LIMIT',
        stopPrice: '48000',
        price: '47500',
        quantity: '0.02',
      });
      const pending = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        stopSell.orderId,
        'TRIGGER_PENDING',
      );
      expect(pending.status).toBe('TRIGGER_PENDING');

      // Execute a trade at 48000 to trigger stop-loss
      const trigSell = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '48000',
        quantity: '0.01',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, trigSell.orderId, 'OPEN');
      const trigBuy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '48000',
        quantity: '0.01',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, trigBuy.orderId, 'FILLED');

      // Stop order must trigger and rest on book @ 47500
      const triggered = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        stopSell.orderId,
        'OPEN',
      );
      expect(triggered.status).toBe('OPEN');

      const book = await waitOrderBook(ctx.app, BTC_USDT, (b) =>
        b.asks.some((lvl) => parseFloat(lvl[0]) === 47500),
      );
      expect(book.asks.some((lvl) => parseFloat(lvl[0]) === 47500)).toBe(true);
    });
  });

  // ─── 6. Private WebSocket /ws ─────────────────────────────────────────────

  describe('P3-E2E-06: Private WebSocket Events (/ws)', () => {
    let socket: Socket | null = null;

    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    afterEach(() => {
      socket?.disconnect();
      socket = null;
    });

    it('Receives order.updated and wallet.updated after user.subscribe', async () => {
      const baseUrl = ctx.baseUrl;
      if (!baseUrl) throw new Error('E2E app must listen on HTTP port for WS');

      const orderEvents: Array<Record<string, unknown>> = [];
      const walletEvents: Array<Record<string, unknown>> = [];

      socket = io(`${baseUrl}/ws`, {
        auth: { token: ctx.aliceToken },
        transports: ['websocket'],
      });
      socket.on('order.updated', (payload: Record<string, unknown>) => {
        orderEvents.push(payload);
      });
      socket.on('wallet.updated', (payload: Record<string, unknown>) => {
        walletEvents.push(payload);
      });

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('WS user.subscribed timeout')),
          5000,
        );
        socket!.on('user.subscribed', () => {
          clearTimeout(timer);
          resolve();
        });
        socket!.on('connect', () => {
          socket!.emit('user.subscribe', {});
        });
        socket!.on('connect_error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const order = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '60000',
        quantity: '0.02',
      });
      await waitOrderStatus(ctx.app, ctx.aliceToken, order.orderId, 'OPEN');

      await waitFor(
        async () =>
          orderEvents.some(
            (e) => e['orderId'] === order.orderId && e['status'] === 'OPEN',
          ),
        10_000,
      );

      await cancelOrder(ctx.app, ctx.aliceToken, order.orderId);
      await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        order.orderId,
        'CANCELLED',
      );

      await waitFor(
        async () =>
          orderEvents.some(
            (e) =>
              e['orderId'] === order.orderId && e['status'] === 'CANCELLED',
          ) && walletEvents.length >= 1,
        10_000,
      );
      expect(
        orderEvents.some((e) => e['orderId'] === order.orderId),
      ).toBe(true);
    });
  });

  // ─── 7. Admin CRUD + AuditLog + OpenAPI Swagger ───────────────────────────

  describe('P3-E2E-07: Admin CRUD, AuditLog & OpenAPI Docs', () => {
    it('Serves /api/docs-json and executes Asset/Market CRUD with AdminAuditLog entries', async () => {
      const docsRes = await request(ctx.app.getHttpServer())
        .get('/api/docs-json')
        .expect(HttpStatus.OK);
      const swagger = docsRes.body as {
        paths?: Record<string, unknown>;
      };
      expect(swagger.paths?.['/api/v1/admin/audit-logs']).toBeDefined();
      expect(swagger.paths?.['/api/v1/orders/{orderId}']).toBeDefined();

      const suffix = Date.now().toString(36).toUpperCase().slice(-4);
      const testSymbol = `E2E${suffix}`;
      const marketSymbol = `${testSymbol}_USDT`;

      let createdAssetId: string | null = null;
      let createdMarketId: string | null = null;

      try {
        const assetRes = await request(ctx.app.getHttpServer())
          .post(`${BASE}/admin/assets`)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .send({
            symbol: testSymbol,
            name: `E2E Token ${suffix}`,
            decimals: 8,
            depositEnabled: true,
            tradingEnabled: true,
            withdrawalEnabled: true,
            withdrawalFee: '0.001',
            minWithdrawal: '1',
          })
          .expect(HttpStatus.CREATED);
        const createdAsset = unwrap<{ id: string; symbol: string }>(assetRes);
        createdAssetId = createdAsset.id;
        expect(createdAsset.symbol).toBe(testSymbol);

        await request(ctx.app.getHttpServer())
          .patch(`${BASE}/admin/assets/${createdAssetId}`)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .send({ minWithdrawal: '2' })
          .expect(HttpStatus.OK);

        const marketRes = await request(ctx.app.getHttpServer())
          .post(`${BASE}/admin/markets`)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .send({
            baseAssetSymbol: testSymbol,
            quoteAssetSymbol: 'USDT',
            pricePrecision: 2,
            quantityPrecision: 4,
            tickSize: '0.01',
            stepSize: '0.0001',
            minQuantity: '0.001',
            minNotional: '5',
            makerFeeRate: '0.001',
            takerFeeRate: '0.001',
          })
          .expect(HttpStatus.CREATED);
        const createdMarket = unwrap<{ id: string; symbol: string }>(marketRes);
        createdMarketId = createdMarket.id;
        expect(createdMarket.symbol).toBe(marketSymbol);

        // Wait for Engine OpenMarket to mark new pair READY
        await waitFor(async () => {
          const pair = await ctx.prisma.tradingPair.findUnique({
            where: { id: createdMarketId! },
          });
          return pair?.status === 'READY';
        }, 15_000);

        await request(ctx.app.getHttpServer())
          .patch(`${BASE}/admin/markets/${createdMarketId}`)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .send({ makerFeeRate: '0.002' })
          .expect(HttpStatus.OK);

        const auditRes = await request(ctx.app.getHttpServer())
          .get(`${BASE}/admin/audit-logs?limit=25`)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .expect(HttpStatus.OK);
        const auditData = unwrap<{
          items: Array<{ action: string; targetId: string }>;
        }>(auditRes);

        expect(
          auditData.items.some(
            (x) => x.action === 'ASSET_CREATED' && x.targetId === createdAssetId,
          ),
        ).toBe(true);
        expect(
          auditData.items.some(
            (x) => x.action === 'ASSET_UPDATED' && x.targetId === createdAssetId,
          ),
        ).toBe(true);
        expect(
          auditData.items.some(
            (x) =>
              x.action === 'MARKET_CREATED' && x.targetId === createdMarketId,
          ),
        ).toBe(true);
        expect(
          auditData.items.some(
            (x) =>
              x.action === 'MARKET_UPDATED' && x.targetId === createdMarketId,
          ),
        ).toBe(true);
      } finally {
        if (createdMarketId) {
          const sanitizedId = createdMarketId.replace(/-/g, '_');
          await ctx.prisma.outboxEvent.deleteMany({
            where: { partitionKey: createdMarketId },
          });
          await ctx.prisma.orderSequence.deleteMany({
            where: { tradingPairId: createdMarketId },
          });
          await ctx.prisma.engineCommandSequence.deleteMany({
            where: { tradingPairId: createdMarketId },
          });
          await ctx.prisma.tradingPair.deleteMany({
            where: { id: createdMarketId },
          });
          await ctx.prisma.$executeRawUnsafe(
            `DROP SEQUENCE IF EXISTS order_seq_${sanitizedId}`,
          );
          await ctx.prisma.$executeRawUnsafe(
            `DROP SEQUENCE IF EXISTS cmd_seq_${sanitizedId}`,
          );
        }
        if (createdAssetId || createdMarketId) {
          const targetIds = [createdAssetId, createdMarketId].filter(
            (v): v is string => Boolean(v),
          );
          await ctx.prisma.adminAuditLog.deleteMany({
            where: { targetId: { in: targetIds } },
          });
        }
        if (createdAssetId) {
          await ctx.prisma.asset.deleteMany({ where: { id: createdAssetId } });
        }
      }
    });
  });
});
