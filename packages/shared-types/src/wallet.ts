import type { DepositStatus, WithdrawalStatus } from './enums.js';

export interface DepositConfigDto {
  asset: string;
  chainId: string;
  tokenAddress: string;
  vaultAddress: string;
  faucetAddress?: string;
  decimals: number;
  requiredConfirmations: number;
}

export interface DepositIntentDto {
  depositId: string;
  asset: string;
  chainId: string;
  tokenAddress: string;
  vaultAddress: string;
  faucetAddress?: string;
  decimals?: number;
  accountReference: string;
  status: DepositStatus | string;
  amount: string | null;
  txHash?: string | null;
  blockNumber?: number | null;
  confirmationCount?: number;
  requiredConfirmations?: number;
  expiresAt: string;
  detectedAt?: string | null;
  creditedAt?: string | null;
  createdAt: string;
}

export interface WithdrawalItemDto {
  id: string;
  assetSymbol: string;
  toAddress: string;
  amount: string;
  fee: string;
  netAmount?: string;
  status: WithdrawalStatus;
  txHash: string | null;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface WalletItemDto {
  assetId: string;
  asset: string;
  assetName: string;
  decimals: number;
  available: string;
  locked: string;
  total: string;
}
