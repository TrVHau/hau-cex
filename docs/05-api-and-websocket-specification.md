# 05. Đặc tả REST API & WebSocket

Toàn bộ API Backend phục vụ dưới tiền tố toàn cục **`/api/v1`**, tự động xuất tài liệu tương tác Swagger tại **`/api/docs`** (và JSON tại `/api/docs-json`). Tổng cộng hệ thống có **21 Controllers** với đầy đủ cơ chế đóng gói phản hồi, phân trang con trỏ và giao thức WebSocket `/ws`.

---

## 1. Quy ước Chung của REST API

### 1.1 Envelope Phản hồi & Request Correlation
Thiết lập trong [app.setup.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/app.setup.ts) qua `ResponseInterceptor` và `requestContextMiddleware`:
- Mọi response thành công (trừ `GET /api/v1/metrics` dùng `@Res()` xuất chuẩn Prometheus `text/plain`) đều được bọc theo cấu trúc `ApiResponse<T>`:
  ```json
  {
    "data": { ... },
    "requestId": "019..."
  }
  ```
- Header `X-Request-Id` được gắn đồng bộ vào response và toàn bộ log JSON qua `AsyncLocalStorage` (nếu client gửi sẵn `X-Request-Id` khớp `/^[A-Za-z0-9._-]{8,64}$/` thì giữ lại, ngược lại hệ thống tự sinh `uuidv7()` để chống CRLF/log injection).

### 1.2 Global Validation & Exception Format
- `ValidationPipe` toàn cục cấu hình `{ whitelist: true, forbidNonWhitelisted: true, transform: true }` — tự động loại/chặn các field lạ không có trong DTO.
- Các lỗi nghiệp vụ kế thừa `DomainHttpException` ([exceptions.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/exceptions.ts)) trả về định dạng thống nhất `{ "error": { "code": "...", "message": "..." } }`:

| Mã lỗi (`code`) | HTTP Status | Ý nghĩa |
| :--- | :--- | :--- |
| `IDEMPOTENCY_CONFLICT` | `409 Conflict` | Dùng trùng `Idempotency-Key` với nội dung payload (`hash`) khác lần đầu. |
| `INVALID_AMOUNT` | `400 Bad Request` | Số lượng hoặc giá trị giao dịch `<= 0`. |
| `MARKET_NOT_FOUND` | `404 Not Found` | Không tìm thấy cặp giao dịch. |
| `ORDER_NOT_FOUND` | `404 Not Found` | Không tìm thấy lệnh (hoặc không thuộc người dùng). |
| `WALLET_NOT_FOUND` | `404 Not Found` | Không tìm thấy ví cho tài sản tương ứng. |
| `INSUFFICIENT_BALANCE` | `422 Unprocessable` | Số dư `AVAILABLE` hoặc `LOCKED` không đủ. |
| `MARKET_NOT_READY` | `422 Unprocessable` | Cặp giao dịch đang ở trạng thái `RECOVERING` hoặc asset tắt `tradingEnabled`. |
| `MARKET_SUSPENDED` | `422 Unprocessable` | Cặp giao dịch đang bị tạm ngưng (`SUSPENDED`). |
| `ORDER_NOT_CANCELLABLE` | `422 Unprocessable` | Lệnh đã kết thúc hoặc đang chờ hủy (`CANCEL_PENDING`). |
| `VALIDATION_ERROR` | `422 Unprocessable` | Vi phạm `tickSize`, `stepSize`, `minQuantity`, `minNotional`, `TIF` hoặc quy tắc loại lệnh. |
| `TOO_MANY_REQUESTS` | `429 Too Many Req` | Vượt ngưỡng `RedisRateLimitGuard` (kèm header `Retry-After`). |

### 1.3 Cursor-Based Pagination ([cursor.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/cursor.helper.ts))
- Không dùng `OFFSET` cho danh sách lớn (`orders`, `trades/me`, `ledger`, `admin/*`) vì `OFFSET` chậm ở trang sâu và lệch dòng khi có dữ liệu mới chèn vào.
- Sử dụng cặp `(createdAt, id)` mã hóa Base64URL làm `cursor` (`limit` mặc định `20`, giới hạn `1..100`), truy vấn `limit + 1` dòng để xác định chính xác `hasMore` và trả về `nextCursor`.

---

## 2. Danh mục Toàn bộ 21 Controllers (84 Routes)

### 2.1 Health & Observability (Công khai)
| Controller | Method & Path | Rate Limit | Mô tả & Trả về |
| :--- | :--- | :--- | :--- |
| `AppController` | `GET /api/v1` | Default (600/60s IP) | Ping cơ bản (`"Hello World!"`). |
| `AppController` | `GET /api/v1/health` | `@SkipRateLimit()` | Kiểm tra kết nối `SELECT 1` Postgres và `redis.ping()`: `{ status: 'ok' \| 'degraded', db, redis, uptime }`. |
| `MetricsController` | `GET /api/v1/metrics` | Default | Xuất Prometheus metrics (bỏ qua `ResponseInterceptor`). |

### 2.2 Market Data (Công khai — Hỗ trợ cả đường dẫn `/markets/...` và `/market/...` alias)
| Method & Path | Query Params | Mô tả |
| :--- | :--- | :--- |
| `GET /markets` *(alias `/market/pairs`)* | — | Danh sách các cặp giao dịch kèm giá, biến động 24h, volume, trạng thái. |
| `GET /markets/:symbol` | — | Chi tiết thông số cặp (`tickSize`, `stepSize`, `minQuantity`, `minNotional`, `makerFeeRate`, `takerFeeRate`). |
| `GET /markets/:symbol/order-book` *(aliases `/orderbook`, `/market/orderbook/:symbol`)* | `depth` (`1..100`, default `50`) | Sổ lệnh bids/asks đọc ưu tiên từ Redis `cache:orderbook:*`. |
| `GET /markets/:symbol/trades` *(alias `/market/trades/:symbol`)* | `limit` (`1..100`, default `50`) | Danh sách giao dịch khớp gần nhất. |
| `GET /markets/:symbol/ticker` *(alias `/market/ticker/:symbol`)* | — | Thống kê giá 24h (lastPrice, high, low, volume, priceChangePercent). |
| `GET /markets/:symbol/klines` *(alias `/market/klines/:symbol`)* | `interval` (`1m, 5m, 15m, 1h, 4h, 1d, 1w`), `limit` (`10..200`, default `50`) | Nến OHLCV tổng hợp từ `trades` thật trong PostgreSQL (không tạo nến giả khi không có trade). |

### 2.3 Xác thực, Phiên, 2FA, API Key & Tùy chỉnh (`Auth*`)
- **Xác thực cơ bản (`AuthController` — `/auth`)**:
  - `POST /auth/register` *(RL: 10/60s IP)*: Đăng ký tài khoản mới (bắt buộc mật khẩu mạnh), tạo luôn `UserPreference`.
  - `POST /auth/login` *(HTTP 200, RL: 20/60s IP)*: Đăng nhập bằng `email`, `password` và `totpCode?` (nếu user bật 2FA).
  - `POST /auth/refresh` *(HTTP 200, RL: 30/60s IP)*: Xoay vòng cặp Access/Refresh Token mới.
  - `POST /auth/logout` & `DELETE /auth/logout` *(JWT)*: Thu hồi phiên hiện tại trong DB + Redis.
  - `GET /auth/me` *(JWT)*: Lấy hồ sơ user hiện tại.
  - `POST /auth/change-password` *(JWT, RL: 10/60s user)*: Đổi mật khẩu (kiểm tra mật khẩu mạnh cho `newPassword`) và thu hồi toàn bộ phiên khác.
  - `PATCH /auth/profile` *(JWT)*: Cập nhật `fullName`.
- **Bảo mật 2FA TOTP (`Auth2faController` — `/auth/2fa`, JWT)**:
  - `POST /auth/2fa/setup`: Sinh secret Base32 + `otpauthUrl`.
  - `POST /auth/2fa/verify` *(RL: 10/60s user)*: Xác thực mã 6 số để bật 2FA.
  - `POST /auth/2fa/disable` *(RL: 10/60s user)*: Yêu cầu cả **mật khẩu** + **mã TOTP 6 số** để tắt 2FA và thu hồi các phiên khác.
- **API Keys (`AuthApiKeysController` — `/auth/api-keys`, JWT)**:
  - `GET /auth/api-keys`: Danh sách key đã ẩn khóa bí mật (`keyPrefix`).
  - `POST /auth/api-keys`: Tạo API Key mới (tối đa 10 key hoạt động, quyền `READ` hoặc `TRADE`), trả về `secretKey` (`hau_...`) **duy nhất 1 lần**.
  - `DELETE /auth/api-keys/:id`: Thu hồi một API Key.
- **Phiên đăng nhập (`AuthSessionsController` — `/auth/sessions`, JWT)**:
  - `GET /auth/sessions`: Liệt kê các phiên đang hoạt động (đánh dấu `isCurrent`).
  - `DELETE /auth/sessions`: Thu hồi tất cả các phiên khác trừ phiên hiện tại.
  - `DELETE /auth/sessions/:sessionId`: Thu hồi một phiên cụ thể.
- **Cài đặt & Thông báo (`AuthSettingsController` — `/auth`, JWT)**:
  - `GET /auth/preferences` & `PATCH /auth/preferences`: Đọc/cập nhật tùy chọn thông báo, `baseCurrency` (`USDT|USD|VND`), `language` (`en|vi`), `confirmOrder`.
  - `GET /auth/notifications`: 30 thông báo gần nhất + `unreadCount`.
  - `POST /auth/notifications/read-all` & `PATCH /auth/notifications/:id/read`: Đánh dấu đã đọc.

### 2.4 Giao dịch & Lệnh (`OrdersController` — `/orders`, hỗ trợ `JWT` hoặc `X-API-KEY`)
Class mặc định yêu cầu quyền API Key `READ`; các route thay đổi trạng thái yêu cầu `TRADE`.

| Method & Path | Quyền & RL | Header / Payload / Ghi chú |
| :--- | :--- | :--- |
| `POST /orders` | `TRADE`, `120/10s user` | Bắt buộc header `Idempotency-Key`. Hỗ trợ `LIMIT`, `MARKET`, `STOP_LIMIT`, `TRAILING_STOP`. |
| `POST /orders/oco` | `TRADE`, `120/10s user` | Bắt buộc header `Idempotency-Key`. Đặt cặp OCO (`limitPrice`, `stopPrice`, `stopLimitPrice`, `GTC \| POST_ONLY`). |
| `GET /orders/active` | `READ` | Danh sách lệnh đang hoạt động (`PENDING`, `TRIGGER_PENDING`, `OPEN`, `PARTIALLY_FILLED`, `CANCEL_PENDING`). |
| `GET /orders/trades/me` | `READ` | Lịch sử khớp lệnh của user (cursor paginated). |
| `GET /orders` | `READ` | Lịch sử tất cả lệnh (cursor paginated, lọc theo `symbol`). |
| `DELETE /orders` | `TRADE`, `30/10s user` | Hủy toàn bộ lệnh đang mở (tùy chọn lọc theo `symbol`). |
| `GET /orders/:orderId` | `READ` | Chi tiết một lệnh theo UUID. |
| `GET /orders/:orderId/trades` | `READ` | Các giao dịch đã khớp của riêng lệnh `:orderId`. |
| `PATCH /orders/:orderId` | `TRADE`, `120/10s user` | Sửa giá và/hoặc khối lượng lệnh (`AmendOrderDto`). |
| `DELETE /orders/:orderId` & `POST /orders/:orderId/cancel` | `TRADE`, `120/10s user` | Đưa lệnh sang `CANCEL_PENDING` và gửi lệnh `CancelOrder` tới Engine. |

### 2.5 Ví, Sổ cái, Chuyển khoản, Nạp & Rút
| Controller | Method & Path | Xác thực & RL | Mô tả |
| :--- | :--- | :--- | :--- |
| `WalletsController` | `GET /wallets` | `JWT / API Key (READ)` | Danh sách số dư `available`, `locked`, `total` theo từng Asset. |
| `LedgerController` | `GET /ledger` | `JWT / API Key (READ)` | Sổ cái `LedgerEntry` (lọc `asset`/`assetSymbol`, `entryType`, `balanceType`, cursor). |
| `WalletTransfersController` | `GET /wallets/transfers` | `JWT only` | 50 giao dịch chuyển nội bộ gần nhất (gửi & nhận). |
| `WalletTransfersController` | `POST /wallets/transfers` | `JWT only`, `10/60s user` | Chuyển tiền nội bộ theo `recipientEmail` (kiểm tra 2FA nếu bật). |
| `WalletWithdrawalsController` | `GET /wallets/withdrawals` | `JWT only` | 50 yêu cầu rút tiền gần nhất. |
| `WalletWithdrawalsController` | `POST /wallets/withdrawals` | `JWT only`, `10/60s user` | Tạo yêu cầu rút on-chain tới EVM `toAddress` (kiểm tra 2FA & hạn mức 24h). |
| `WalletWithdrawalsController` | `POST /wallets/withdrawals/:id/cancel` | `JWT only` | Hủy lệnh rút đang ở trạng thái `PENDING` và hoàn tiền ngay. |
| `DepositsController` | `GET /deposits/config?asset=...` | `JWT only` | Lấy `chainId`, `tokenAddress`, `vaultAddress`, `faucetAddress`, `decimals`, `requiredConfirmations`. |
| `DepositsController` | `POST /deposits/intents` | `JWT only` | Tạo Deposit Intent (`accountReference` `0x...` 32 byte, hạn 24h) gắn với `depositorAddress`. |
| `DepositsController` | `GET /deposits` & `GET /deposits/:depositId` | `JWT only` | Tra cứu lịch sử nạp (50 gần nhất) và chi tiết theo ID. |

### 2.6 Webhooks (`WebhooksController` — `/webhooks`, `JWT / API Key`)
- `GET /webhooks` (`READ`): Danh sách subscription kèm secret đã che (`whsec_...****`) và 5 bản log gửi gần nhất.
- `POST /webhooks` (`TRADE`): Đăng ký Webhook (tối đa 5/user), nhận full `secret` 1 lần duy nhất.
- `PATCH /webhooks/:webhookId` (`TRADE`), `DELETE /webhooks/:webhookId` (`TRADE`).
- `GET /webhooks/:webhookId/deliveries` (`READ`): 20 bản log gần nhất.
- `POST /webhooks/:webhookId/test` (`TRADE`): Gửi ngay sự kiện thử nghiệm `'PING'`.

### 2.7 Quản trị Hệ thống (`Admin*` — `@AdminAuth()`: `JWT + UserRole.ADMIN`)
- **Người dùng (`AdminUsersController` — `/admin/users`)**: `GET /admin/users` (loại trừ `SYSTEM`), `POST /admin/users/:userId/lock` (tùy chọn `reason`), `POST /admin/users/:userId/unlock`.
- **Tài sản (`AdminAssetsController` — `/admin/assets`)**: `GET /admin/assets`, `POST /admin/assets`, `PATCH /admin/assets/:assetId`, `POST /admin/assets/:assetId/activate`, `POST /admin/assets/:assetId/deactivate`.
- **Thị trường (`AdminMarketsController` — `/admin/markets`)**: `GET /admin/markets`, `POST /admin/markets`, `PATCH /admin/markets/:marketId`, `POST /admin/markets/:marketId/open`, `POST /admin/markets/:marketId/suspend`.
- **Rút tiền (`AdminWithdrawalsController` — `/admin/withdrawals`)**: `GET /admin/withdrawals`, `POST /admin/withdrawals/:id/complete` (tùy chọn `txHash` thủ công hoặc tự động chạy Relayer on-chain), `POST /admin/withdrawals/:id/reject`.
- **Kho bạc (`AdminTreasuryController` — `/admin/treasury`)**: `GET /admin/treasury` (tổng hợp ví Treasury + tổng phí `TRADING_FEE` & `WITHDRAWAL_FEE`), `GET /admin/treasury/ledger` (lịch sử thu phí kèm thông tin trade liên quan).
- **Nhật ký Quản trị (`AdminAuditController` — `/admin/audit-logs`)**: `GET /admin/audit-logs` (lọc theo `action`, `targetType`, cursor paginated).

---

## 3. Giao thức WebSocket (`/ws`)

[MarketGateway](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/market/gateways/market.gateway.ts) chạy Socket.IO trên namespace **`/ws`** kết hợp **`RedisIoAdapter`** (`@socket.io/redis-adapter`) để khi scale nhiều instance `backend-api`, thông điệp phát phòng vẫn lan tỏa đồng bộ qua Redis Pub/Sub (tự fallback về in-memory adapter nếu Redis Pub/Sub khởi tạo lỗi).

### 3.1 Xác thực Handshake & Ngăn chặn Race Condition (`authInFlight`)
- Client truyền JWT access token qua `handshake.auth.token` hoặc header `Authorization: Bearer ...`.
- Khi `handleConnection(client)` chạy, Gateway khởi tạo một `Promise` xác thực JWT + gọi `SessionSecurityService.isAccessAllowed()` và lưu vào map `authInFlight.set(client.id, authTask)`.
- **Lý do của `authInFlight`**: Socket.IO không đợi `handleConnection` kết thúc mới xử lý tin nhắn đầu tiên từ client. Nếu client gửi `user.subscribe` ngay lập tức sau khi kết nối thành công mà `authenticateSocket` còn đang await Redis/DB, không có `authInFlight` thì Gateway sẽ thấy `client.data.user` là `undefined` và từ chối oan! Do đó `handleUserSubscribe` luôn `await this.authInFlight.get(client.id)` trước khi kiểm tra quyền.
- Nếu token không hợp lệ hoặc không có token, kết nối vẫn được giữ cho các kênh công khai (`market.subscribe`), nhưng mọi lệnh `user.subscribe` đều bị từ chối. Gateway cũng từ chối thẳng thừng nếu `data.userId !== authUser.userId` (cách ly tuyệt đối theo phòng `user:<userId>`).

### 3.2 Danh mục Sự kiện Subscribe & Broadcast
| Hướng | Tên sự kiện | Payload / Phòng (`Room`) | Ghi chú |
| :--- | :--- | :--- | :--- |
| Client → Server | `market.subscribe` | `{ symbol }` (hoặc `market`) | Tham gia `market:<SYMBOL>`, `orderbook:<SYMBOL>`, `trades:<SYMBOL>`. |
| Client → Server | `market.unsubscribe` | `{ symbol }` | Rời các phòng công khai của cặp. |
| Client → Server | `user.subscribe` | `{ userId? }` | Yêu cầu JWT hợp lệ; tham gia phòng riêng `user:<authUser.userId>`. |
| Server → Public | `orderbook.update` *(kèm alias `ORDERBOOK_UPDATE` ở room `orderbook:*`)* | `WsOrderBookUpdateEvent` (`symbol`, `bookSequence`, `bids`, `asks`, `changedAt`) | Cập nhật snapshot top-of-book trực tiếp lên UI. |
| Server → Public | `trade.created` *(kèm alias `TRADE` ở room `trades:*`)* | `WsTradeCreatedEvent` (`tradeId`, `symbol`, `price`, `quantity`, `takerSide`, `matchedAt`) | Hiển thị giao dịch mới nhất và ghép nến trực tiếp trên biểu đồ. |
| Server → Private | `order.updated` | `WsOrderUpdatedEvent` (bao gồm cả trường OCO & Trailing Stop) | Phát bởi `MarketEventsConsumerService` tới `user:<userId>`. |
| Server → Private | `wallet.updated` | `WsWalletUpdatedEvent` (`assetId`, `assetSymbol`, `availableBalance`, `lockedBalance`, `totalBalance`) | Cập nhật số dư ví real-time. |
| Server → Private | `deposit.updated` | `WsDepositUpdatedEvent` (`depositId`, `status`, `txHash`, `amount`, ...) | Cập nhật tiến trình xác nhận nạp on-chain. |
| Server → Private | `withdrawal.updated` | `WsWithdrawalUpdatedEvent` (`withdrawalId`, `amount`, `netAmount`, `status`, `txHash`, `failureReason`) | Cập nhật tiến trình rút tiền & TxHash on-chain. |
