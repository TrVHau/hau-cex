# 08. Kiến trúc Mã nguồn Backend & Frontend

Cả Backend (`apps/backend`) và Frontend (`apps/web`) đều được tái cấu trúc theo nguyên tắc **tách biệt trách nhiệm rõ ràng, giữ tệp nhỏ gọn và tái sử dụng tối đa các helper/primitive dùng chung** nhằm tránh trùng lặp mã nguồn.

---

## 1. Tổ chức Mã nguồn Backend (`apps/backend/src/`)

### 1.1 Tầng Dùng chung (`src/common/` & `src/core/`)
Mọi logic kỹ thuật dùng chéo giữa nhiều module được gom tập trung để không viết lặp lại ở từng feature:

- **`src/core/`**: `PrismaService` (kết nối `pg.Pool` + `@prisma/adapter-pg`) và `@Global() RedisModule` (`REDIS_CLIENT`).
- **`src/common/constants.ts`**: Tên stream (`ENGINE_COMMANDS_STREAM`, `ENGINE_EVENTS_STREAM`, `MARKET_EVENTS_STREAM`, `BLOCKCHAIN_EVENTS_STREAM`), consumer group, prefix Redis (`ORDERBOOK_CACHE_PREFIX`, `AMEND_INFLIGHT_PREFIX`, `BLOCKCHAIN_LAST_BLOCK_PREFIX`) và regex validation.
- **`src/common/exceptions.ts` & `dto.ts` & `decorators.ts` & `types.ts`**: Bộ `DomainHttpException`, `ApiResponse<T>`, `PaginatedResponseDto<T>`, `@CurrentUser()`, `@RateLimit()`, `@SkipRateLimit()`, `@Roles()`, `@RequireApiPermission()`.
- **`src/common/guards/` & `interceptors/` & `logging/`**: `RedisRateLimitGuard`, `RolesGuard`, `ResponseInterceptor`, `requestContextMiddleware` (`AsyncLocalStorage`), `StructuredLoggerService`.
- **`src/common/helpers/` (13 helpers chuyên biệt)**:
  - `decimal.helper.ts`: `toDecimal`, `quantize18`, `formatDecimal` (làm tròn xuống 18 số lẻ & cắt số `0` thừa khi serialize API).
  - `cursor.helper.ts`: `encodeCursor`, `decodeCursor`, `buildCursorWhere`, `buildPaginatedResult`.
  - `engine-outbox.helper.ts`: `enqueueEngineCommandOutboxEvent`, `findPendingOutboxCommand`, `enqueueOpenMarketCommand`, `enqueueCancelOrderCommand`.
  - `private-event.helper.ts`: `enqueuePrivateOutboxEvent`, `buildOrderUpdatedPayload`, `buildWalletUpdatedPayload`, `enqueueWithdrawalUpdatedEvent`, `enqueueWalletSnapshotById`.
  - `redis-stream.helper.ts`: `ManagedStreamConsumer`, `runRedisStreamConsumer`, `drainPendingStreamMessages`, `reclaimStaleStreamMessages`, `getBlockingStreamClient`.
  - `polling-loop.helper.ts`: Lớp `PollingLoop` chuẩn hóa vòng lặp polling và graceful shutdown.
  - `sequence.helper.ts`: `nextOrderSequence`, `nextCommandSequence` (`pg_advisory_xact_lock`).
  - `idempotency.helper.ts`: `toDeterministicUuid`, `hashOrderPayload`, `hashOcoOrderPayload`.
  - `blockchain-config.helper.ts` & `evm-logs.helper.ts`: Đọc cấu hình EVM + `queryLogsChunked`.
  - `treasury.helper.ts`: `resolveTreasuryAccount`, `findOrCreateTreasuryWallet`.
  - `cors.helper.ts` & `http.helper.ts`: Xác thực CORS Origin và trích xuất Bearer Token / địa chỉ ví.

### 1.2 Tầng Nghiệp vụ (`src/modules/` & `src/workers/`)
Mỗi module nghiệp vụ tách rõ `controllers/` (routing + Swagger + validation), `services/` (business flow), `helpers/` (tính toán/truy vấn thuần), `dto/`, `types.ts` và `__tests__/`:

| Module / Thư mục | Các thành phần chính |
| :--- | :--- |
| **`auth/`** | `AuthController`, `Auth2faController`, `AuthApiKeysController`, `AuthSessionsController`, `AuthSettingsController`; `JwtAuthGuard`, `JwtOrApiKeyGuard`, `JwtAccessStrategy`; `AuthService`, `SessionSecurityService`, `Auth2faService`, `AuthApiKeysService`, `AuthSettingsService`. |
| **`orders/`** | `OrdersController`; `OrderPlacementService`, `OrderOcoService`, `OrderCancelService`, `OrderAmendService`, `OrderQueryService`; `order-validation.helper.ts`, `order-sizing.helper.ts`. |
| **`engine/` & `outbox/`** | `OpenMarketBootstrapService` (tự động gửi `OpenMarket` khi cặp còn `RECOVERING`), `OutboxPollerService`. |
| **`engine-events/`** | `EngineEventConsumerService`; `TradeSettlementService`, `OrderLifecycleHandlerService`, `OrderAmendHandlerService`, `MarketEventFanoutService`; `trade-settlement.helper.ts`, `order-event-db.helper.ts`. |
| **`market/`** | `MarketController`; `MarketService`, `MarketOrderBookService`, `MarketKlinesService`; `MarketEventsConsumerService`, `MarketGateway`, `RedisIoAdapter`. |
| **`wallets/`** | `WalletsController`, `LedgerController`, `WalletTransfersController`, `WalletWithdrawalsController`; `WalletBalanceService`, `WalletsService`, `WalletTransfersService`, `WalletWithdrawalsService`, `WithdrawalRelayerService`; `wallet-asset.helper.ts`, `wallet-withdrawal.helper.ts`. |
| **`deposits/`** | `DepositsController`; `DepositsService`, `DepositCreditService`. |
| **`notifications/`** | `WebhooksController`, `NotificationDispatcherConsumer`, `WebhooksService`, `EmailService`, `webhook-security.helper.ts`. |
| **`admin/`** | 6 Controllers (`AdminUsers`, `AdminAssets`, `AdminMarkets`, `AdminWithdrawals`, `AdminTreasury`, `AdminAudit`), 6 Services tương ứng, `@AdminAuth()`. |
| **`metrics/`** | `MetricsController` (`GET /metrics`), `MetricsService`, `HttpMetricsMiddleware`. |
| **`workers/`** | `BlockchainListenerWorker`, `BlockchainDepositConsumer`, `DepositConfirmationWorker`, `WithdrawalExecutorWorker`. |

---

## 2. Tổ chức Mã nguồn Frontend (`apps/web/src/`)

### 2.1 Kiến trúc Chia gói & Lazy Loading (`vite.config.ts`, `lazyPages.ts`, `router.tsx`)
Ứng dụng sử dụng **React 19 + Vite 8 (Rolldown)** với chiến lược tách gói nghiêm ngặt để bundle trang chủ luôn nhẹ:
- Toàn bộ 11 trang (`LoginPage`, `RegisterPage`, `MarketListPage`, `DashboardPage`, `TradingPage`, `WalletPage`, `OrdersPage`, `TradesPage`, `LedgerPage`, `ProfilePage`, `AdminPage`) được nạp động qua helper `lazyNamed()` trong [lazyPages.ts](file:///home/dau/code/blockchain/hau-cex/apps/web/src/lazyPages.ts) và bọc trong `<Suspense fallback={<LoadingPage />}>`.
- Trong [vite.config.ts](file:///home/dau/code/blockchain/hau-cex/apps/web/vite.config.ts), `build.rolldownOptions.output.codeSplitting.groups` tách thành 3 vendor chunks riêng:
  - `vendor-ethers` (`ethers` v6) — **chỉ được import runtime tại** `useWeb3Deposit.ts` và `evmValidation.ts` (bên trong `WalletPage` lazy chunk). Mọi kiểm tra địa chỉ thông thường ở nơi khác dùng `isSameEvmAddress` thuần chuỗi tại `lib/evmAddress.ts`, còn file `web3Config.ts` chỉ dùng `import type { Eip1193Provider }` để Vite loại bỏ hoàn toàn khi build chunk chính!
  - `vendor-charts` (`lightweight-charts` v5) — **chỉ được import runtime tại** `CandlestickChart.tsx` (bên trong `TradingPage` lazy chunk). File `chartUtils.ts` cũng chỉ dùng `import type` cho type của thư viện.
  - `vendor-react` (`react`, `react-dom`, `react-router`, `react-router-dom`).

### 2.2 Bộ Primitives UI & Hooks Dùng chung
- **`src/components/ui/primitives.tsx` & `Modal.tsx` & `CoinIcon.tsx`**: Cung cấp thống nhất `Card`, `PageHeader`, `Badge`, `Button`, `Input`, `SearchInput`, `PillTabs`, `UnderlineTabs`, `StatCard`, `Alert`, `Spinner`, `LoadingPage`, `LoadingState`, `LoadMoreFooter`, `PreferenceToggleRow`, `CopyButton`, `CopyableSecretBanner`, `Modal`, `CoinIcon`. Nhờ vậy tất cả trang và modal (`AssetBalanceModalShell`, `OrderConfirmModal`, `AmendOrderModal`, `AssetFormModal`, `MarketFormModal`, `TwoFactorModal`) dùng chung một thiết kế và không lặp lại CSS/markup.
- **`src/hooks/useUiHelpers.ts`**: Gom các logic UI hay lặp như `useDismissOnOutsideAndEscape`, `useCopyToClipboard`, `useDateRangeFilter`, và `useAssetBalanceForm` (dùng chung cho cả `WithdrawModal` và `TransferModal` — tự động validate số thập phân `<= availableBalance` và mã 2FA 6 chữ số nếu `user.twoFactorEnabled`).

### 2.3 Xác thực, Single-Flight Token Refresh & Axios Client
File: [authStore.ts](file:///home/dau/code/blockchain/hau-cex/apps/web/src/store/authStore.ts), [authToken.ts](file:///home/dau/code/blockchain/hau-cex/apps/web/src/lib/authToken.ts), [client.ts](file:///home/dau/code/blockchain/hau-cex/apps/web/src/api/client.ts)

- **`authStore`**: Lưu `hau_cex_access_token`, `hau_cex_refresh_token`, `hau_cex_user` trong `localStorage`, đồng bộ tức thì giữa nhiều tab trình duyệt qua sự kiện `window.addEventListener('storage', ...)` và hook `useIsLoggedIn()` dùng `useSyncExternalStore`.
- **Single-Flight Refresh Mutex (`createSingleFlightRefresh`)**:
  - **Lý do**: Khi vừa mở trang `TradingPage` hay `WalletPage`, React Query có thể bắn 4–5 API đồng thời. Nếu access token vừa hết hạn và cả 5 request đều tự gọi `/auth/refresh` cùng lúc, Refresh Token Rotation ở Backend sẽ thu hồi phiên ở request thứ 2 và đá người dùng ra màn hình đăng nhập!
  - **Cơ chế**: Cả **Request Interceptor** (nếu token còn dưới `30s` là hết hạn, trừ các route auth `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/logout`) và **Response Interceptor** (khi gặp HTTP 401 không phải lỗi `INVALID_2FA_CODE`/`TWO_FACTOR_REQUIRED`) đều đi qua chung một promise `refreshAccessTokenSingleFlight()`. Request nào đến sau thấy token trong `authStore` đã được request khác xoay vòng mới thì dùng luôn token mới mà không gọi refresh lại. Sau khi có token mới, client tự gọi `syncSocketAuth(accessToken)` để WebSocket kết nối lại với token mới.

### 2.4 Đồng bộ Real-time (`useWebSocket.ts`, `useApi.ts`)
- **`useWebSocket.ts`**: Duy trì **1 kết nối Socket.IO duy nhất** (`sharedSocket`) đếm bằng `socketRefCount` tới `${WS_URL}/ws` (tối đa 10 lần reconnect, backoff `1s -> 10s`).
  - `useMarketSocket(symbol)`: Đăng ký `market.subscribe`, cập nhật thẳng React Query cache cho `['orderbook', symbol]` khi nhận `orderbook.update` và chèn trade mới (loại trùng theo `tradeId ?? id`, giữ tối đa `100` dòng) vào `['trades', symbol]`.
  - `useUserSocket(userId)`: Đăng ký `user.subscribe`. Khi nhận `order.updated`, gọi `applyOrderUpdatedEvent` để cập nhật/xóa lệnh trong `['orders', 'active']` (giữ nguyên các trường tĩnh như `quoteBudget`, `ocoGroupId`, `callbackRate` nếu WS payload chỉ gửi delta) và làm mới lịch sử giao dịch khi lệnh có phần khớp mới; khi nhận `wallet.updated` cập nhật trực tiếp cache `['wallets']` và làm mới `['ledger']`.
- **`useApi.ts`**: Polling REST dự phòng nhẹ nhàng cho từng màn hình (`OrderBook` `1s`, `Trades` `2s`, `Ticker`/`Klines` `5s`, `Markets` `10s`, `Wallets`/`Orders` `30s`), hỗ trợ `useCursorInfiniteQuery` cho phân trang cuộn trang.

### 2.5 Biểu đồ Nến, Sổ lệnh, Đặt lệnh & Web3 MetaMask
- **Biểu đồ `CandlestickChart.tsx` & `chartUtils.ts`**: Dùng `lightweight-charts` v5 (`CandlestickSeries` + `HistogramSeries` volume riêng trục `0.80` + 2 đường `LineSeries` `MA(7)` / `MA(25)`), hỗ trợ khung `1M` đến `1W`. Hàm `mergeCandles()` ghép nến lịch sử REST với `recentTrades` real-time theo bucket thời gian thực và giữ `barSpacing: 12` khi số nến ít (`< 25`) để nến không bị kéo dãn xấu.
- **Tính toán đặt lệnh Client (`src/lib/realtime/`)**:
  - `orderEstimation.ts`: Cung cấp `computeBuyOcoRefPrice = Decimal.max(limitPrice, stopLimitPrice)`, `floorToStep` (`ROUND_DOWN`), ước tính tổng chi phí, và logic các nút `25% / 50% / 75% / 100%` đồng nhất hoàn toàn với công thức khóa ký quỹ của Backend.
  - `orderPayload.ts`: Chuẩn hóa payload đặt lệnh `SINGLE` hoặc `OCO`, kèm header `Idempotency-Key` sinh từ `crypto.randomUUID()`.
- **Tích hợp Web3 MetaMask (`useWeb3Deposit.ts`, `web3Config.ts`)**: Hỗ trợ chuyển/thêm mạng (`31337` Hardhat, `11155111` Sepolia, `97` BSC Testnet qua `wallet_switchEthereumChain` / `wallet_addEthereumChain` mã `4902`), claim Faucet, kiểm tra đúng ví `depositorAddress`, tự động kiểm tra `allowance` → gọi `approve` nếu thiếu → gọi `vault.deposit(tokenAddress, parsedAmount, intent.accountReference)`.

### 2.6 Đa ngôn ngữ EN / VI (`src/lib/i18n.tsx`)
Chia làm 6 từ điển nhỏ có kiểm kiểu TypeScript (`common`, `auth`, `trading`, `wallet`, `profile`, `admin`), lưu tạm vào `localStorage['hau_cex_lang']`, ưu tiên đồng bộ hai chiều với `UserPreference.language` qua `PATCH /auth/preferences` khi người dùng chuyển đổi ngôn ngữ lúc đã đăng nhập.
