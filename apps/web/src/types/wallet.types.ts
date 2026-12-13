import type {
  AssetStatus,
  DepositConfigDto,
  DepositIntentDto,
  DepositStatus as SharedDepositStatus,
  LedgerBalanceType as SharedLedgerBalanceType,
  LedgerEntryType as SharedLedgerEntryType,
  NotificationType as SharedNotificationType,
  WalletResponseDto,
  WithdrawalItemDto,
  WithdrawalStatus as SharedWithdrawalStatus,
} from '@hau-cex/shared-types';

export type { AssetStatus, WalletResponseDto };

export interface WalletBalance {
  asset: string;
  available: string;
  locked: string;
  total: string;
}

export type LedgerEntryType = SharedLedgerEntryType;
export type LedgerBalanceType = SharedLedgerBalanceType;

export interface LedgerEntry {
  id: string;
  asset: string;
  amount: string;
  entryType: LedgerEntryType;
  balanceType: LedgerBalanceType;
  beforeBalance: string;
  balanceAfter: string;
  referenceType?: string;
  referenceId?: string;
  createdAt: string;
  operationId: string;
}

export type DepositStatus = SharedDepositStatus;
export type DepositIntent = DepositIntentDto;
export type DepositConfig = DepositConfigDto;

export interface CreateDepositIntentRequest {
  asset: string;
  depositorAddress: string;
}

export type WithdrawalStatus = SharedWithdrawalStatus;
export type WithdrawalItem = WithdrawalItemDto;

export interface CreateWithdrawalRequest {
  assetSymbol: string;
  toAddress: string;
  amount: string;
  totpCode?: string;
}

export interface InternalTransferItem {
  id: string;
  assetSymbol: string;
  senderEmail: string;
  recipientEmail: string;
  direction: 'IN' | 'OUT';
  amount: string;
  note?: string | null;
  createdAt: string;
}

export interface CreateTransferRequest {
  assetSymbol: string;
  recipientEmail: string;
  amount: string;
  note?: string;
  totpCode?: string;
}

export type NotificationType = SharedNotificationType;

export interface UserNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsResponse {
  items: UserNotification[];
  unreadCount: number;
}
