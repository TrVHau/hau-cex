/**
 * Zero-dependency HTTP load test runner for HAU-CEX API & Matching Engine pipeline.
 *
 * Usage:
 *   pnpm bench:load
 *   pnpm bench:load --mode=read --vus=10 --duration=10 --read-delay-ms=0
 *   pnpm bench:load --mode=mixed --vus=8 --duration=15
 *   pnpm bench:load --mode=trade --vus=2 --duration=10 --trade-delay-ms=220
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

type LoadMode = 'read' | 'trade' | 'mixed';

interface Config {
  baseUrl: string;
  symbol: string;
  mode: LoadMode;
  vus: number;
  durationSec: number;
  readDelayMs: number;
  tradeDelayMs: number;
}

function parseArgs(): Config {
  const args = new Map<string, string>();
  for (const raw of process.argv.slice(2)) {
    const eq = raw.indexOf('=');
    if (raw.startsWith('--') && eq > 2) {
      args.set(raw.slice(2, eq), raw.slice(eq + 1));
    }
  }

  const rawMode = (args.get('mode') ?? 'read').toLowerCase();
  const mode: LoadMode =
    rawMode === 'trade' || rawMode === 'mixed' ? rawMode : 'read';

  return {
    baseUrl: (args.get('url') ?? process.env.API_URL ?? 'http://localhost:3000/api/v1').replace(/\/$/, ''),
    symbol: (args.get('symbol') ?? 'BTC_USDT').toUpperCase(),
    mode,
    vus: Math.max(1, Number(args.get('vus') ?? (mode === 'trade' ? 2 : 4))),
    durationSec: Math.max(1, Number(args.get('duration') ?? 10)),
    readDelayMs: Math.max(0, Number(args.get('read-delay-ms') ?? 100)),
    tradeDelayMs: Math.max(0, Number(args.get('trade-delay-ms') ?? 220)),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

async function loginAccount(baseUrl: string, email: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Login failed for ${email}: HTTP ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { accessToken?: string; data?: { accessToken?: string } };
  const token = json.accessToken ?? json.data?.accessToken;
  if (!token) {
    throw new Error(`Missing accessToken in login response for ${email}`);
  }
  return token;
}

async function main() {
  const cfg = parseArgs();
  console.log(
    `HAU-CEX Load Benchmark | mode=${cfg.mode} vus=${cfg.vus} duration=${cfg.durationSec}s symbol=${cfg.symbol} target=${cfg.baseUrl}`,
  );

  // Verify API reachability upfront
  const healthRes = await fetch(`${cfg.baseUrl}/health`);
  if (!healthRes.ok) {
    throw new Error(`Backend health check failed (${healthRes.status})`);
  }

  const tokens: string[] = [];
  if (cfg.mode === 'trade' || cfg.mode === 'mixed') {
    const accounts = [
      {
        email: process.env.LOAD_USER_1_EMAIL ?? 'alice@haucex.com',
        password: process.env.LOAD_USER_1_PASSWORD ?? '123456',
      },
      {
        email: process.env.LOAD_USER_2_EMAIL ?? 'bob@haucex.com',
        password: process.env.LOAD_USER_2_PASSWORD ?? '123456',
      },
    ];
    for (const acc of accounts) {
      tokens.push(await loginAccount(cfg.baseUrl, acc.email, acc.password));
    }
    console.log(`Authenticated ${tokens.length} trading test accounts.`);
  }

  const latenciesMs: number[] = [];
  const statusCounts = new Map<string, number>();
  let totalErrors = 0;

  const recordSample = (statusKey: string, elapsedMs: number, isError: boolean) => {
    latenciesMs.push(elapsedMs);
    statusCounts.set(statusKey, (statusCounts.get(statusKey) ?? 0) + 1);
    if (isError) totalErrors += 1;
  };

  const timedFetch = async (url: string, init?: RequestInit): Promise<Response | null> => {
    const start = performance.now();
    try {
      const res = await fetch(url, init);
      await res.arrayBuffer();
      recordSample(String(res.status), performance.now() - start, !res.ok);
      return res;
    } catch {
      recordSample('ERR', performance.now() - start, true);
      return null;
    }
  };

  const deadline = Date.now() + cfg.durationSec * 1000;
  const readPaths = [
    `/markets/${cfg.symbol}/order-book?depth=20`,
    `/markets/${cfg.symbol}/trades?limit=20`,
    `/markets/${cfg.symbol}/ticker`,
    `/markets/${cfg.symbol}/klines?interval=1m&limit=50`,
  ];

  const runReadStep = async (iter: number) => {
    const path = readPaths[iter % readPaths.length];
    await timedFetch(`${cfg.baseUrl}${path}`);
    if (cfg.readDelayMs > 0) {
      await new Promise((r) => setTimeout(r, cfg.readDelayMs));
    }
  };

  const runTradeStep = async (vuIndex: number) => {
    const token = tokens[vuIndex % tokens.length];
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const start = performance.now();
    let orderId: string | undefined;
    try {
      const placeRes = await fetch(`${cfg.baseUrl}/orders`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({
          symbol: cfg.symbol,
          side: 'BUY',
          type: 'LIMIT',
          timeInForce: 'POST_ONLY',
          price: '1000.00',
          quantity: '0.01',
        }),
      });
      const text = await placeRes.text();
      recordSample(
        `POST:${placeRes.status}`,
        performance.now() - start,
        !placeRes.ok,
      );
      if (placeRes.ok) {
        const parsed = JSON.parse(text) as { orderId?: string; data?: { orderId?: string } };
        orderId = parsed.orderId ?? parsed.data?.orderId;
      }
    } catch {
      recordSample('POST:ERR', performance.now() - start, true);
    }

    await timedFetch(`${cfg.baseUrl}/orders/active?symbol=${cfg.symbol}`, {
      headers: authHeaders,
    });

    if (orderId) {
      await timedFetch(`${cfg.baseUrl}/orders/${orderId}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
    }

    if (cfg.tradeDelayMs > 0) {
      await new Promise((r) => setTimeout(r, cfg.tradeDelayMs));
    }
  };

  let tradeCounter = 0;
  const startedAt = performance.now();
  await Promise.all(
    Array.from({ length: cfg.vus }, async (_, vuIdx) => {
      let iter = 0;
      while (Date.now() < deadline) {
        if (cfg.mode === 'read') {
          await runReadStep(iter);
        } else if (cfg.mode === 'trade') {
          await runTradeStep(vuIdx);
        } else {
          // mixed: 1 out of 4 VUs drives trading cycle, rotating across all test accounts
          if (vuIdx % 4 === 0) {
            await runTradeStep(tradeCounter++);
          } else {
            await runReadStep(iter);
          }
        }
        iter += 1;
      }
    }),
  );
  const elapsedSec = (performance.now() - startedAt) / 1000;

  // Clean up any leftover test orders from benchmark accounts
  for (const token of tokens) {
    await fetch(`${cfg.baseUrl}/orders?symbol=${cfg.symbol}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }

  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const totalReqs = sorted.length;
  const rps = totalReqs / Math.max(elapsedSec, 0.001);
  const avgMs =
    totalReqs > 0 ? sorted.reduce((acc, v) => acc + v, 0) / totalReqs : 0;

  console.log('\n--- Benchmark Summary ---');
  console.log(`Elapsed:       ${elapsedSec.toFixed(2)} s`);
  console.log(`Requests:      ${totalReqs}`);
  console.log(`Throughput:    ${rps.toFixed(2)} req/s`);
  console.log(
    `Errors:        ${totalErrors} (${totalReqs > 0 ? ((totalErrors / totalReqs) * 100).toFixed(2) : '0.00'}%)`,
  );
  console.log(
    `Latency (ms):  avg=${avgMs.toFixed(2)} p50=${percentile(sorted, 50).toFixed(2)} p95=${percentile(sorted, 95).toFixed(2)} p99=${percentile(sorted, 99).toFixed(2)} max=${(sorted[sorted.length - 1] ?? 0).toFixed(2)}`,
  );
  console.log(
    `Status codes:  ${Array.from(statusCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`,
  );

  if (totalErrors > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
