/**
 * scripts/trading-bot.ts
 *
 * Automated Market Maker & Taker Trading Bot for HAU-CEX
 * ─────────────────────────────────────────────────────────────────────────────
 * Features:
 * 1. Multi-Exchange Live Price Aggregator (Binance -> Coinbase -> Kraken -> OKX):
 *    - Tracks live spot prices dynamically for any base asset (default BTC_USDT).
 *    - Smoothly keeps HAU-CEX price aligned with global market prices.
 *
 * 2. Market Maker Bot (mm-bot@haucex.com):
 *    - Places 5 Bid + 5 Ask levels with `type: 'LIMIT'` and `timeInForce: 'POST_ONLY'`
 *      so MM orders strictly add Maker liquidity without crossing resting orders.
 *    - Uses `DELETE /orders` bulk cancel + waits for `CANCEL_PENDING` to drain
 *      before placing replacement levels (eliminates stuck order pileups).
 *    - Quantizes every price/quantity to exact `tickSize` / `stepSize` via Decimal.
 *
 * 3. Taker Bot (taker-bot@haucex.com):
 *    - Reads live local Order Book top levels and biases direction gently toward
 *      external market reference price.
 *    - Submits `type: 'LIMIT'` + `timeInForce: 'IOC'` orders against real resting
 *      liquidity, generating real trades & chart updates without leaving stale orders.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Decimal } from 'decimal.js';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

const API_BASE_URL = process.env.API_URL || 'http://localhost:3000/api/v1';
const SYMBOL = (process.env.BOT_SYMBOL || 'BTC_USDT').trim().toUpperCase();

const MM_EMAIL = process.env.BOT_MM_EMAIL || 'mm-bot@haucex.com';
const MM_PASSWORD = process.env.BOT_MM_PASSWORD || '123456';
const TAKER_EMAIL = process.env.BOT_TAKER_EMAIL || 'taker-bot@haucex.com';
const TAKER_PASSWORD = process.env.BOT_TAKER_PASSWORD || '123456';

const DRIFT_REBALANCE_THRESHOLD = 0.0008; // 0.08%
const MAX_RESTING_ORDERS = 14;
const MIN_LEVELS_PER_SIDE = 3;

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    role: string;
  };
}

interface ActiveOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  remainingQuantity: string;
  status: string;
}

interface MarketInfo {
  id: string;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status: string;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional: string;
  ticker?: {
    lastPrice?: string | null;
    bestBid?: string | null;
    bestAsk?: string | null;
  } | null;
}

interface OrderBookLevel {
  price: Decimal;
  quantity: Decimal;
}

interface NormalizedBook {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

interface WalletBalance {
  asset: string;
  available: Decimal;
  locked: Decimal;
}

type OrderSide = 'BUY' | 'SELL';
type TimeInForce = 'GTC' | 'IOC' | 'FOK' | 'POST_ONLY';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function decimalsFromStep(step: Decimal): number {
  const s = step.toFixed();
  const dot = s.indexOf('.');
  if (dot === -1) return 0;
  const trimmed = s.slice(dot + 1).replace(/0+$/, '');
  return trimmed.length;
}

function quantizeToStep(
  value: Decimal,
  step: Decimal,
  mode: 'floor' | 'ceil' | 'round' = 'round',
): Decimal {
  if (step.lte(0)) return value;
  const ratio = value.div(step);
  const rounded =
    mode === 'floor'
      ? ratio.floor()
      : mode === 'ceil'
        ? ratio.ceil()
        : ratio.round();
  return rounded.mul(step);
}

function formatStepValue(value: Decimal, step: Decimal): string {
  const decimals = decimalsFromStep(step);
  return quantizeToStep(value, step, 'round').toFixed(decimals);
}

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class BotClient {
  private token: string | null = null;

  constructor(
    public readonly email: string,
    private readonly password: string,
    public readonly name: string,
  ) {}

  async login(): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new HttpError(res.status, `Login failed (${res.status}): ${errText}`);
    }

    const json = (await res.json()) as { data?: LoginResponse } & LoginResponse;
    const data = json.data ?? json;
    this.token = data.accessToken;
    console.log(`[${this.name}] Logged in (${this.email})`);
  }

  private async ensureAuth(): Promise<void> {
    if (!this.token) {
      await this.login();
    }
  }

  private async authedFetch<T>(
    path: string,
    init: RequestInit = {},
    retries = 1,
  ): Promise<T> {
    await this.ensureAuth();
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${this.token}`,
      },
    });

    if (res.status === 401 && retries > 0) {
      this.token = null;
      await this.login();
      return this.authedFetch<T>(path, init, retries - 1);
    }

    if (res.status === 429 && retries > 0) {
      const retryAfterSec = Number(res.headers.get('retry-after') ?? '2');
      const waitMs = Math.min(Math.max(retryAfterSec * 1000, 1000), 10_000);
      console.warn(`[${this.name}] Rate limited (429), backing off ${waitMs}ms...`);
      await sleep(waitMs);
      return this.authedFetch<T>(path, init, retries - 1);
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new HttpError(res.status, `HTTP ${res.status} on ${path}: ${errText}`);
    }

    const json = (await res.json()) as { data?: T } & T;
    return (json.data ?? json) as T;
  }

  async getActiveOrders(symbol: string): Promise<ActiveOrder[]> {
    const data = await this.authedFetch<ActiveOrder[]>(
      `/orders/active?symbol=${encodeURIComponent(symbol)}`,
    );
    return Array.isArray(data) ? data : [];
  }

  async getBalances(): Promise<Map<string, WalletBalance>> {
    const raw = await this.authedFetch<
      Array<{
        asset?: string;
        assetSymbol?: string;
        available?: string;
        availableBalance?: string;
        locked?: string;
        lockedBalance?: string;
      }>
    >('/wallets');

    const map = new Map<string, WalletBalance>();
    for (const item of Array.isArray(raw) ? raw : []) {
      const symbol = (item.asset || item.assetSymbol || '').toUpperCase();
      if (!symbol) continue;
      map.set(symbol, {
        asset: symbol,
        available: new Decimal(item.available ?? item.availableBalance ?? '0'),
        locked: new Decimal(item.locked ?? item.lockedBalance ?? '0'),
      });
    }
    return map;
  }

  async placeOrder(params: {
    symbol: string;
    side: OrderSide;
    type: 'LIMIT' | 'MARKET';
    timeInForce?: TimeInForce;
    price?: string;
    quantity: string;
  }): Promise<{ orderId?: string; status?: string }> {
    const idempotencyKey = `bot-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return this.authedFetch('/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(params),
    });
  }

  async cancelAllOrders(symbol: string): Promise<number> {
    try {
      const res = await this.authedFetch<{ cancelledCount?: number }>(
        `/orders?symbol=${encodeURIComponent(symbol)}`,
        { method: 'DELETE' },
      );
      return res?.cancelledCount ?? 0;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) {
        return 0;
      }
      throw err;
    }
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 2500): Promise<T | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchMarketInfo(symbol: string): Promise<MarketInfo> {
  const res = await fetch(`${API_BASE_URL}/markets/${encodeURIComponent(symbol)}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new HttpError(res.status, `Failed to fetch market ${symbol} (${res.status})`);
  }
  const json = (await res.json()) as { data?: MarketInfo } & MarketInfo;
  return json.data ?? json;
}

function normalizeBookLevels(raw: unknown): OrderBookLevel[] {
  if (!Array.isArray(raw)) return [];
  const levels: OrderBookLevel[] = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      const price = new Decimal(String(item[0]));
      const quantity = new Decimal(String(item[1]));
      if (price.gt(0) && quantity.gt(0)) levels.push({ price, quantity });
    } else if (item && typeof item === 'object') {
      const obj = item as { price?: unknown; quantity?: unknown };
      if (obj.price !== undefined && obj.quantity !== undefined) {
        const price = new Decimal(String(obj.price));
        const quantity = new Decimal(String(obj.quantity));
        if (price.gt(0) && quantity.gt(0)) levels.push({ price, quantity });
      }
    }
  }
  return levels;
}

async function fetchOrderBook(symbol: string, depth = 5): Promise<NormalizedBook> {
  const data = await fetchJsonWithTimeout<{
    data?: { bids?: unknown; asks?: unknown };
    bids?: unknown;
    asks?: unknown;
  }>(`${API_BASE_URL}/markets/${encodeURIComponent(symbol)}/orderbook?depth=${depth}`);

  const book = data?.data ?? data;
  return {
    bids: normalizeBookLevels(book?.bids),
    asks: normalizeBookLevels(book?.asks),
  };
}

/**
 * Multi-Exchange Real-Time Market Price Fetcher
 * Queries Binance -> Coinbase -> Kraken -> OKX dynamically for `baseAsset`.
 */
async function fetchExternalSpotPrice(
  baseAsset: string,
  quoteAsset: string,
): Promise<{ price: number; source: string } | null> {
  const base = baseAsset.toUpperCase();
  const quote = quoteAsset.toUpperCase();
  const fiatUsd = quote === 'USDT' || quote === 'USDC' ? 'USD' : quote;

  const binance = await fetchJsonWithTimeout<{ price?: string }>(
    `https://api.binance.com/api/v3/ticker/price?symbol=${base}${quote}`,
  );
  if (binance?.price) {
    const p = parseFloat(binance.price);
    if (Number.isFinite(p) && p > 0) return { price: p, source: 'Binance' };
  }

  const coinbase = await fetchJsonWithTimeout<{ data?: { amount?: string } }>(
    `https://api.coinbase.com/v2/prices/${base}-${fiatUsd}/spot`,
  );
  if (coinbase?.data?.amount) {
    const p = parseFloat(coinbase.data.amount);
    if (Number.isFinite(p) && p > 0) return { price: p, source: 'Coinbase' };
  }

  const krakenBase = base === 'BTC' ? 'XBT' : base;
  const kraken = await fetchJsonWithTimeout<{
    result?: Record<string, { c?: [string, string] }>;
  }>(`https://api.kraken.com/0/public/Ticker?pair=${krakenBase}${quote}`);
  if (kraken?.result) {
    const firstKey = Object.keys(kraken.result)[0];
    const p = parseFloat(kraken.result[firstKey]?.c?.[0] ?? '');
    if (Number.isFinite(p) && p > 0) return { price: p, source: 'Kraken' };
  }

  const okx = await fetchJsonWithTimeout<{ data?: Array<{ last?: string }> }>(
    `https://www.okx.com/api/v5/market/ticker?instId=${base}-${quote}`,
  );
  if (okx?.data?.[0]?.last) {
    const p = parseFloat(okx.data[0].last);
    if (Number.isFinite(p) && p > 0) return { price: p, source: 'OKX' };
  }

  return null;
}

async function waitForCancelDrain(client: BotClient, symbol: string): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const orders = await client.getActiveOrders(symbol);
    const pendingCount = orders.filter((o) => o.status === 'CANCEL_PENDING').length;
    if (pendingCount === 0) return;
    await sleep(400);
  }
}

async function main() {
  console.log('====================================================');
  console.log('    HAU-CEX MULTI-EXCHANGE SYNCHRONIZED BOT         ');
  console.log('====================================================');
  console.log(`Target API:   ${API_BASE_URL}`);
  console.log(`Trading Pair: ${SYMBOL}\n`);

  const mmClient = new BotClient(MM_EMAIL, MM_PASSWORD, 'MM-Bot');
  const takerClient = new BotClient(TAKER_EMAIL, TAKER_PASSWORD, 'Taker-Bot');

  while (true) {
    try {
      await mmClient.login();
      await takerClient.login();
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`Waiting for Backend API/Auth (${msg}). Retrying in 3s...`);
      await sleep(3000);
    }
  }

  let marketInfo = await fetchMarketInfo(SYMBOL);
  let lastMarketStatus = marketInfo.status;
  console.log(
    `Market ${marketInfo.symbol}: status=${marketInfo.status}, tick=${marketInfo.tickSize}, step=${marketInfo.stepSize}, minQty=${marketInfo.minQuantity}, minNotional=${marketInfo.minNotional}`,
  );

  // Clean up any leftover open orders from previous bot sessions
  try {
    const [mmCancelled, takerCancelled] = await Promise.all([
      mmClient.cancelAllOrders(SYMBOL),
      takerClient.cancelAllOrders(SYMBOL),
    ]);
    if (mmCancelled > 0 || takerCancelled > 0) {
      console.log(
        `Cleaned leftover orders on startup: MM=${mmCancelled}, Taker=${takerCancelled}`,
      );
      await Promise.all([
        waitForCancelDrain(mmClient, SYMBOL),
        waitForCancelDrain(takerClient, SYMBOL),
      ]);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`Startup cleanup skipped: ${msg}`);
  }

  const initialExternal = await fetchExternalSpotPrice(
    marketInfo.baseAsset,
    marketInfo.quoteAsset,
  );
  const tickerFallback = parseFloat(marketInfo.ticker?.lastPrice ?? '');
  let currentRefPrice =
    initialExternal?.price ??
    (Number.isFinite(tickerFallback) && tickerFallback > 0 ? tickerFallback : 60000);
  let currentSource = initialExternal?.source ?? 'Exchange Ticker Fallback';
  let lastPlacedRefPrice = 0;
  let running = true;

  console.log(
    `Initial Reference Price: $${currentRefPrice.toFixed(2)} (via ${currentSource})\n`,
  );

  const shutdown = async (signal: string) => {
    if (!running) return;
    running = false;
    console.log(`\nReceived ${signal}, cleaning bot orders before exit...`);
    await Promise.allSettled([
      mmClient.cancelAllOrders(SYMBOL),
      takerClient.cancelAllOrders(SYMBOL),
    ]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // ─── 1. Market Maker Loop ──────────────────────────────────────────────────
  async function runMarketMaker() {
    while (running) {
      try {
        marketInfo = await fetchMarketInfo(SYMBOL);
        if (marketInfo.status !== lastMarketStatus) {
          console.log(
            `[MM-Bot] Market ${SYMBOL} status changed: ${lastMarketStatus} -> ${marketInfo.status}`,
          );
          lastMarketStatus = marketInfo.status;
        }

        if (marketInfo.status !== 'READY') {
          console.warn(
            `[MM-Bot] Market ${SYMBOL} is ${marketInfo.status} (waiting for READY; open via /admin or pnpm bot:setup)...`,
          );
          await sleep(5000);
          continue;
        }

        const ext = await fetchExternalSpotPrice(
          marketInfo.baseAsset,
          marketInfo.quoteAsset,
        );
        if (ext) {
          currentRefPrice = ext.price;
          currentSource = ext.source;
        }

        const tickSize = new Decimal(marketInfo.tickSize);
        const stepSize = new Decimal(marketInfo.stepSize);
        const minQty = new Decimal(marketInfo.minQuantity);
        const minNotional = new Decimal(marketInfo.minNotional);

        const allActive = await mmClient.getActiveOrders(SYMBOL);
        const pendingCancels = allActive.filter((o) => o.status === 'CANCEL_PENDING');
        if (pendingCancels.length > 0) {
          await sleep(1500);
          continue;
        }

        const resting = allActive.filter((o) => o.status !== 'CANCEL_PENDING');
        const bids = resting.filter((o) => o.side === 'BUY');
        const asks = resting.filter((o) => o.side === 'SELL');

        const priceDrift =
          lastPlacedRefPrice > 0
            ? Math.abs(currentRefPrice - lastPlacedRefPrice) / lastPlacedRefPrice
            : 1.0;

        const needsReplenish =
          priceDrift >= DRIFT_REBALANCE_THRESHOLD ||
          bids.length < MIN_LEVELS_PER_SIDE ||
          asks.length < MIN_LEVELS_PER_SIDE ||
          resting.length > MAX_RESTING_ORDERS;

        if (needsReplenish) {
          console.log(
            `\n[MM-Bot] Rebalancing @ $${currentRefPrice.toFixed(2)} (${currentSource}) | Drift=${(priceDrift * 100).toFixed(3)}% | Bids=${bids.length}, Asks=${asks.length}`,
          );

          if (resting.length > 0) {
            await mmClient.cancelAllOrders(SYMBOL);
            await waitForCancelDrain(mmClient, SYMBOL);
          }

          const balances = await mmClient.getBalances();
          let availQuote = balances.get(marketInfo.quoteAsset)?.available ?? new Decimal(0);
          let availBase = balances.get(marketInfo.baseAsset)?.available ?? new Decimal(0);

          const refDec = new Decimal(currentRefPrice.toFixed(8));
          // Scale base quantity proportionally when trading pairs have lower unit prices
          const targetBasePerUnit = new Decimal(60000).div(Decimal.max(refDec, 1));
          const steps = [
            { offsetPct: 0.0003, baseScale: 0.08 + Math.random() * 0.05 },
            { offsetPct: 0.0008, baseScale: 0.18 + Math.random() * 0.08 },
            { offsetPct: 0.0016, baseScale: 0.35 + Math.random() * 0.12 },
            { offsetPct: 0.0028, baseScale: 0.65 + Math.random() * 0.18 },
            { offsetPct: 0.0045, baseScale: 1.05 + Math.random() * 0.25 },
          ];

          let bestBidPlaced: string | null = null;
          let bestAskPlaced: string | null = null;

          // Place 5 POST_ONLY Bids
          for (const step of steps) {
            const rawPrice = refDec.mul(new Decimal(1).minus(step.offsetPct));
            const priceDec = Decimal.max(quantizeToStep(rawPrice, tickSize, 'floor'), tickSize);
            const desiredQty = new Decimal(step.baseScale).mul(targetBasePerUnit);
            const qtyDec = Decimal.max(quantizeToStep(desiredQty, stepSize, 'round'), minQty);
            const requiredQuote = priceDec.mul(qtyDec);

            if (requiredQuote.lt(minNotional) || availQuote.lt(requiredQuote)) continue;

            const priceStr = formatStepValue(priceDec, tickSize);
            const qtyStr = formatStepValue(qtyDec, stepSize);
            try {
              const order = await mmClient.placeOrder({
                symbol: SYMBOL,
                side: 'BUY',
                type: 'LIMIT',
                timeInForce: 'POST_ONLY',
                price: priceStr,
                quantity: qtyStr,
              });
              if (order.status !== 'REJECTED') {
                availQuote = availQuote.minus(requiredQuote);
                bestBidPlaced ??= priceStr;
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              console.warn(`[MM-Bot] Bid @ ${priceStr} failed: ${msg}`);
            }
            await sleep(25);
          }

          // Place 5 POST_ONLY Asks
          for (const step of steps) {
            const rawPrice = refDec.mul(new Decimal(1).plus(step.offsetPct));
            const priceDec = Decimal.max(quantizeToStep(rawPrice, tickSize, 'ceil'), tickSize);
            const desiredQty = new Decimal(step.baseScale).mul(targetBasePerUnit);
            const qtyDec = Decimal.max(quantizeToStep(desiredQty, stepSize, 'round'), minQty);

            if (priceDec.mul(qtyDec).lt(minNotional) || availBase.lt(qtyDec)) continue;

            const priceStr = formatStepValue(priceDec, tickSize);
            const qtyStr = formatStepValue(qtyDec, stepSize);
            try {
              const order = await mmClient.placeOrder({
                symbol: SYMBOL,
                side: 'SELL',
                type: 'LIMIT',
                timeInForce: 'POST_ONLY',
                price: priceStr,
                quantity: qtyStr,
              });
              if (order.status !== 'REJECTED') {
                availBase = availBase.minus(qtyDec);
                bestAskPlaced ??= priceStr;
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              console.warn(`[MM-Bot] Ask @ ${priceStr} failed: ${msg}`);
            }
            await sleep(25);
          }

          lastPlacedRefPrice = currentRefPrice;
          console.log(
            `[MM-Bot] POST_ONLY Book ready: Best Bid=$${bestBidPlaced ?? '—'} | Best Ask=$${bestAskPlaced ?? '—'} (${currentSource})`,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[MM-Bot] Cycle error: ${msg}`);
      }

      await sleep(3000);
    }
  }

  // ─── 2. Taker (Active Organic Trader) Loop ─────────────────────────────────
  async function runTaker() {
    await sleep(4000);
    let tradeCount = 0;

    while (running) {
      try {
        if (marketInfo.status !== 'READY') {
          await sleep(5000);
          continue;
        }

        const book = await fetchOrderBook(SYMBOL, 5);
        const bestBid = book.bids[0];
        const bestAsk = book.asks[0];

        if (!bestBid || !bestAsk) {
          await sleep(2500);
          continue;
        }

        // Gentle directional bias toward external price when local mid diverges
        const localMid = bestBid.price.plus(bestAsk.price).div(2).toNumber();
        const divergence = (currentRefPrice - localMid) / Math.max(localMid, 1);
        const buyProb =
          divergence > 0.0004 ? 0.72 : divergence < -0.0004 ? 0.28 : 0.52;
        const side: OrderSide = Math.random() < buyProb ? 'BUY' : 'SELL';

        const tickSize = new Decimal(marketInfo.tickSize);
        const stepSize = new Decimal(marketInfo.stepSize);
        const minQty = new Decimal(marketInfo.minQuantity);
        const minNotional = new Decimal(marketInfo.minNotional);
        const refDec = new Decimal(currentRefPrice.toFixed(8));

        // Guard against sweeping stale/off-market resting orders (> 0.5% away from reference)
        const targetLevel = side === 'BUY' ? bestAsk : bestBid;
        const levelDeviation = targetLevel.price.minus(refDec).abs().div(refDec);
        if (levelDeviation.gt(0.005)) {
          await sleep(2500);
          continue;
        }

        const targetPrice =
          side === 'BUY'
            ? targetLevel.price.plus(tickSize)
            : Decimal.max(targetLevel.price.minus(tickSize), tickSize);

        // Target ~$300 - $2,200 trade notional, capped to 80% of resting top-of-book & available balance
        const desiredNotional = new Decimal(300 + Math.random() * 1900);
        const rawQty = desiredNotional.div(targetPrice);
        const maxBookFillQty = targetLevel.quantity.mul('0.8');

        const balances = await takerClient.getBalances();
        const availBase = balances.get(marketInfo.baseAsset)?.available ?? new Decimal(0);
        const availQuote = balances.get(marketInfo.quoteAsset)?.available ?? new Decimal(0);
        const maxBalanceQty =
          side === 'BUY' ? availQuote.div(targetPrice) : availBase;

        const cappedQty = Decimal.min(rawQty, maxBookFillQty, maxBalanceQty);
        const finalQty = quantizeToStep(cappedQty, stepSize, 'floor');

        if (finalQty.lt(minQty) || finalQty.mul(targetPrice).lt(minNotional)) {
          await sleep(2500);
          continue;
        }

        const priceStr = formatStepValue(targetPrice, tickSize);
        const qtyStr = formatStepValue(finalQty, stepSize);

        // Use IOC so any unfilled remainder immediately cancels instead of leaving junk on book
        const order = await takerClient.placeOrder({
          symbol: SYMBOL,
          side,
          type: 'LIMIT',
          timeInForce: 'IOC',
          price: priceStr,
          quantity: qtyStr,
        });

        tradeCount++;
        console.log(
          `[Taker-Bot] IOC #${tradeCount}: ${side} ${qtyStr} ${marketInfo.baseAsset} @ $${priceStr} (status=${order.status ?? 'MATCHED'})`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('MARKET_SUSPENDED')) {
          console.warn(`[Taker-Bot] Trade warning: ${msg}`);
        }
      }

      const delay = 4000 + Math.random() * 3000;
      await sleep(delay);
    }
  }

  await Promise.all([runMarketMaker(), runTaker()]);
}

main().catch((err) => {
  console.error('Fatal bot error:', err);
  process.exit(1);
});
