import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSingleFlightRefresh,
  isTokenExpiringSoon,
  parseJwtExpiryMs,
  shouldBypassProactiveRefresh,
} from '../src/lib/authToken.ts';

function makeJwtWithExp(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp: expSeconds })).toString('base64url');
  return `${header}.${payload}.sig`;
}

describe('authToken helpers', () => {
  it('parses JWT expiry in ms and checks expiring skew window cleanly', () => {
    const nowMs = 1_700_000_000_000;
    const soonToken = makeJwtWithExp(Math.floor((nowMs + 20_000) / 1000));
    const freshToken = makeJwtWithExp(Math.floor((nowMs + 120_000) / 1000));

    assert.equal(parseJwtExpiryMs(soonToken), Math.floor((nowMs + 20_000) / 1000) * 1000);
    assert.equal(isTokenExpiringSoon(soonToken, 30_000, nowMs), true);
    assert.equal(isTokenExpiringSoon(freshToken, 30_000, nowMs), false);
    assert.equal(parseJwtExpiryMs('not-a-jwt'), null);
    assert.equal(isTokenExpiringSoon('not-a-jwt', 30_000, nowMs), false);
  });

  it('bypasses proactive refresh only on login/register/refresh/logout endpoints', () => {
    assert.equal(shouldBypassProactiveRefresh('/auth/login'), true);
    assert.equal(shouldBypassProactiveRefresh('/auth/refresh'), true);
    assert.equal(shouldBypassProactiveRefresh('/auth/notifications'), false);
    assert.equal(shouldBypassProactiveRefresh('/orders/active'), false);
  });

  it('deduplicates concurrent refresh calls into one single-flight request', async () => {
    let calls = 0;
    const singleFlight = createSingleFlightRefresh(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return `token-${calls}`;
    });

    const [a, b, c] = await Promise.all([singleFlight(), singleFlight(), singleFlight()]);
    assert.equal(calls, 1);
    assert.equal(a, 'token-1');
    assert.equal(b, 'token-1');
    assert.equal(c, 'token-1');

    const next = await singleFlight();
    assert.equal(calls, 2);
    assert.equal(next, 'token-2');
  });
});
