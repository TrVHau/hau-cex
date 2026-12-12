export const UserRole = {
  USER: 'USER',
  ADMIN: 'ADMIN',
  SYSTEM: 'SYSTEM',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const UserStatus = {
  ACTIVE: 'ACTIVE',
  LOCKED: 'LOCKED',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const AssetStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;
export type AssetStatus = (typeof AssetStatus)[keyof typeof AssetStatus];

export const TradingPairStatus = {
  RECOVERING: 'RECOVERING',
  READY: 'READY',
  SUSPENDED: 'SUSPENDED',
} as const;
export type TradingPairStatus =
  (typeof TradingPairStatus)[keyof typeof TradingPairStatus];

export const OrderSide = {
  BUY: 'BUY',
  SELL: 'SELL',
} as const;
export type OrderSide = (typeof OrderSide)[keyof typeof OrderSide];

export const OrderType = {
  LIMIT: 'LIMIT',
  MARKET: 'MARKET',
  STOP_LIMIT: 'STOP_LIMIT',
  TRAILING_STOP: 'TRAILING_STOP',
} as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];

export const TimeInForce = {
  GTC: 'GTC',
  IOC: 'IOC',
  FOK: 'FOK',
  POST_ONLY: 'POST_ONLY',
} as const;
export type TimeInForce = (typeof TimeInForce)[keyof typeof TimeInForce];

export const OrderStatus = {
  PENDING: 'PENDING',
  TRIGGER_PENDING: 'TRIGGER_PENDING',
  OPEN: 'OPEN',
  PARTIALLY_FILLED: 'PARTIALLY_FILLED',
  FILLED: 'FILLED',
  CANCEL_PENDING: 'CANCEL_PENDING',
  CANCELLED: 'CANCELLED',
  REJECTED: 'REJECTED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const DepositStatus = {
  PENDING: 'PENDING',
  DETECTED: 'DETECTED',
  CONFIRMING: 'CONFIRMING',
  CREDITED: 'CREDITED',
  EXPIRED: 'EXPIRED',
  FAILED: 'FAILED',
} as const;
export type DepositStatus = (typeof DepositStatus)[keyof typeof DepositStatus];

export const WithdrawalStatus = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type WithdrawalStatus =
  (typeof WithdrawalStatus)[keyof typeof WithdrawalStatus];

export const NotificationType = {
  SECURITY: 'SECURITY',
  WALLET: 'WALLET',
  ORDER: 'ORDER',
  SYSTEM: 'SYSTEM',
} as const;
export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];

export const ApiKeyPermission = {
  READ: 'READ',
  TRADE: 'TRADE',
} as const;
export type ApiKeyPermission =
  (typeof ApiKeyPermission)[keyof typeof ApiKeyPermission];

export const LedgerEntryType = {
  INITIAL_BALANCE: 'INITIAL_BALANCE',
  DEPOSIT: 'DEPOSIT',
  WITHDRAWAL: 'WITHDRAWAL',
  INTERNAL_TRANSFER_IN: 'INTERNAL_TRANSFER_IN',
  INTERNAL_TRANSFER_OUT: 'INTERNAL_TRANSFER_OUT',
  ORDER_LOCK: 'ORDER_LOCK',
  ORDER_UNLOCK: 'ORDER_UNLOCK',
  TRADE_SETTLEMENT: 'TRADE_SETTLEMENT',
  TRADING_FEE: 'TRADING_FEE',
  WITHDRAWAL_FEE: 'WITHDRAWAL_FEE',
} as const;
export type LedgerEntryType =
  (typeof LedgerEntryType)[keyof typeof LedgerEntryType];

export const LedgerBalanceType = {
  AVAILABLE: 'AVAILABLE',
  LOCKED: 'LOCKED',
} as const;
export type LedgerBalanceType =
  (typeof LedgerBalanceType)[keyof typeof LedgerBalanceType];

export const TradeRole = {
  MAKER: 'MAKER',
  TAKER: 'TAKER',
} as const;
export type TradeRole = (typeof TradeRole)[keyof typeof TradeRole];

export const WEBHOOK_EVENT_TYPES = [
  'ORDER_FILLED',
  'ORDER_CANCELLED',
  'DEPOSIT_CREDITED',
  'WITHDRAWAL_COMPLETED',
  'WITHDRAWAL_FAILED',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];
