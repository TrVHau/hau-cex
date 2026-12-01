# Hau CEX — API Design

## 1. Mục Đích

Tài liệu này mô tả REST API (chuẩn OpenAPI/Swagger tại `/api/docs` và `/api/docs-json`) và WebSocket API (`/ws`) của Hau CEX.

Các nhóm API hiện có (20 NestJS controllers):

- Authentication, 2FA TOTP, Sessions, API Keys (`X-API-KEY`), Preferences & Notifications.
- Market public data (`order-book`, `trades`, `ticker`, `klines`).
- Wallet, Ledger, On-chain Deposits, Withdrawals & Internal Transfers.
- Spot Orders (`LIMIT`, `MARKET`, `STOP_LIMIT`, `GTC/IOC/FOK/POST_ONLY`, `Amend`, `Cancel All`) & Trades.
- Admin Control Panel (Users, Assets CRUD, Markets CRUD, Withdrawals approval, Treasury, Audit Logs).
- Observability (`/api/v1/health`, `/api/v1/metrics`).

---

## 2. Quy Ước Chung

Base URL:

```text
/api/v1
```

Traceability Header:

- Client có thể truyền `X-Request-Id` (ký tự an toàn `[a-zA-Z0-9._-]`, tối đa 128 ký tự); nếu không truyền, Backend sinh `UUIDv7`.
- `requestId` được trả lại đồng bộ ở header response `X-Request-Id`, trường `requestId` trong JSON body và log cấu trúc trên server (`AsyncLocalStorage`).
- Tài liệu tương tác Swagger UI: `/api/docs` (hỗ trợ cả `Authorization: Bearer <jwt>` và `X-API-KEY: <secret>`).

Response thành công:

```json
{
  "data": {},
  "requestId": "0197..."
}
```

Response lỗi:

```json
{
  "error": {
    "code": "ORDER_NOT_FOUND",
    "message": "Order not found."
  },
  "requestId": "0197..."
}
```

Decimal và BigInt trả dưới dạng string.

UUID dùng string chuẩn.

Business entity ID dùng UUIDv7.

---

## 3. Authentication

### Register

```http
POST /api/v1/auth/register
```

```json
{
  "email": "user@example.com",
  "password": "secret",
  "fullName": "Nguyen Van A"
}
```

### Login

```http
POST /api/v1/auth/login
```

```json
{
  "email": "user@example.com",
  "password": "secret"
}
```

Response:

```json
{
  "data": {
    "accessToken": "...",
    "refreshToken": "...",
    "user": {
      "id": "0197...",
      "email": "user@example.com",
      "role": "USER"
    }
  },
  "requestId": "0197..."
}
```

### Refresh

```http
POST /api/v1/auth/refresh
```

### Logout

```http
POST /api/v1/auth/logout
```

---

## 4. Profile & Auth Mở Rộng (Đã Triển Khai)

### Profile

```http
GET   /api/v1/auth/me
PATCH /api/v1/auth/profile
POST  /api/v1/auth/change-password
```

```json
{
  "fullName": "Nguyen Van A"
}
```

User không được tự đổi `role`, `status`, hoặc `balance`.

### Two-Factor Authentication (TOTP 2FA), API Keys, Sessions & Preferences

```http
POST   /api/v1/auth/2fa/setup
POST   /api/v1/auth/2fa/verify
POST   /api/v1/auth/2fa/disable
GET    /api/v1/auth/api-keys
POST   /api/v1/auth/api-keys
DELETE /api/v1/auth/api-keys/:id
GET    /api/v1/auth/sessions
DELETE /api/v1/auth/sessions
DELETE /api/v1/auth/sessions/:sessionId
GET    /api/v1/auth/preferences
PATCH  /api/v1/auth/preferences
GET    /api/v1/auth/notifications
POST   /api/v1/auth/notifications/read-all
PATCH  /api/v1/auth/notifications/:id/read
```

---

## 5. Market Public API

### List Markets

```http
GET /api/v1/markets
GET /api/v1/market/pairs
```

### Market Detail, Order Book, Trades, Ticker & Klines

```http
GET /api/v1/markets/:symbol
GET /api/v1/markets/:symbol/order-book?depth=50
GET /api/v1/markets/:symbol/trades?limit=50
GET /api/v1/markets/:symbol/ticker
GET /api/v1/markets/:symbol/klines?interval=1m&limit=100
```

*(Các đường dẫn tương ứng dưới `/api/v1/market/...` vẫn được giữ làm alias tương thích).*

`bestBid` và `bestAsk` lấy từ latest Order Book snapshot trong Redis (`cache:orderbook:BTC_USDT` / `cache:orderbook:{tradingPairId}`). `lastPrice`, `trades` và `klines` được tổng hợp từ Trade đã settlement trong PostgreSQL.

```http
GET /api/v1/markets/:symbol/order-book?depth=50
```

Response:

```json
{
  "data": {
    "symbol": "BTC_USDT",
    "bookSequence": "1200",
    "bids": [["64000.00", "0.50000"]],
    "asks": [["64100.00", "0.25000"]]
  },
  "requestId": "0197..."
}
```

---

## 6. Wallet, Withdrawals, Transfers và Ledger

Hỗ trợ xác thực qua JWT Bearer hoặc API Key (`X-API-KEY` theo phân quyền `READ` / `TRADE`).

```http
GET  /api/v1/wallets
GET  /api/v1/ledger?asset=USDT&limit=50&cursor=...
GET  /api/v1/wallets/withdrawals
POST /api/v1/wallets/withdrawals
POST /api/v1/wallets/withdrawals/:id/cancel
GET  /api/v1/wallets/transfers
POST /api/v1/wallets/transfers
```

*(Yêu cầu `totpCode` khi rút tiền hoặc chuyển khoản nội bộ nếu tài khoản đã bật 2FA).*

---

## 7. Orders

### Create Order

```http
POST /api/v1/orders
Idempotency-Key: <required>
```

```json
{
  "symbol": "HAU_USDT",
  "side": "BUY",
  "type": "LIMIT",
  "price": "1.000000000000000000",
  "quantity": "100.000000000000000000"
}
```

Response:

```json
{
  "data": {
    "orderId": "0197...",
    "status": "PENDING"
  },
  "requestId": "0197..."
}
```

### Active Orders

```http
GET /api/v1/orders/active?symbol=HAU_USDT
```

Trả các trạng thái:

```text
PENDING
OPEN
PARTIALLY_FILLED
CANCEL_PENDING
```

### Order History

```http
GET /api/v1/orders?symbol=HAU_USDT&limit=50&cursor=...
```

### Order Detail

```http
GET /api/v1/orders/:orderId
```

### Cancel Order

```http
POST /api/v1/orders/:orderId/cancel
```

Response:

```json
{
  "data": {
    "orderId": "0197...",
    "status": "CANCEL_PENDING"
  },
  "requestId": "0197..."
}
```

Rule:

- User chỉ cancel Order của mình.
- `PENDING`, `FILLED`, `CANCELLED`, `REJECTED` không được cancel.
- Request hợp lệ chuyển Order sang `CANCEL_PENDING`.
- Thực tế cancel diễn ra bất đồng bộ qua Matching Engine.

---

## 8. Trades

### My Trades

```http
GET /api/v1/trades?symbol=HAU_USDT&limit=50&cursor=...
```

### Trade Detail

```http
GET /api/v1/trades/:tradeId
```

---

## 9. Admin

Admin API yêu cầu role `ADMIN`.

### Users

```http
GET /api/v1/admin/users
POST /api/v1/admin/users/:userId/lock
POST /api/v1/admin/users/:userId/unlock
```

### Assets

```http
GET /api/v1/admin/assets
POST /api/v1/admin/assets/:assetId/activate
POST /api/v1/admin/assets/:assetId/deactivate
```

### Markets

```http
GET /api/v1/admin/markets
POST /api/v1/admin/markets/:marketId/open
POST /api/v1/admin/markets/:marketId/suspend
```

Admin không cancel Order của User trong MVP.

---

## 10. Optional API

Optional API không phải tiêu chí bắt buộc để hoàn thành Core MVP.

### Ticker 24h

```http
GET /api/v1/markets/:symbol/ticker
```

Ticker 24h có thể gồm:

```json
{
  "data": {
    "lastPrice": "1.050000000000000000",
    "bestBid": "1.000000000000000000",
    "bestAsk": "1.100000000000000000",
    "baseVolume24h": "1000.000000000000000000"
  },
  "requestId": "0197..."
}
```

### Deposit Config

```http
GET /api/v1/deposits/config?asset=USDT
```

### Create Deposit Intent

```http
POST /api/v1/deposits/intents
```

```json
{
  "asset": "USDT",
  "depositorAddress": "0x1234..."
}
```

Response:

```json
{
  "data": {
    "depositId": "0197...",
    "asset": "USDT",
    "chainId": "31337",
    "tokenAddress": "0xToken...",
    "vaultAddress": "0xVault...",
    "accountReference": "0x8fa3...",
    "expiresAt": "2026-07-01T11:00:00.000Z"
  },
  "requestId": "0197..."
}
```

### My Deposits

```http
GET /api/v1/deposits?asset=USDT&limit=50&cursor=...
```

### Deposit Detail

```http
GET /api/v1/deposits/:depositId
```

Deposit credit chỉ xảy ra sau đủ confirmation.

---

## 11. WebSocket

Socket.IO namespace:

```text
/ws
```

Client subscribe public market:

```text
market.subscribe
```

Payload:

```json
{
  "symbol": "HAU_USDT"
}
```

Public events:

```text
orderbook.update
trade.created
```

Private subscribe:

```text
user.subscribe (yêu cầu JWT Bearer qua handshake auth/header)
```

Private events (chỉ phát vào room `user:<userId>`, hỗ trợ scale-out qua `@socket.io/redis-adapter`):

```text
order.updated
wallet.updated
withdrawal.updated
deposit.updated
```

---

## 12. Idempotency

Các request bắt buộc `Idempotency-Key`:

```text
POST /orders
```

Rule:

- Cùng User + cùng key + cùng payload: trả lại resource cũ.
- Cùng User + cùng key + payload khác: trả lỗi `IDEMPOTENCY_CONFLICT`.

Backend so sánh payload bằng SHA-256 từ payload đã canonicalize:

```text
symbol|side|type|price|quantity
```

Ví dụ:

```text
SHA-256("HAU_USDT|BUY|LIMIT|1.000000000000000000|100.000000000000000000")
```

---

## 13. Error Code Chính

```text
AUTH_REQUIRED
AUTH_FORBIDDEN
AUTH_ACCOUNT_LOCKED
VALIDATION_ERROR
ASSET_INACTIVE
MARKET_NOT_READY
MARKET_SUSPENDED
INSUFFICIENT_BALANCE
ORDER_NOT_FOUND
ORDER_NOT_CANCELLABLE
IDEMPOTENCY_CONFLICT
INTERNAL_ERROR
```

---

## 14. Rate Limit Gợi Ý

| Nhóm                | Giới hạn                  |
| ------------------- | ------------------------- |
| Login               | 5 request/phút/IP + email |
| Refresh             | 10 request/phút/session   |
| Public Market API   | 120 request/phút/IP       |
| Create Order        | 20 request/giây/User      |
| Cancel Order        | 20 request/giây/User      |
| Admin mutation      | 30 request/phút/Admin     |
| WebSocket subscribe | 30 action/phút/connection |

---

## 15. Tiêu Chí Hoàn Thành API

API hoàn thành khi:

1. Guest xem được market, order book và recent trades.
2. User register/login/refresh/logout được.
3. User xem wallet và ledger được.
4. User đặt và hủy Limit Order được.
5. User xem order history và trade history được.
6. Admin lock/unlock user, bật/tắt asset, open/suspend market được.
7. WebSocket chỉ phát event sau transaction commit.

---

## 16. Advanced Orders & Webhooks (P4-7)

### Place OCO Order (`One-Cancels-the-Other`)

```http
POST /api/v1/orders/oco
```

- Tạo đồng thời 1 `LIMIT` leg (`OPEN`) + 1 `STOP_LIMIT` leg (`TRIGGER_PENDING`) chung `ocoGroupId`, khóa quỹ 1 lần (`max(limitPrice, stopLimitPrice) * quantity` cho `BUY`, `quantity` cho `SELL`).
- Rule giá: `SELL` yêu cầu `limitPrice > stopPrice`; `BUY` yêu cầu `limitPrice < stopPrice`.
- OCO order không hỗ trợ `PATCH /orders/:orderId` (`amend`); cancel một trong hai leg sẽ tự động hủy leg còn lại.

### Place Trailing Stop Order

```http
POST /api/v1/orders
```

- `type: "TRAILING_STOP"`, `timeInForce: "GTC"`, `callbackRate` trong `(0, 20]` (%), tùy chọn `activationPrice`, tùy chọn `price` (nếu bỏ trống sẽ kích hoạt thành `MARKET`, `BUY` dùng `quoteAmount`).

### Outbound Notification Webhooks (`HMAC-SHA256`)

```http
GET    /api/v1/webhooks
POST   /api/v1/webhooks
PATCH  /api/v1/webhooks/:webhookId
DELETE /api/v1/webhooks/:webhookId
GET    /api/v1/webhooks/:webhookId/deliveries
POST   /api/v1/webhooks/:webhookId/test
```

- Chữ ký gửi đi ở header `X-HauCex-Signature: sha256=<hex(HMAC_SHA256(secret, timestamp + "." + rawBody))>` kèm `X-HauCex-Timestamp` và `X-HauCex-Event`.
- Bảo vệ SSRF mặc định chặn localhost/private IP trừ khi `WEBHOOK_ALLOW_PRIVATE_URLS=true`.
