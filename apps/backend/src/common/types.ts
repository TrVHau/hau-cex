import { PrismaClient, UserRole } from '../generated/prisma';

export enum ReferenceType {
  ORDER = 'ORDER',
  TRADE = 'TRADE',
  DEPOSIT = 'DEPOSIT',
  WITHDRAWAL = 'WITHDRAWAL',
  TRANSFER = 'TRANSFER',
  SYSTEM = 'SYSTEM',
}

/**
 * Type của req.user sau khi Passport JWT verify thành công.
 * Được gắn vào request bởi JwtStrategy.validate().
 * Đặt ở common/ để tránh circular dependency với modules/auth/.
 */
export type AuthenticatedUser = {
  userId: string;
  email: string;
  role: UserRole;
  sessionId: string;
};

export type PrismaTx = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;
