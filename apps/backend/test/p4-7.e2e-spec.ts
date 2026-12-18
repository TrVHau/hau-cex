/**
 * P4-7 End-to-End Test Suite
 *
 * Covers:
 *   1. OCO (One-Cancels-the-Other): single-pool balance lock, cancel-via-stop,
 *      limit-fill-cancels-stop, and stop-trigger-cancels-limit-then-fills.
 *   2. Trailing Stop: activation price gating, dynamic peak ratcheting, pullback trigger.
 *   3. Webhooks CRUD + live HMAC-SHA256 signed POST delivery + delivery logs.
 */

import { createHmac } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpStatus } from '@nestjs/common';
import request from 'supertest';
import {
  BASE,
  BTC_USDT,
  bootstrapE2eContext,
  cancelOrder,
  type E2eContext,
  getOrder,
  getWallet,
  placeOrder,
  resetTradingState,
  unwrap,
  waitFor,
  waitOrderBook,
  waitOrderStatus,
} from './helpers/e2e-harness';

let seq = 0;
const ikey = () => `e2e-p47-${Date.now()}-${++seq}`;

async function placeOcoOrder(
  ctx: E2eContext,
  token: string,
  dto: {
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: string;
    limitPrice: string;
    stopPrice: string;
    stopLimitPrice: string;
  },
): Promise<{
  ocoGroupId: string;
  limitOrderId: string;
  stopOrderId: string;
  status: string;
}> {
  const res = await request(ctx.app.getHttpServer())
    .post(`${BASE}/orders/oco`)
    .set('Authorization', `Bearer ${token}`)
    .set('idempotency-key', ikey())
    .send(dto)
    .expect(HttpStatus.CREATED);
  return unwrap(res);
}

describe('P4-7 — OCO, Trailing Stop & Webhooks E2E', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await bootstrapE2eContext();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  // ─── 1. OCO Orders ────────────────────────────────────────────────────────

  describe('P4-E2E-01: OCO single-pool lock, cancel cascade, fill & stop trigger', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('locks only 1x quantity on SELL OCO and cancelling stop leg cancels both legs', async () => {
      const btcBefore = await getWallet(ctx.app, ctx.aliceToken, 'BTC');

      const oco = await placeOcoOrder(ctx, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        quantity: '0.05',
        limitPrice: '60000',
        stopPrice: '48000',
        stopLimitPrice: '47500',
      });
      expect(oco.ocoGroupId).toBeDefined();
      expect(oco.limitOrderId).toBeDefined();
      expect(oco.stopOrderId).toBeDefined();

      const [limitOrd, stopOrd] = await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'OPEN'),
        waitOrderStatus(
          ctx.app,
          ctx.aliceToken,
          oco.stopOrderId,
          'TRIGGER_PENDING',
        ),
      ]);
      expect(limitOrd.status).toBe('OPEN');
      expect(stopOrd.status).toBe('TRIGGER_PENDING');

      // Single-pool lock: BTC locked increased by 0.05 ONLY (not 0.10)
      const btcLocked = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcLocked.lockedBalance)).toBeCloseTo(
        parseFloat(btcBefore.lockedBalance) + 0.05,
        6,
      );

      // Cancel via the stop leg -> both limit and stop become CANCELLED, full balance unlocked
      await cancelOrder(ctx.app, ctx.aliceToken, oco.stopOrderId);

      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'CANCELLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.stopOrderId, 'CANCELLED'),
      ]);

      const btcAfter = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcAfter.lockedBalance)).toBeCloseTo(
        parseFloat(btcBefore.lockedBalance),
        6,
      );
      expect(parseFloat(btcAfter.availableBalance)).toBeCloseTo(
        parseFloat(btcBefore.availableBalance),
        6,
      );
    });

    it('filling OCO limit leg automatically cancels paired stop leg', async () => {
      await resetTradingState(ctx);
      const btcBefore = await getWallet(ctx.app, ctx.aliceToken, 'BTC');

      const oco = await placeOcoOrder(ctx, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        quantity: '0.04',
        limitPrice: '55000',
        stopPrice: '45000',
        stopLimitPrice: '44500',
      });

      await waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'OPEN');
      await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        oco.stopOrderId,
        'TRIGGER_PENDING',
      );
      await waitOrderBook(ctx.app, BTC_USDT, (b) =>
        b.asks.some((lvl) => parseFloat(lvl[0]) === 55000),
      );

      // Bob buys @ 55000 to fill limit leg
      const buy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '55000',
        quantity: '0.04',
      });

      await Promise.all([
        waitOrderStatus(ctx.app, ctx.bobToken, buy.orderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'FILLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.stopOrderId, 'CANCELLED'),
      ]);

      const btcAfter = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(btcAfter.lockedBalance)).toBeCloseTo(0, 6);
      expect(parseFloat(btcAfter.availableBalance)).toBeCloseTo(
        parseFloat(btcBefore.availableBalance) - 0.04,
        6,
      );
    });

    it('triggering OCO stop leg transfers single-pool lock, removes limit leg, and fills stop leg', async () => {
      await resetTradingState(ctx);

      // Bob rests bid @ 44000 (0.05 BTC) so stop-limit @ 44000 can fill upon trigger
      const deepBid = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '44000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, deepBid.orderId, 'OPEN');

      // Alice places SELL OCO: limit @ 60000, stop @ 46000, stopLimit @ 44000
      const oco = await placeOcoOrder(ctx, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        quantity: '0.04',
        limitPrice: '60000',
        stopPrice: '46000',
        stopLimitPrice: '44000',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'OPEN'),
        waitOrderStatus(
          ctx.app,
          ctx.aliceToken,
          oco.stopOrderId,
          'TRIGGER_PENDING',
        ),
      ]);

      // Create a small trade @ 45000 (Bob asks 0.005 @ 45000, Alice bids 0.005 @ 45000)
      const trigAsk = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '45000',
        quantity: '0.005',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, trigAsk.orderId, 'OPEN');
      await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '45000',
        quantity: '0.005',
      });

      // OCO limit leg must become CANCELLED and stop leg FILLED
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'CANCELLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.stopOrderId, 'FILLED'),
      ]);

      const aliceBtcAfter = await getWallet(ctx.app, ctx.aliceToken, 'BTC');
      expect(parseFloat(aliceBtcAfter.lockedBalance)).toBeCloseTo(0, 6);
    });

    it('partially filling OCO limit leg syncs stop leg quantity (preserving DB CHECK) and fills remaining on trigger', async () => {
      await resetTradingState(ctx);

      // Anchor LastTradePrice @ 50000 (between stop=46000 and limit=56000) so SELL OCO stop leg is TriggerLTE
      const anchorAsk = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '50000',
        quantity: '0.001',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, anchorAsk.orderId, 'OPEN');
      const anchorBuy = await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '50000',
        quantity: '0.001',
      });
      await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        anchorBuy.orderId,
        'FILLED',
      );

      const deepBid = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '44000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, deepBid.orderId, 'OPEN');

      // Alice places SELL OCO for 0.05 BTC: limit @ 56000, stop @ 46000, stopLimit @ 44000
      const oco = await placeOcoOrder(ctx, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        quantity: '0.05',
        limitPrice: '56000',
        stopPrice: '46000',
        stopLimitPrice: '44000',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'OPEN'),
        waitOrderStatus(
          ctx.app,
          ctx.aliceToken,
          oco.stopOrderId,
          'TRIGGER_PENDING',
        ),
      ]);

      // Bob partially fills 0.02 BTC @ 56000 -> leaves 0.03 BTC on limit & stop legs
      const partialBuy = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '56000',
        quantity: '0.02',
      });
      await Promise.all([
        waitOrderStatus(ctx.app, ctx.bobToken, partialBuy.orderId, 'FILLED'),
        waitOrderStatus(
          ctx.app,
          ctx.aliceToken,
          oco.limitOrderId,
          'PARTIALLY_FILLED',
        ),
      ]);

      const syncedStop = await getOrder(
        ctx.app,
        ctx.aliceToken,
        oco.stopOrderId,
      );
      expect(parseFloat(syncedStop.remainingQuantity)).toBeCloseTo(0.03, 6);
      expect(parseFloat(syncedStop.quantity)).toBeCloseTo(0.03, 6);

      // Market dumps @ 45000 -> triggers stop leg for remaining 0.03 BTC
      const trigAsk = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'SELL',
        price: '45000',
        quantity: '0.005',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, trigAsk.orderId, 'OPEN');
      await placeOrder(ctx.app, ctx.aliceToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '45000',
        quantity: '0.005',
      });

      await Promise.all([
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.limitOrderId, 'CANCELLED'),
        waitOrderStatus(ctx.app, ctx.aliceToken, oco.stopOrderId, 'FILLED'),
      ]);
      const finalStop = await getOrder(
        ctx.app,
        ctx.aliceToken,
        oco.stopOrderId,
      );
      expect(parseFloat(finalStop.filledQuantity)).toBeCloseTo(0.03, 6);
    });
  });

  // ─── 2. Trailing Stop ─────────────────────────────────────────────────────

  describe('P4-E2E-02: TRAILING_STOP ratchets peak and triggers on pullback', () => {
    beforeAll(async () => {
      await resetTradingState(ctx);
    });

    it('activates at activationPrice, ratchets peak, and triggers market sell on callback', async () => {
      // Bob rests deep bid @ 58000 so trailing market sell has liquidity
      const deepBid = await placeOrder(ctx.app, ctx.bobToken, {
        symbol: BTC_USDT,
        side: 'BUY',
        price: '58000',
        quantity: '0.05',
      });
      await waitOrderStatus(ctx.app, ctx.bobToken, deepBid.orderId, 'OPEN');

      // Alice places SELL TRAILING_STOP (qty=0.02, callbackRate=5%, activationPrice=60000)
      const res = await request(ctx.app.getHttpServer())
        .post(`${BASE}/orders`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .set('idempotency-key', ikey())
        .send({
          symbol: BTC_USDT,
          side: 'SELL',
          type: 'TRAILING_STOP',
          quantity: '0.02',
          callbackRate: '5',
          activationPrice: '60000',
        })
        .expect(HttpStatus.CREATED);
      const trailOrd = unwrap<{ orderId: string; status: string }>(res);

      await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        trailOrd.orderId,
        'TRIGGER_PENDING',
      );

      // Helper to record a trade at exact price (Bob sells to Alice @ P — wait or Alice sells to Bob? Different users so Bob sells & Alice buys 0.001)
      const tradeAt = async (p: string) => {
        const ask = await placeOrder(ctx.app, ctx.bobToken, {
          symbol: BTC_USDT,
          side: 'SELL',
          price: p,
          quantity: '0.001',
        });
        await waitOrderStatus(ctx.app, ctx.bobToken, ask.orderId, 'OPEN');
        const bid = await placeOrder(ctx.app, ctx.aliceToken, {
          symbol: BTC_USDT,
          side: 'BUY',
          price: p,
          quantity: '0.001',
        });
        await waitOrderStatus(ctx.app, ctx.aliceToken, bid.orderId, 'FILLED');
      };

      // Trade @ 62000 (>= activation 60000): peak=62000, stop=58900 -> still pending
      await tradeAt('62000');
      const midOrd = await getOrder(ctx.app, ctx.aliceToken, trailOrd.orderId);
      expect(midOrd.status).toBe('TRIGGER_PENDING');

      // Trade @ 59500 (still > 58900): remains pending
      await tradeAt('59500');
      const midOrd2 = await getOrder(ctx.app, ctx.aliceToken, trailOrd.orderId);
      expect(midOrd2.status).toBe('TRIGGER_PENDING');

      // Trade @ 58500 (<= 58900): triggers market sell & fills against Bob's bid @ 58000!
      await tradeAt('58500');
      const finalOrd = await waitOrderStatus(
        ctx.app,
        ctx.aliceToken,
        trailOrd.orderId,
        'FILLED',
      );
      expect(finalOrd.status).toBe('FILLED');
      expect(parseFloat(finalOrd.filledQuantity)).toBeCloseTo(0.02, 5);
    });
  });

  // ─── 3. Webhooks CRUD + HMAC Test Ping ────────────────────────────────────

  describe('P4-E2E-03: Webhooks CRUD & HMAC-SHA256 delivery', () => {
    const receivedRequests: Array<{
      headers: IncomingMessage['headers'];
      rawBody: string;
    }> = [];
    let webhookServer: ReturnType<typeof createServer>;
    let webhookUrl: string;
    let createdWebhookId: string | null = null;

    beforeAll(async () => {
      webhookServer = createServer(
        (req: IncomingMessage, res: ServerResponse) => {
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', () => {
            receivedRequests.push({
              headers: req.headers,
              rawBody: Buffer.concat(chunks).toString('utf8'),
            });
            res.statusCode = 200;
            res.end('ok');
          });
        },
      );

      await new Promise<void>((resolve) => {
        webhookServer.listen(0, '127.0.0.1', () => resolve());
      });
      const addr = webhookServer.address() as AddressInfo;
      webhookUrl = `http://127.0.0.1:${addr.port}/hook`;
    });

    afterAll(async () => {
      if (createdWebhookId) {
        await ctx.prisma.webhookSubscription.deleteMany({
          where: { id: createdWebhookId },
        });
      }
      await new Promise<void>((resolve) =>
        webhookServer.close(() => resolve()),
      );
    });

    it('creates webhook (one-time secret), masks secret on list, sends signed test ping, and logs delivery', async () => {
      const createRes = await request(ctx.app.getHttpServer())
        .post(`${BASE}/webhooks`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .send({
          url: webhookUrl,
          events: ['ORDER_FILLED', 'DEPOSIT_CREDITED'],
        })
        .expect(HttpStatus.CREATED);

      const created = unwrap<{
        id: string;
        url: string;
        secret: string;
        secretMasked: string;
        events: string[];
        isActive: boolean;
      }>(createRes);
      createdWebhookId = created.id;
      expect(created.secret).toMatch(/^whsec_/);
      expect(created.isActive).toBe(true);

      const listRes = await request(ctx.app.getHttpServer())
        .get(`${BASE}/webhooks`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .expect(HttpStatus.OK);
      const list =
        unwrap<Array<{ id: string; secret?: string; secretMasked: string }>>(
          listRes,
        );
      const item = list.find((w) => w.id === created.id);
      expect(item).toBeDefined();
      expect(item?.secret).toBeUndefined();
      expect(item?.secretMasked).not.toBe(created.secret);

      const pingRes = await request(ctx.app.getHttpServer())
        .post(`${BASE}/webhooks/${created.id}/test`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .expect(HttpStatus.OK);
      const delivery = unwrap<{ statusCode: number; lastError: string | null }>(
        pingRes,
      );
      expect(delivery.statusCode).toBe(200);
      expect(delivery.lastError).toBeNull();

      await waitFor(async () => receivedRequests.length >= 1, 5_000);
      const received = receivedRequests[0];
      const ts = String(received.headers['x-haucex-timestamp'] ?? '');
      const sigHeader = String(received.headers['x-haucex-signature'] ?? '');
      const expectedHex = createHmac('sha256', created.secret)
        .update(`${ts}.${received.rawBody}`)
        .digest('hex');
      expect(sigHeader).toBe(`sha256=${expectedHex}`);

      const delivRes = await request(ctx.app.getHttpServer())
        .get(`${BASE}/webhooks/${created.id}/deliveries`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .expect(HttpStatus.OK);
      const deliveries = unwrap<Array<{ statusCode: number }>>(delivRes);
      expect(deliveries.some((d) => d.statusCode === 200)).toBe(true);

      await request(ctx.app.getHttpServer())
        .patch(`${BASE}/webhooks/${created.id}`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .send({ isActive: false })
        .expect(HttpStatus.OK);

      await request(ctx.app.getHttpServer())
        .delete(`${BASE}/webhooks/${created.id}`)
        .set('Authorization', `Bearer ${ctx.aliceToken}`)
        .expect(HttpStatus.OK);
      createdWebhookId = null;
    });
  });
});
