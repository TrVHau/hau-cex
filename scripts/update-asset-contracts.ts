#!/usr/bin/env tsx
/**
 * Update asset contract addresses from deployment output or CLI flags.
 *
 * Usage (from apps/backend):
 *   npx tsx ../../scripts/update-asset-contracts.ts --from-deployment localhost
 *   npx tsx ../../scripts/update-asset-contracts.ts --usdt 0x... --usdc 0x...
 */
import { config } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

config({ path: resolve(__dirname, '../.env') });
config({ path: resolve(__dirname, '../../.env') });

import { PrismaClient } from '../apps/backend/src/generated/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const updates: Array<{ symbol: string; address: string }> = [];

  const fromIdx = args.indexOf('--from-deployment');
  if (fromIdx >= 0 || args.length === 0) {
    const network = (fromIdx >= 0 ? args[fromIdx + 1] : null) ?? 'localhost';
    const deploymentPath = resolve(
      __dirname,
      `../contracts/deployments/${network}.json`,
    );
    if (existsSync(deploymentPath)) {
      const parsed = JSON.parse(readFileSync(deploymentPath, 'utf8')) as {
        contracts?: { tokens?: Record<string, string> };
      };
      const tokens = parsed.contracts?.tokens ?? {};
      for (const [symbol, address] of Object.entries(tokens)) {
        updates.push({
          symbol: symbol.toUpperCase(),
          address: address.toLowerCase(),
        });
      }
      console.log(`Loaded deployment record from ${deploymentPath}`);
    } else if (fromIdx >= 0) {
      console.error(`Deployment file not found: ${deploymentPath}`);
      process.exit(1);
    }
  }

  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const nextVal = args[i + 1];
    if (flag === '--from-deployment') {
      if (nextVal && !nextVal.startsWith('--')) i += 1;
      continue;
    }
    if (flag?.startsWith('--') && nextVal && !nextVal.startsWith('--')) {
      const symbol = flag.slice(2).toUpperCase();
      updates.push({ symbol, address: nextVal.toLowerCase() });
      i += 1;
    }
  }

  if (updates.length === 0) {
    console.error(
      'No updates found. Pass --from-deployment localhost or --usdt 0x...',
    );
    process.exit(1);
  }

  for (const { symbol, address } of updates) {
    const asset = await prisma.asset.findFirst({ where: { symbol } });
    if (!asset) {
      console.warn(`Asset ${symbol} not found in DB, skipping`);
      continue;
    }
    await prisma.asset.update({
      where: { symbol },
      data: { contractAddress: address },
    });
    console.log(`✓ ${symbol} contractAddress = ${address}`);
  }

  console.log('Done.');
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
