import { cancelAllOrdersForSymbol, loginAccount } from './lib/api-client';
import { getApiBaseUrl, loadRootEnv } from './lib/env';

loadRootEnv();

const API_BASE_URL = getApiBaseUrl();
const SYMBOL = process.env.BOT_SYMBOL?.trim().toUpperCase();

async function cancelAllForBot(email: string, password: string) {
  console.log(`Logging in ${email} to cancel active orders...`);
  const { accessToken } = await loginAccount(API_BASE_URL, email, password);
  const count = await cancelAllOrdersForSymbol(API_BASE_URL, accessToken, SYMBOL);
  console.log(
    `[${email}] Cancelled ${count} active order(s)${SYMBOL ? ` on ${SYMBOL}` : ''}.`,
  );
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
