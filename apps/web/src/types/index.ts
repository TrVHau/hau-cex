import type {
  AmendOrderRequestDto,
  ApiKeyPermission as SharedApiKeyPermission,
  AssetStatus,
  CreateOcoOrderRequestDto,
  CreateOrderRequestDto,
  CursorPaginatedDto,
  DepositConfigDto,
  DepositIntentDto,
  DepositStatus as SharedDepositStatus,
  KlineCandleDto,
  LedgerBalanceType as SharedLedgerBalanceType,
  LedgerEntryType as SharedLedgerEntryType,
  MarketDetailDto,
  MarketTickerDto,
  NotificationType as SharedNotificationType,
  OcoOrderResponseDto,
  OrderBookLevelDto,
  OrderResponseDto,
  OrderSide as SharedOrderSide,
  OrderStatus as SharedOrderStatus,
  OrderTradeItemDto,
  OrderType as SharedOrderType,
  RecentTradeDto,
  TimeInForce as SharedTimeInForce,
  TradeRole,
  TradingPairStatus,
  UserRole,
  UserStatus,
  WalletResponseDto,
  WebhookEventType as SharedWebhookEventType,
  WithdrawalItemDto,
  WithdrawalStatus as SharedWithdrawalStatus,
  WsDepositUpdatedEvent,
  WsOrderUpdatedEvent,
  WsTradeCreatedEvent,
  WsWalletUpdatedEvent,
  WsWithdrawalUpdatedEvent,
} from '@hau-cex/shared-types';

export type {
  AssetStatus,
  MarketDetailDto,
  OrderResponseDto,
  TradeRole,
  TradingPairStatus,
  UserRole,
  UserStatus,
  WalletResponseDto,
};

// ─── Auth ──────────────────────────────────────────────────────────────────
export interface UserProfile {
  id: string;
  userId: string;
  email: string;
  fullName?: string | null;
  role: UserRole;
  status: UserStatus;
  twoFactorEnabled?: boolean;
  createdAt: string;
  lastLoginAt?: string | null;
}

export type StoredUser = Omit<UserProfile, 'id' | 'status' | 'createdAt'> & {
  id?: string;
  userId: string;
  status?: UserStatus;
  createdAt?: string;
};

export interface UserSession {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

// ─── Market ────────────────────────────────────────────────────────────────
export interface Market
  extends Omit<
    MarketDetailDto,
    | 'ticker'
    | 'stepSize'
    | 'minQuantity'
    | 'minNotional'
    | 'pricePrecision'
    | 'quantityPrecision'
  > {
  stepSize?: string;
  minQuantity?: string;
  minNotional?: string;
  minOrderQty: string;
  basePrecision: number;
  quotePrecision: number;
  pricePrecision?: number;
  quantityPrecision?: number;
  ticker?: Ticker;
}

export interface Ticker extends Omit<MarketTickerDto, 'symbol' | 'baseVolume24h' | 'volume24h'> {
  symbol: string;
  baseVolume24h?: string | null;
  volume24h: string | null;
  priceChange24h: string | null;
}

export type Kline = KlineCandleDto;

// ─── Order Book ────────────────────────────────────────────────────────────
export type OrderBookLevel = OrderBookLevelDto;

export interface OrderBook {
  symbol: string;
  bids: Array<OrderBookLevel | [string, string]>;
  asks: Array<OrderBookLevel | [string, string]>;
  timestamp?: number;
  updatedAt?: string | null;
  bookSequence?: string;
}

// ─── Trade ─────────────────────────────────────────────────────────────────
export interface Trade extends Omit<RecentTradeDto, 'quoteAmount' | 'takerSide'> {
  quoteAmount?: string;
  tradeId?: string;
  symbol?: string;
  side?: SharedOrderSide;
  takerSide?: SharedOrderSide | string;
  createdAt?: string;
  time?: string;
}

export type OrderTrade = OrderTradeItemDto;

// ─── Order ─────────────────────────────────────────────────────────────────
export type OrderSide = SharedOrderSide;
export type OrderType = SharedOrderType;
export type TimeInForce = SharedTimeInForce;
export type OrderStatus = SharedOrderStatus;

export interface Order
  extends Omit<
    OrderResponseDto,
    | 'orderId'
    | 'timeInForce'
    | 'stopPrice'
    | 'quoteBudget'
    | 'ocoGroupId'
    | 'linkedOrderId'
    | 'callbackRate'
    | 'activationPrice'
    | 'trailingExtremePrice'
    | 'filledQuantity'
    | 'remainingQuantity'
    | 'lockedAmount'
    | 'remainingLockedAmount'
  > {
  id: string;
  timeInForce?: TimeInForce;
  stopPrice?: string | null;
  quoteBudget?: string | null;
  ocoGroupId?: string | null;
  linkedOrderId?: string | null;
  callbackRate?: string | null;
  activationPrice?: string | null;
  trailingExtremePrice?: string | null;
  filledQty: string;
  remainingQty: string;
}

export type PlaceOrderRequest = CreateOrderRequestDto;
export type PlaceOcoOrderRequest = CreateOcoOrderRequestDto;
export type OcoOrderResponse = OcoOrderResponseDto;

export type WebhookEventType = SharedWebhookEventType;

export interface WebhookDelivery {
  id: string;
  eventType: string;
  statusCode: number | null;
  attemptCount: number;
  lastError: string | null;
  deliveredAt: string;
}

export interface WebhookSubscription {
  id: string;
  url: string;
  secretMasked: string;
  secret?: string;
  events: WebhookEventType[];
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
  recentDeliveries?: WebhookDelivery[];
}

export type AmendOrderRequest = AmendOrderRequestDto;

// ─── Wallet & Ledger ───────────────────────────────────────────────────────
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

// ─── Deposit ───────────────────────────────────────────────────────────────
export type DepositStatus = SharedDepositStatus;
export type DepositIntent = DepositIntentDto;
export type DepositConfig = DepositConfigDto;

export interface CreateDepositIntentRequest {
  asset: string;
  depositorAddress: string;
}

// ─── Withdrawals, Transfers, Security & Preferences ────────────────────────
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

export interface UserPreferences {
  notifLogin: boolean;
  notifOrders: boolean;
  notifSecurity: boolean;
  notifNewsletter: boolean;
  baseCurrency: 'USDT' | 'USD' | 'VND';
  language: 'en' | 'vi';
  confirmOrder: boolean;
  updatedAt?: string;
}

export type ApiKeyPermission = SharedApiKeyPermission;

export interface ApiKeyItem {
  id: string;
  label: string;
  keyPrefix: string;
  permissions: ApiKeyPermission;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeyItem {
  secretKey: string;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUrl: string;
}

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

// ─── Admin ─────────────────────────────────────────────────────────────────
export type CursorPaginatedResponse<T> = CursorPaginatedDto<T>;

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

// ─── WebSocket Events ──────────────────────────────────────────────────────
export interface WsOrderBookUpdate {
  symbol: string;
  bids: Array<OrderBookLevel | [string, string]>;
  asks: Array<OrderBookLevel | [string, string]>;
  changedAt?: string;
  timestamp?: number;
  bookSequence?: string;
}

export type WsTradeCreated = WsTradeCreatedEvent & {
  side?: OrderSide;
  createdAt?: string;
};

export type WsDepositUpdated = WsDepositUpdatedEvent;
export type WsOrderUpdated = WsOrderUpdatedEvent;
export type WsWalletUpdated = WsWalletUpdatedEvent;
export type WsWithdrawalUpdated = WsWithdrawalUpdatedEvent;
