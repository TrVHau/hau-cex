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
  depositorAddress?: string;
  status: DepositStatus | string;
  amount: string | null;
  txHash?: string | null;
  blockNumber?: string | null;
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
  netAmount: string;
  status: WithdrawalStatus;
  txHash: string | null;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface WalletResponseDto {
  id: string;
  assetSymbol: string;
  assetName: string;
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
  updatedAt: string;
}

export interface ApiResponseDto<T> {
  data: T;
  requestId: string;
}

export interface WsDepositUpdatedEvent {
  depositId: string;
  assetSymbol?: string | null;
  status: DepositStatus;
  amount: string | null;
  txHash: string | null;
}

export interface WsWalletUpdatedEvent {
  userId: string;
  assetId: string;
  assetSymbol: string;
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
  updatedAt: string;
}

export interface WsWithdrawalUpdatedEvent {
  withdrawalId: string;
  userId: string;
  assetId: string;
  assetSymbol: string;
  amount: string;
  netAmount: string;
  status: WithdrawalStatus | string;
  txHash: string | null;
  failureReason: string | null;
  updatedAt: string;
}
