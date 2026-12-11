import { NotFoundException } from '@nestjs/common';
import { UserRole } from '../../generated/prisma';
import type { PrismaTx } from '../types';

const TREASURY_ACCOUNT_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
} as const;

/** Resolve the platform Treasury system user from TREASURY_USER_ID or earliest SYSTEM user. */
export async function resolveTreasuryAccount(db: Pick<PrismaTx, 'user'>) {
  const envTreasuryId = process.env['TREASURY_USER_ID']?.trim();
  const account = envTreasuryId
    ? await db.user.findUnique({
        where: { id: envTreasuryId },
        select: TREASURY_ACCOUNT_SELECT,
      })
    : await db.user.findFirst({
        where: { role: UserRole.SYSTEM },
        orderBy: { createdAt: 'asc' },
        select: TREASURY_ACCOUNT_SELECT,
      });

  if (!account) {
    throw new NotFoundException(
      'Treasury system account not found (check TREASURY_USER_ID or seed data)',
    );
  }

  return account;
}

/** Find or create the Treasury wallet for a specific asset inside a transaction. */
export async function findOrCreateTreasuryWallet(
  tx: Pick<PrismaTx, 'user' | 'wallet'>,
  assetId: string,
  treasuryUserId?: string,
): Promise<{ id: string }> {
  const resolvedUserId =
    treasuryUserId?.trim() ||
    process.env['TREASURY_USER_ID']?.trim() ||
    (await resolveTreasuryAccount(tx)).id;

  return tx.wallet.upsert({
    where: {
      userId_assetId: { userId: resolvedUserId, assetId },
    },
    create: { userId: resolvedUserId, assetId },
    update: {},
    select: { id: true },
  });
}
