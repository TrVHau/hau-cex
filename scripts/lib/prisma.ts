import { PrismaClient } from '../../apps/backend/src/generated/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

export function createScriptPrisma(): {
  prisma: PrismaClient;
  pool: pg.Pool;
  disconnect: () => Promise<void>;
} {
  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  return {
    prisma,
    pool,
    disconnect: async () => {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
