import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

const API_BASE_URL = process.env.API_URL || 'http://localhost:3000/api/v1';
const SYMBOL = process.env.BOT_SYMBOL?.trim().toUpperCase();

async function cancelAllForBot(email: string, password: string) {
  console.log(`Logging in ${email} to cancel active orders...`);
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    throw new Error(`Login failed for ${email} (${res.status}): ${await res.text()}`);
  }

  const json = (await res.json()) as { data?: { accessToken: string }; accessToken?: string };
  const token = (json.data ?? json).accessToken;

  const query = SYMBOL ? `?symbol=${encodeURIComponent(SYMBOL)}` : '';
  const cancelRes = await fetch(`${API_BASE_URL}/orders${query}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!cancelRes.ok) {
    throw new Error(`CancelAll failed for ${email} (${cancelRes.status}): ${await cancelRes.text()}`);
  }

  const cancelJson = (await cancelRes.json()) as {
    data?: { cancelledCount?: number };
    cancelledCount?: number;
  };
  const count = (cancelJson.data ?? cancelJson).cancelledCount ?? 0;
  console.log(`[${email}] Cancelled ${count} active order(s)${SYMBOL ? ` on ${SYMBOL}` : ''}.`);
}

async function main() {
  const mmEmail = process.env.BOT_MM_EMAIL || 'mm-bot@haucex.com';
  const mmPassword = process.env.BOT_MM_PASSWORD || '123456';
  const takerEmail = process.env.BOT_TAKER_EMAIL || 'taker-bot@haucex.com';
  const takerPassword = process.env.BOT_TAKER_PASSWORD || '123456';

  await cancelAllForBot(mmEmail, mmPassword);
  await cancelAllForBot(takerEmail, takerPassword);
  console.log('Done cleaning active bot orders.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
