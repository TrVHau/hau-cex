import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000/api/v1';
const SYMBOL = (__ENV.SYMBOL || 'BTC_USDT').toUpperCase();
const LOAD_MODE = (__ENV.LOAD_MODE || 'read').toLowerCase(); // 'read' | 'mixed'
const READ_VUS = Number(__ENV.READ_VUS || 4);
const TRADE_VUS = Number(__ENV.TRADE_VUS || 2);
const DURATION = __ENV.DURATION || '15s';

const DEFAULT_ACCOUNTS = [
  { email: __ENV.ALICE_EMAIL || 'alice@haucex.com', password: __ENV.ALICE_PASSWORD || '123456' },
  { email: __ENV.BOB_EMAIL || 'bob@haucex.com', password: __ENV.BOB_PASSWORD || '123456' },
];

export const options = {
  scenarios:
    LOAD_MODE === 'mixed'
      ? {
          public_market_reads: {
            executor: 'constant-vus',
            exec: 'publicMarketReads',
            vus: READ_VUS,
            duration: DURATION,
          },
          spot_trading_cycle: {
            executor: 'constant-vus',
            exec: 'spotTradingCycle',
            vus: TRADE_VUS,
            duration: DURATION,
          },
        }
      : {
          public_market_reads: {
            executor: 'constant-vus',
            exec: 'publicMarketReads',
            vus: READ_VUS,
            duration: DURATION,
          },
        },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{scenario:public_market_reads}': ['p(95)<100'],
  },
};

function randomUuidV4Like() {
  const hex = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function setup() {
  if (LOAD_MODE !== 'mixed') {
    return { tokens: [] };
  }

  const tokens = [];
  for (const acc of DEFAULT_ACCOUNTS) {
    const res = http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({ email: acc.email, password: acc.password }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    check(res, {
      [`login ${acc.email} status 200`]: (r) => r.status === 200,
    });
    const body = res.json();
    const token = body?.accessToken || body?.data?.accessToken;
    if (token) {
      tokens.push(token);
    }
  }
  return { tokens };
}

export function publicMarketReads() {
  const bookRes = http.get(`${BASE_URL}/markets/${SYMBOL}/order-book?depth=20`);
  check(bookRes, { 'order-book 200': (r) => r.status === 200 });

  const tradesRes = http.get(`${BASE_URL}/markets/${SYMBOL}/trades?limit=20`);
  check(tradesRes, { 'trades 200': (r) => r.status === 200 });

  const tickerRes = http.get(`${BASE_URL}/markets/${SYMBOL}/ticker`);
  check(tickerRes, { 'ticker 200': (r) => r.status === 200 });

  const klinesRes = http.get(`${BASE_URL}/markets/${SYMBOL}/klines?interval=1m&limit=50`);
  check(klinesRes, { 'klines 200': (r) => r.status === 200 });

  sleep(0.12);
}

export function spotTradingCycle(data) {
  if (!data?.tokens?.length) {
    sleep(0.5);
    return;
  }

  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const placeRes = http.post(
    `${BASE_URL}/orders`,
    JSON.stringify({
      symbol: SYMBOL,
      side: 'BUY',
      type: 'LIMIT',
      timeInForce: 'POST_ONLY',
      price: '1000.00',
      quantity: '0.01',
    }),
    {
      headers: {
        ...authHeaders,
        'Idempotency-Key': randomUuidV4Like(),
      },
    },
  );
  const placedOk = placeRes.status === 201 || placeRes.status === 200;
  check(placeRes, { 'place order 201': () => placedOk });

  const placedBody = placedOk ? placeRes.json() : null;
  const orderId = placedBody?.orderId || placedBody?.data?.orderId;

  const activeRes = http.get(`${BASE_URL}/orders/active?symbol=${SYMBOL}`, {
    headers: authHeaders,
  });
  check(activeRes, { 'active orders 200': (r) => r.status === 200 });

  if (orderId) {
    const cancelRes = http.del(`${BASE_URL}/orders/${orderId}`, null, {
      headers: authHeaders,
    });
    check(cancelRes, { 'cancel order 200': (r) => r.status === 200 });
  }

  // Respect POST /orders 120 req / 10s / user rate limit across concurrent VUs
  sleep(0.25);
}

export function teardown(data) {
  if (!data?.tokens?.length) return;
  for (const token of data.tokens) {
    http.del(`${BASE_URL}/orders?symbol=${SYMBOL}`, null, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }
}
