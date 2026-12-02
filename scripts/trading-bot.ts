/**
 * scripts/trading-bot.ts
 *
 * Automated High-Frequency Market Maker & Taker Trading Bot for HAU-CEX
 * ─────────────────────────────────────────────────────────────────────────────
 * Features:
 * 1. Shared Background Pollers (avoids redundant GET spam & rate limits):
 *    - External Spot Reference Price (Binance -> Coinbase -> Kraken -> OKX).
 *    - Live Order Book cache + Market status cache + Bot wallet balance cache.
 *
 * 2. Market Maker Bot (mm-bot@haucex.com):
 *    - Maintains multi-level Bid/Ask liquidity using `LIMIT` + `POST_ONLY`.
 *    - Surgically tops up consumed levels instead of wiping the whole book every
 *      cycle, only running `DELETE /orders` bulk rebalance on large price drift.
 *    - Clamps Maker prices cleanly inside the opposite top-of-book & quantizes to
 *      exact `tickSize` / `stepSize` via Decimal.
 *
 * 3. Taker Bot (taker-bot@haucex.com):
 *    - Runs configurable concurrent workers (`BOT_TAKER_CONCURRENCY`) firing
 *      `LIMIT` + `IOC` orders continuously against resting liquidity.
 *    - Scales order sizing (`$60 - $650` notional, max 35% of top-of-book) so
 *      multiple rapid trades fill smoothly without draining the book in one hit.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Decimal } from 'decimal.js';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

function readEnvInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

const API_BASE_URL = process.env.API_URL || 'http://localhost:3000/api/v1';
const SYMBOL = (process.env.BOT_SYMBOL || 'BTC_USDT').trim().toUpperCase();

const MM_EMAIL = process.env.BOT_MM_EMAIL || 'mm-bot@haucex.com';
const MM_PASSWORD = process.env.BOT_MM_PASSWORD || '123456';
const TAKER_EMAIL = process.env.BOT_TAKER_EMAIL || 'taker-bot@haucex.com';
const TAKER_PASSWORD = process.env.BOT_TAKER_PASSWORD || '123456';

// Configurable frequency & depth controls (tuned well within backend 120 req/10s/user limit)
const TAKER_INTERVAL_MS = readEnvInt('BOT_TAKER_INTERVAL_MS', 750, 100, 10_000);
const TAKER_CONCURRENCY = readEnvInt('BOT_TAKER_CONCURRENCY', 1, 1, 6);
const MM_INTERVAL_MS = readEnvInt('BOT_MM_INTERVAL_MS', 1600, 150, 10_000);
const MM_LEVELS_PER_SIDE = readEnvInt('BOT_MM_LEVELS_PER_SIDE', 5, 3, 10);

const DRIFT_REBALANCE_THRESHOLD = 0.0005; // 0.05%
const MAX_RESTING_ORDERS = MM_LEVELS_PER_SIDE * 2 + 6;
const MIN_LEVELS_PER_SIDE = Math.min(3, MM_LEVELS_PER_SIDE);
const BOOK_POLL_MS = 1000;
const EXT_PRICE_POLL_MS = 4000;
const MARKET_POLL_MS = 6000;
const BALANCE_POLL_MS = 5000;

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
  lastPrice?: string | null;
  bestBid?: string | null;
  bestAsk?: string | null;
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
  private loginPromise: Promise<void> | null = null;

  constructor(
    public readonly email: string,
    private readonly password: string,
    public readonly name: string,
    private readonly onRequest?: (status: number) => void,
  ) {}

  async login(): Promise<void> {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = (async () => {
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
    })();

    try {
      await this.loginPromise;
    } finally {
      this.loginPromise = null;
    }
  }

  private async ensureAuth(): Promise<void> {
    if (!this.token) {
      await this.login();
    }
  }

  private async authedFetch<T>(
    path: string,
    init: RequestInit = {},
    retries = 2,
  ): Promise<T> {
    await this.ensureAuth();
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${this.token}`,
      },
    });
    this.onRequest?.(res.status);

    if (res.status === 401 && retries > 0) {
      this.token = null;
      await this.login();
      return this.authedFetch<T>(path, init, retries - 1);
    }

    if (res.status === 429 && retries > 0) {
      const retryAfterSec = Number(res.headers.get('retry-after') ?? '1');
      const waitMs = Math.min(Math.max(retryAfterSec * 1000, 800), 10_000);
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

async function fetchOrderBook(symbol: string, depth = 10): Promise<NormalizedBook> {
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
 * Queries real market prices from multiple global CEXs in priority order.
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

async function waitForCancelDrain(client: BotClient, symbol: string, maxAttempts = 8): Promise<void> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const orders = await client.getActiveOrders(symbol);
    const pendingCount = orders.filter((o) => o.status === 'CANCEL_PENDING').length;
    if (pendingCount === 0) return;
    await sleep(250);
  }
}

interface LadderStep {
  offsetPct: number;
  baseScale: number;
}

function buildLadderSteps(levels: number): LadderStep[] {
  const baseOffsets = [0.00025, 0.0006, 0.0012, 0.0022, 0.0036, 0.005, 0.007, 0.0095, 0.012, 0.015];
  const baseScales = [0.12, 0.22, 0.4, 0.68, 1.05, 1.4, 1.8, 2.2, 2.6, 3.0];
  const steps: LadderStep[] = [];
  for (let i = 0; i < levels; i++) {
    const offset = baseOffsets[i] ?? 0.0003 * (i + 1);
    const scale = baseScales[i] ?? 0.25 * (i + 1);
    steps.push({
      offsetPct: offset * (0.94 + Math.random() * 0.12),
      baseScale: scale * (0.85 + Math.random() * 0.3),
    });
  }
  return steps;
}

async function main() {
  console.log('====================================================');
  console.log('    HAU-CEX HIGH-FREQUENCY MARKET BOT               ');
  console.log('====================================================');
  console.log(`Target API:   ${API_BASE_URL}`);
  console.log(`Trading Pair: ${SYMBOL}`);
  console.log(
    `Pacing:       MM=${MM_INTERVAL_MS}ms (${MM_LEVELS_PER_SIDE}x2 lvls) | Taker=${TAKER_INTERVAL_MS}ms x${TAKER_CONCURRENCY} workers\n`,
  );

  let totalHttpReqs = 0;
  let totalOrdersPlaced = 0;
  let totalRateLimited = 0;
  let windowReqs = 0;
  let windowTrades = 0;
  let tradeCount = 0;

  const trackHttpStatus = (status: number) => {
    totalHttpReqs++;
    windowReqs++;
    if (status === 429) totalRateLimited++;
  };

  const mmClient = new BotClient(MM_EMAIL, MM_PASSWORD, 'MM-Bot', trackHttpStatus);
  const takerClient = new BotClient(TAKER_EMAIL, TAKER_PASSWORD, 'Taker-Bot', trackHttpStatus);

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

  let cachedBook: NormalizedBook = await fetchOrderBook(SYMBOL, 10);
  let cachedMmBalances = await mmClient.getBalances();
  let cachedTakerBalances = await takerClient.getBalances();

  console.log(
    `Initial Reference Price: $${currentRefPrice.toFixed(2)} (via ${currentSource})\n`,
  );

  const shutdown = async (signal: string) => {
    if (!running) return;
    running = false;
    console.log(
      `\nReceived ${signal}, cleaning bot orders before exit (totalReqs=${totalHttpReqs}, orders=${totalOrdersPlaced}, trades=${tradeCount}, 429s=${totalRateLimited})...`,
    );
    await Promise.allSettled([
      mmClient.cancelAllOrders(SYMBOL),
      takerClient.cancelAllOrders(SYMBOL),
    ]);
    await Promise.allSettled([
      waitForCancelDrain(mmClient, SYMBOL, 5),
      waitForCancelDrain(takerClient, SYMBOL, 5),
    ]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // ─── Shared Background Pollers ───────────────────────────────────────────────
  async function runPollLoop(intervalMs: number, task: () => Promise<void>) {
    while (running) {
      try {
        await task();
      } catch {
        // Resilient background refresh
      }
      await sleep(intervalMs);
    }
  }

  const pollers = [
    runPollLoop(BOOK_POLL_MS, async () => {
      cachedBook = await fetchOrderBook(SYMBOL, 10);
    }),
    runPollLoop(EXT_PRICE_POLL_MS, async () => {
      const ext = await fetchExternalSpotPrice(marketInfo.baseAsset, marketInfo.quoteAsset);
      if (ext) {
        currentRefPrice = ext.price;
        currentSource = ext.source;
      } else {
        // Gentle micro-walk around last reference when offline or external API throttled
        currentRefPrice *= 1 + (Math.random() - 0.5) * 0.0002;
      }
    }),
    runPollLoop(MARKET_POLL_MS, async () => {
      const latest = await fetchMarketInfo(SYMBOL);
      if (latest.status !== lastMarketStatus) {
        console.log(
          `[MM-Bot] Market ${SYMBOL} status changed: ${lastMarketStatus} -> ${latest.status}`,
        );
        lastMarketStatus = latest.status;
      }
      marketInfo = latest;
    }),
    runPollLoop(BALANCE_POLL_MS, async () => {
      const [mmBal, takerBal] = await Promise.all([
        mmClient.getBalances(),
        takerClient.getBalances(),
      ]);
      cachedMmBalances = mmBal;
      cachedTakerBalances = takerBal;
    }),
    runPollLoop(5000, async () => {
      const rps = (windowReqs / 5).toFixed(1);
      const tps = (windowTrades / 5).toFixed(1);
      console.log(
        `[Stats] ~${rps} req/s | ~${tps} trades/s | totalOrders=${totalOrdersPlaced} | ref=$${currentRefPrice.toFixed(2)} (${currentSource}) | 429=${totalRateLimited}`,
      );
      windowReqs = 0;
      windowTrades = 0;
    }),
  ];

  // ─── Helper: Place Maker Ladder Levels for One Side ──────────────────────────
  async function placeMmSide(params: {
    side: OrderSide;
    steps: LadderStep[];
    maxToPlace: number;
    existingPrices: Set<string>;
    oppositeTop: Decimal | null;
    refDec: Decimal;
    tickSize: Decimal;
    stepSize: Decimal;
    minQty: Decimal;
    minNotional: Decimal;
    targetBasePerUnit: Decimal;
    availBase: Decimal;
    availQuote: Decimal;
  }): Promise<{ bestPrice: string | null; placed: number }> {
    const {
      side,
      steps,
      maxToPlace,
      existingPrices,
      oppositeTop,
      refDec,
      tickSize,
      stepSize,
      minQty,
      minNotional,
      targetBasePerUnit,
    } = params;
    let { availBase, availQuote } = params;
    let bestPrice: string | null = null;
    let placed = 0;

    const payloads: Array<{ priceStr: string; qtyStr: string; qtyDec: Decimal; requiredQuote: Decimal }> = [];

    for (const step of steps) {
      if (payloads.length >= maxToPlace) break;

      const rawPrice =
        side === 'BUY'
          ? refDec.mul(new Decimal(1).minus(step.offsetPct))
          : refDec.mul(new Decimal(1).plus(step.offsetPct));
      let priceDec = Decimal.max(
        quantizeToStep(rawPrice, tickSize, side === 'BUY' ? 'floor' : 'ceil'),
        tickSize,
      );

      // Avoid crossing opposite resting top level when topping up POST_ONLY
      if (oppositeTop) {
        if (side === 'BUY' && priceDec.gte(oppositeTop)) {
          priceDec = Decimal.max(oppositeTop.minus(tickSize), tickSize);
        } else if (side === 'SELL' && priceDec.lte(oppositeTop)) {
          priceDec = oppositeTop.plus(tickSize);
        }
      }

      const priceStr = formatStepValue(priceDec, tickSize);
      if (existingPrices.has(priceStr)) continue;

      const desiredQty = new Decimal(step.baseScale).mul(targetBasePerUnit);
      const qtyDec = Decimal.max(quantizeToStep(desiredQty, stepSize, 'round'), minQty);
      const requiredQuote = priceDec.mul(qtyDec);

      if (requiredQuote.lt(minNotional)) continue;
      if (side === 'BUY' && availQuote.lt(requiredQuote)) continue;
      if (side === 'SELL' && availBase.lt(qtyDec)) continue;

      if (side === 'BUY') availQuote = availQuote.minus(requiredQuote);
      else availBase = availBase.minus(qtyDec);

      existingPrices.add(priceStr);
      payloads.push({
        priceStr,
        qtyStr: formatStepValue(qtyDec, stepSize),
        qtyDec,
        requiredQuote,
      });
    }

    // Place missing levels concurrently in small chunks for fast book recovery
    const results = await Promise.allSettled(
      payloads.map(async (item) => {
        const order = await mmClient.placeOrder({
          symbol: SYMBOL,
          side,
          type: 'LIMIT',
          timeInForce: 'POST_ONLY',
          price: item.priceStr,
          quantity: item.qtyStr,
        });
        totalOrdersPlaced++;
        return { item, status: order.status };
      }),
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.status !== 'REJECTED') {
        placed++;
        const p = r.value.item.priceStr;
        if (!bestPrice) {
          bestPrice = p;
        } else if (
          (side === 'BUY' && new Decimal(p).gt(bestPrice)) ||
          (side === 'SELL' && new Decimal(p).lt(bestPrice))
        ) {
          bestPrice = p;
        }
      }
    }

    return { bestPrice, placed };
  }

  // ─── 1. Market Maker Loop ──────────────────────────────────────────────────
  async function runMarketMaker() {
    while (running) {
      try {
        if (marketInfo.status !== 'READY') {
          console.warn(
            `[MM-Bot] Market ${SYMBOL} is ${marketInfo.status} (waiting for READY)...`,
          );
          await sleep(3000);
          continue;
        }

        const tickSize = new Decimal(marketInfo.tickSize);
        const stepSize = new Decimal(marketInfo.stepSize);
        const minQty = new Decimal(marketInfo.minQuantity);
        const minNotional = new Decimal(marketInfo.minNotional);

        const allActive = await mmClient.getActiveOrders(SYMBOL);
        const pendingCancels = allActive.filter((o) => o.status === 'CANCEL_PENDING');
        const resting = allActive.filter((o) => o.status !== 'CANCEL_PENDING');
        const bids = resting.filter((o) => o.side === 'BUY');
        const asks = resting.filter((o) => o.side === 'SELL');

        const priceDrift =
          lastPlacedRefPrice > 0
            ? Math.abs(currentRefPrice - lastPlacedRefPrice) / lastPlacedRefPrice
            : 1.0;

        const needsFullRebalance =
          priceDrift >= DRIFT_REBALANCE_THRESHOLD ||
          resting.length > MAX_RESTING_ORDERS ||
          (bids.length === 0 && asks.length === 0);

        if (needsFullRebalance && pendingCancels.length > 0 && resting.length === 0) {
          await sleep(200);
          continue;
        }

        const missingBids = Math.max(0, MM_LEVELS_PER_SIDE - bids.length);
        const missingAsks = Math.max(0, MM_LEVELS_PER_SIDE - asks.length);
        const needsTopUp = missingBids > 0 || missingAsks > 0;

        if (needsFullRebalance || needsTopUp) {
          if (needsFullRebalance && resting.length > 0) {
            console.log(
              `[MM-Bot] Rebalancing @ $${currentRefPrice.toFixed(2)} (${currentSource}) | Drift=${(priceDrift * 100).toFixed(3)}% | Bids=${bids.length}, Asks=${asks.length}`,
            );
            await mmClient.cancelAllOrders(SYMBOL);
            await waitForCancelDrain(mmClient, SYMBOL);
            cachedMmBalances = await mmClient.getBalances();
          }

          const availQuote = cachedMmBalances.get(marketInfo.quoteAsset)?.available ?? new Decimal(0);
          const availBase = cachedMmBalances.get(marketInfo.baseAsset)?.available ?? new Decimal(0);
          const refDec = new Decimal(currentRefPrice.toFixed(8));
          const targetBasePerUnit = new Decimal(60000).div(Decimal.max(refDec, 1));
          const fullSteps = buildLadderSteps(MM_LEVELS_PER_SIDE);

          const existingBidPrices = needsFullRebalance
            ? new Set<string>()
            : new Set(bids.map((b) => formatStepValue(new Decimal(b.price), tickSize)));
          const existingAskPrices = needsFullRebalance
            ? new Set<string>()
            : new Set(asks.map((a) => formatStepValue(new Decimal(a.price), tickSize)));

          const bidNeedCount = needsFullRebalance ? MM_LEVELS_PER_SIDE : missingBids;
          const askNeedCount = needsFullRebalance ? MM_LEVELS_PER_SIDE : missingAsks;

          const oppositeAsk = needsFullRebalance ? null : cachedBook.asks[0]?.price ?? null;
          const oppositeBid = needsFullRebalance ? null : cachedBook.bids[0]?.price ?? null;

          const [bidRes, askRes] = await Promise.all([
            bidNeedCount > 0
              ? placeMmSide({
                  side: 'BUY',
                  steps: fullSteps,
                  maxToPlace: bidNeedCount,
                  existingPrices: existingBidPrices,
                  oppositeTop: oppositeAsk,
                  refDec,
                  tickSize,
                  stepSize,
                  minQty,
                  minNotional,
                  targetBasePerUnit,
                  availBase,
                  availQuote,
                })
              : Promise.resolve({ bestPrice: null, placed: 0 }),
            askNeedCount > 0
              ? placeMmSide({
                  side: 'SELL',
                  steps: fullSteps,
                  maxToPlace: askNeedCount,
                  existingPrices: existingAskPrices,
                  oppositeTop: oppositeBid,
                  refDec,
                  tickSize,
                  stepSize,
                  minQty,
                  minNotional,
                  targetBasePerUnit,
                  availBase,
                  availQuote,
                })
              : Promise.resolve({ bestPrice: null, placed: 0 }),
          ]);

          if (needsFullRebalance) {
            lastPlacedRefPrice = currentRefPrice;
            console.log(
              `[MM-Bot] POST_ONLY Book ready: Best Bid=$${bidRes.bestPrice ?? '—'} | Best Ask=$${askRes.bestPrice ?? '—'} (${currentSource})`,
            );
          } else if (bidRes.placed > 0 || askRes.placed > 0) {
            if (bids.length < MIN_LEVELS_PER_SIDE || asks.length < MIN_LEVELS_PER_SIDE) {
              lastPlacedRefPrice = currentRefPrice;
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[MM-Bot] Cycle error: ${msg}`);
      }

      await sleep(MM_INTERVAL_MS);
    }
  }

  // ─── 2. High-Frequency Taker Workers ───────────────────────────────────────
  async function runTakerWorker(workerId: number) {
    // Stagger startup slightly behind MM book seeding and spread worker hits evenly
    const staggerMs = 900 + Math.floor((TAKER_INTERVAL_MS / TAKER_CONCURRENCY) * workerId);
    await sleep(staggerMs);

    while (running) {
      try {
        if (marketInfo.status !== 'READY') {
          await sleep(3000);
          continue;
        }

        const bestBid = cachedBook.bids[0];
        const bestAsk = cachedBook.asks[0];

        if (!bestBid || !bestAsk) {
          await sleep(400);
          continue;
        }

        // Gentle directional bias toward external price when local mid diverges
        const localMid = bestBid.price.plus(bestAsk.price).div(2).toNumber();
        const divergence = (currentRefPrice - localMid) / Math.max(localMid, 1);
        const buyProb =
          divergence > 0.0003 ? 0.72 : divergence < -0.0003 ? 0.28 : 0.5;
        const side: OrderSide = Math.random() < buyProb ? 'BUY' : 'SELL';

        const tickSize = new Decimal(marketInfo.tickSize);
        const stepSize = new Decimal(marketInfo.stepSize);
        const minQty = new Decimal(marketInfo.minQuantity);
        const minNotional = new Decimal(marketInfo.minNotional);
        const refDec = new Decimal(currentRefPrice.toFixed(8));

        const targetLevel = side === 'BUY' ? bestAsk : bestBid;
        const levelDeviation = targetLevel.price.minus(refDec).abs().div(refDec);
        if (levelDeviation.gt(0.005)) {
          await sleep(400);
          continue;
        }

        const targetPrice =
          side === 'BUY'
            ? targetLevel.price.plus(tickSize)
            : Decimal.max(targetLevel.price.minus(tickSize), tickSize);

        // Smaller rapid tickets ($60 - $650, max 35% of top-of-book) so concurrent hits stay smooth
        const desiredNotional = new Decimal(60 + Math.random() * 590);
        const rawQty = desiredNotional.div(targetPrice);
        const maxBookFillQty = targetLevel.quantity.mul('0.35');

        const availBase = cachedTakerBalances.get(marketInfo.baseAsset)?.available ?? new Decimal(0);
        const availQuote = cachedTakerBalances.get(marketInfo.quoteAsset)?.available ?? new Decimal(0);
        const maxBalanceQty =
          side === 'BUY' ? availQuote.div(targetPrice) : availBase;

        const cappedQty = Decimal.min(rawQty, maxBookFillQty, maxBalanceQty);
        const finalQty = quantizeToStep(cappedQty, stepSize, 'floor');

        if (finalQty.lt(minQty) || finalQty.mul(targetPrice).lt(minNotional)) {
          await sleep(250);
          continue;
        }

        const priceStr = formatStepValue(targetPrice, tickSize);
        const qtyStr = formatStepValue(finalQty, stepSize);

        const order = await takerClient.placeOrder({
          symbol: SYMBOL,
          side,
          type: 'LIMIT',
          timeInForce: 'IOC',
          price: priceStr,
          quantity: qtyStr,
        });

        totalOrdersPlaced++;
        tradeCount++;
        windowTrades++;
        console.log(
          `[Taker-${workerId}] IOC #${tradeCount}: ${side} ${qtyStr} ${marketInfo.baseAsset} @ $${priceStr} (${order.status ?? 'MATCHED'})`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('MARKET_SUSPENDED')) {
          console.warn(`[Taker-${workerId}] Trade warning: ${msg}`);
        }
      }

      // Slight jitter around configured interval to simulate natural order flow
      const jitter = 0.75 + Math.random() * 0.5;
      await sleep(Math.round(TAKER_INTERVAL_MS * jitter));
    }
  }

  const takerWorkers = Array.from({ length: TAKER_CONCURRENCY }, (_, idx) =>
    runTakerWorker(idx + 1),
  );

  await Promise.all([runMarketMaker(), ...takerWorkers, ...pollers]);
}

main().catch((err) => {
  console.error('Fatal bot error:', err);
  process.exit(1);
});
