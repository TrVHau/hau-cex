import { LedgerEntryType, Prisma } from '../../generated/prisma';
import { ReferenceType } from '../../common';

export interface WalletMutationParams {
  walletId: string;
  amount: Prisma.Decimal;
  operationId: string;
  referenceType: ReferenceType;
  referenceId: string;
}

export interface CreditParams extends WalletMutationParams {
  entryType: LedgerEntryType;
}

export interface DebitLockedParams extends WalletMutationParams {
  entryType?: LedgerEntryType;
}

export interface WalletRawRow {
  id: string;
  userId: string;
  assetId: string;
  availableBalance: string;
  lockedBalance: string;
}

export type WalletWithAsset = Prisma.WalletGetPayload<{
  include: { asset: { select: { symbol: true; name: true } } };
}>;

export type LedgerWithAsset = Prisma.LedgerEntryGetPayload<{
  include: { asset: { select: { symbol: true } } };
}>;
