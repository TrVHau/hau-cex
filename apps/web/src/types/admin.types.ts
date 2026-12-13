import type {
  AssetStatus,
  CursorPaginatedDto,
  TradingPairStatus,
  UserRole,
  UserStatus,
} from '@hau-cex/shared-types';
import type { WithdrawalStatus } from './wallet.types.ts';

export type CursorPaginatedResponse<T> = CursorPaginatedDto<T>;

export interface AdminWithdrawalItem {
  id: string;
  userId: string;
  userEmail: string;
  assetSymbol: string;
  toAddress: string;
  amount: string;
  fee: string;
  status: WithdrawalStatus;
  txHash?: string | null;
  failureReason?: string | null;
  processedAt?: string | null;
  createdAt: string;
}

export interface AdminUser {
  id: string;
  email: string;
  fullName: string | null;
  role: UserRole;
  status: UserStatus;
  lockedAt: string | null;
  lockedReason: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminAsset {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  contractAddress: string | null;
  status: AssetStatus;
  depositEnabled: boolean;
  tradingEnabled: boolean;
  withdrawalEnabled?: boolean;
  withdrawalFee?: string;
  minWithdrawal?: string;
  dailyWithdrawalLimit?: string | null;
  createdAt: string;
}

export interface CreateAdminAssetRequest {
  symbol: string;
  name: string;
  decimals?: number;
  contractAddress?: string | null;
  depositEnabled?: boolean;
  tradingEnabled?: boolean;
  withdrawalEnabled?: boolean;
  withdrawalFee?: string;
  minWithdrawal?: string;
  dailyWithdrawalLimit?: string | null;
}

export interface UpdateAdminAssetRequest {
  name?: string;
  contractAddress?: string | null;
  depositEnabled?: boolean;
  tradingEnabled?: boolean;
  withdrawalEnabled?: boolean;
  withdrawalFee?: string;
  minWithdrawal?: string;
  dailyWithdrawalLimit?: string | null;
}

export interface CreateAdminMarketRequest {
  baseAssetSymbol: string;
  quoteAssetSymbol: string;
  pricePrecision?: number;
  quantityPrecision?: number;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional?: string;
  makerFeeRate?: string;
  takerFeeRate?: string;
}

export interface UpdateAdminMarketRequest {
  pricePrecision?: number;
  quantityPrecision?: number;
  minQuantity?: string;
  minNotional?: string;
  makerFeeRate?: string;
  takerFeeRate?: string;
}

export interface AdminAuditLogItem {
  id: string;
  adminUserId: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminMarket {
  id: string;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional: string;
  makerFeeRate: string;
  takerFeeRate: string;
  status: TradingPairStatus;
  createdAt: string;
}

export interface AdminTreasuryAccountInfo {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
}

export interface AdminTreasuryWalletItem {
  walletId: string | null;
  assetId: string;
  assetSymbol: string;
  assetName: string;
  decimals: number;
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
  totalFeesCollected: string;
  feeEntryCount: number;
  updatedAt: string | null;
}

export interface AdminTreasuryOverview {
  account: AdminTreasuryAccountInfo;
  wallets: AdminTreasuryWalletItem[];
  totalFeeEntries: number;
  lastCollectedAt: string | null;
}

export interface AdminTreasuryLedgerItem {
  id: string;
  assetSymbol: string;
  entryType: string;
  balanceType: string;
  amount: string;
  beforeBalance: string;
  afterBalance: string;
  referenceType: string;
  referenceId: string;
  marketSymbol: string | null;
  executionPrice: string | null;
  executedQuantity: string | null;
  takerSide: string | null;
  operationId: string;
  createdAt: string;
}
