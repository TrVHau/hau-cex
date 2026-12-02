import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

import bcrypt from 'bcrypt';
import {
  PrismaClient,
  UserRole,
  TradingPairStatus,
  LedgerEntryType,
  LedgerBalanceType,
} from '../apps/backend/src/generated/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { Decimal } from 'decimal.js';
import Redis from 'ioredis';
import { v7 as uuidv7 } from 'uuid';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('--- Setting up Trading Bots and Market State ---');

  const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

  const btc = await prisma.asset.findUnique({ where: { symbol: 'BTC' } });
  const usdt = await prisma.asset.findUnique({ where: { symbol: 'USDT' } });
  const pair = await prisma.tradingPair.findUnique({ where: { symbol: 'BTC_USDT' } });

  if (!btc || !usdt || !pair) {
    throw new Error('Assets or BTC_USDT pair not found in database');
  }

  const mmPassword = process.env.BOT_MM_PASSWORD || '123456';
  const takerPassword = process.env.BOT_TAKER_PASSWORD || '123456';
  const mmHash = await bcrypt.hash(mmPassword, 10);
  const takerHash = await bcrypt.hash(takerPassword, 10);

  // 1. Create or update bot users
  const mmBot = await prisma.user.upsert({
    where: { email: process.env.BOT_MM_EMAIL || 'mm-bot@haucex.com' },
    update: { passwordHash: mmHash },
    create: {
      email: process.env.BOT_MM_EMAIL || 'mm-bot@haucex.com',
      passwordHash: mmHash,
      fullName: 'Market Maker Bot',
      role: UserRole.USER,
    },
  });

  const takerBot = await prisma.user.upsert({
    where: { email: process.env.BOT_TAKER_EMAIL || 'taker-bot@haucex.com' },
    update: { passwordHash: takerHash },
    create: {
      email: process.env.BOT_TAKER_EMAIL || 'taker-bot@haucex.com',
      passwordHash: takerHash,
      fullName: 'Taker Trading Bot',
      role: UserRole.USER,
    },
  });

  const alice = await prisma.user.findUnique({ where: { email: 'alice@haucex.com' } });
  const bob = await prisma.user.findUnique({ where: { email: 'bob@haucex.com' } });
  const treasury = await prisma.user.findUnique({ where: { email: 'treasury@haucex.com' } });

  console.log(`Bot users ensured: mm-bot (${mmBot.id}), taker-bot (${takerBot.id})`);

  // 2. Clear old orders, trades, outbox, processed events, and scoped target ledger entries cleanly
  const targetUserIds = [
    mmBot.id,
    takerBot.id,
    ...(alice ? [alice.id] : []),
    ...(bob ? [bob.id] : []),
    ...(treasury ? [treasury.id] : []),
  ];
  console.log('Cleaning up old orders, trades, ledger entries, and outbox events...');
  await prisma.trade.deleteMany({});
  await prisma.order.deleteMany({});
  await prisma.outboxEvent.deleteMany({});
  await prisma.processedEvent.deleteMany({});
  await prisma.ledgerEntry.deleteMany({
    where: { userId: { in: targetUserIds } },
  });

  // 3. Setup wallets with ample balances + reconciled INITIAL_BALANCE ledger entries
  const targetWallets = [
    { user: mmBot, btc: '200', usdt: '10000000' },
    { user: takerBot, btc: '200', usdt: '10000000' },
    ...(alice ? [{ user: alice, btc: '50', usdt: '1000000' }] : []),
    ...(bob ? [{ user: bob, btc: '50', usdt: '1000000' }] : []),
    ...(treasury ? [{ user: treasury, btc: '0', usdt: '1000000' }] : []),
  ];

  for (const item of targetWallets) {
    const assetsToFund = [
      { asset: btc, amount: new Decimal(item.btc) },
      { asset: usdt, amount: new Decimal(item.usdt) },
    ];

    for (const { asset, amount } of assetsToFund) {
      const wallet = await prisma.wallet.upsert({
        where: { userId_assetId: { userId: item.user.id, assetId: asset.id } },
        update: { availableBalance: amount, lockedBalance: new Decimal('0') },
        create: {
          userId: item.user.id,
          assetId: asset.id,
          availableBalance: amount,
          lockedBalance: new Decimal('0'),
        },
      });

      if (amount.gt(0)) {
        await prisma.ledgerEntry.create({
          data: {
            walletId: wallet.id,
            userId: item.user.id,
            assetId: asset.id,
            entryType: LedgerEntryType.INITIAL_BALANCE,
            balanceType: LedgerBalanceType.AVAILABLE,
            amount,
            beforeBalance: new Decimal('0'),
            afterBalance: amount,
            referenceType: 'SYSTEM',
            referenceId: item.user.id,
            operationId: uuidv7(),
          },
        });
      }
    }
  }
  console.log('Wallets and ledger entries funded cleanly.');

  // 4. Reset sequences for all trading pairs in DB
  const pairs = await prisma.tradingPair.findMany();
  for (const p of pairs) {
    const safeId = p.id.replace(/-/g, '_');
    await prisma.$executeRawUnsafe(`
      CREATE SEQUENCE IF NOT EXISTS order_seq_${safeId} START 1;
      CREATE SEQUENCE IF NOT EXISTS cmd_seq_${safeId} START 1;
      ALTER SEQUENCE order_seq_${safeId} RESTART WITH 1;
      ALTER SEQUENCE cmd_seq_${safeId} RESTART WITH 1;
    `);

    await prisma.orderSequence.upsert({
      where: { tradingPairId: p.id },
      update: { lastValue: 0 },
      create: { tradingPairId: p.id, lastValue: 0 },
    });

    await prisma.engineCommandSequence.upsert({
      where: { tradingPairId: p.id },
      update: { lastValue: 0 },
      create: { tradingPairId: p.id, lastValue: 0 },
    });

    await prisma.tradingPair.update({
      where: { id: p.id },
      data: { status: TradingPairStatus.RECOVERING },
    });
    console.log(`Sequences reset and status set to RECOVERING for ${p.symbol}`);
  }

  // 5. Flush Redis streams, engine snapshots, orderbook caches, and sequence keys
  console.log('Flushing Redis streams, engine snapshots, and orderbook caches...');
  const keysToDelete = new Set<string>([
    'stream:engine:commands',
    'stream:engine:events',
    'stream:market:events',
    'stream:dead-letter',
    'engine:snapshot:v1',
  ]);
  for (const pattern of ['cache:orderbook:*', 'seq:*', 'engine:snapshot:*']) {
    const matched = await redis.keys(pattern);
    for (const k of matched) keysToDelete.add(k);
  }
  if (keysToDelete.size > 0) {
    await redis.del(...Array.from(keysToDelete));
  }

  await redis.quit();
  await prisma.$disconnect();
  await pool.end();

  console.log('--- Setup Complete! Restart matching-engine, backend-api, and backend-worker before starting pnpm bot ---');
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
