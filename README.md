<div align="center">

<img src="docs/visily/Hau-Cex Golden Trading Banner.png" alt="HAU-CEX Banner" width="100%" />

# HAU-CEX — Sàn Giao Dịch Spot Tập Trung & Lưu Ký On-Chain

**Kiến trúc hiệu năng cao: Deterministic Go Matching Engine · PostgreSQL Double-Entry Ledger · NestJS Outbox/Workers · EVM Custody Vault · React Trading Terminal**

[![CI](https://github.com/TrVHau/hau-cex/actions/workflows/ci.yml/badge.svg)](https://github.com/TrVHau/hau-cex/actions/workflows/ci.yml)

</div>

---

## Tổng quan

**HAU-CEX** là hệ thống sàn giao dịch tiền mã hóa tập trung (**Centralized Spot Exchange**) hoàn chỉnh theo hướng production-grade, kết hợp **sổ lệnh off-chain tốc độ cao bằng Go** với **hệ thống kế toán sổ cái kép trên PostgreSQL** và **cổng lưu ký nạp/rút ERC-20 on-chain trên EVM** (hỗ trợ Hardhat Local, Ethereum Sepolia và BNB Smart Chain Testnet).

Dự án giải quyết trọn vẹn các bài toán cốt lõi của một sàn giao dịch thực thụ:
- **Khớp lệnh đơn luồng tất định (Deterministic Single-Writer Engine)** với toán học dấu phẩy tĩnh 18 chữ số thập phân (`10^18`), loại bỏ hoàn toàn sai số IEEE-754 float.
- **Bảo toàn tài sản tuyệt đối (Zero Float / Double-Entry Ledger)** với khóa dòng bất biến (`SELECT ... FOR UPDATE`), thứ tự khóa UUID tăng dần chống deadlock, ràng buộc `CHECK` ở tầng database và công cụ đối soát tự động.
- **Tin cậy khi sập nguồn & truyền thông bất đồng bộ** nhờ mô hình **Transactional Outbox**, **Redis Streams** (`XREADGROUP` + `XAUTOCLAIM`), **Engine Snapshot + Delta Replay** và cơ chế cách ly gói tin lệch thứ tự (`DLQ`).
- **Tích hợp Web3 Custody an toàn**: nạp token qua `ExchangeVault.sol` với cơ chế Deposit Intent, chống reorg nông 12 block, và rút tiền tự động qua `WithdrawalRelayerService` có distributed lock nonce và chính sách không tự động hoàn tiền sau khi đã broadcast giao dịch.

---

## Tính năng đã triển khai

### Core Trading & Matching Engine (Go 1.24 + NestJS)
- **4 loại lệnh Spot**: `LIMIT`, `MARKET` (hỗ trợ mua theo số lượng base `quantity` hoặc ngân sách quote `quoteAmount` với cơ chế `quoteBudgetMode`), `STOP_LIMIT` (kích hoạt dây chuyền `cascadeTriggeredStops`), và `TRAILING_STOP` (ngưỡng bám đỉnh/đáy với `callbackRate` `0 < r <= 20%` và `activationPrice` tùy chọn).
- **Lệnh OCO (`POST /orders/oco`)**: Ghép cặp 1 lệnh `LIMIT` và 1 lệnh `STOP_LIMIT` dùng chung **một quỹ ký quỹ duy nhất** (`max(limitPrice, stopLimitPrice) * qty` cho lệnh Mua); tự động hủy chân còn lại và chuyển giao phần tiền khóa sang chân Stop khi giá kích hoạt chạm ngưỡng.
- **4 chế độ Time-In-Force**: `GTC` (Good-Till-Cancelled), `IOC` (Immediate-Or-Cancel), `FOK` (Fill-Or-Kill kiểm tra đủ thanh khoản + ngân sách trước khi sửa OrderBook), `POST_ONLY` (chỉ làm Maker, từ chối nếu khớp ngay). Note: Lệnh `MARKET` chỉ chấp nhận `IOC`.
- **Sửa lệnh (`PATCH /orders/:orderId`) & Hủy toàn bộ (`DELETE /orders`)**: Giảm khối lượng cùng mức giá giữ nguyên độ ưu tiên FIFO trong hàng đợi; đổi giá hoặc tăng khối lượng sẽ khớp lại và tính lại ký quỹ chênh lệch một cách nguyên tử.
- **Self-Trade Prevention (STP `CANCEL_MAKER`)**: Tự động hủy lệnh resting của chính người dùng trước khi tự khớp với bản thân (và dừng đúng lúc trước STP nếu `MARKET BUY` đã cạn ngân sách quote).
- **Khôi phục thảm họa**: Snapshot nhị phân JSON (`engine:snapshot:v1` mỗi 500 lệnh và khi graceful shutdown) kết hợp `XRANGE` delta replay và kiểm tra tính liên tục của `cmdSeq` từng cặp giao dịch.

### Accounting, Custody On-Chain & Wallets
- **Sổ cái kép bất biến (`LedgerEntry`)**: Mọi thay đổi trên ví (`AVAILABLE` / `LOCKED`) đều đi kèm bút toán ghi lại `beforeBalance`, `afterBalance`, `entryType`, `referenceId` và `operationId`.
- **Quản lý Treasury (`SYSTEM`)**: Thu phí giao dịch (`TRADING_FEE` — bên mua trả bằng Base, bên bán trả bằng Quote) và phí rút tiền (`WITHDRAWAL_FEE`) trực tiếp vào ví Treasury.
- **Nạp tiền On-Chain (`ExchangeVault.sol`)**: Người dùng tạo Deposit Intent (hạn 24 giờ, sinh `accountReference` 32 byte ngẫu nhiên), gọi `deposit(token, amount, accountReference)` trên MetaMask (có sẵn `TokenFaucet.sol` cấp token test), `BlockchainListenerWorker` quét sự kiện (kiểm tra hết hạn theo `block.timestamp`), `DepositConfirmationWorker` theo dõi xác nhận và xử lý shallow reorg trước khi `DepositCreditService` cộng ví idempotent.
- **Rút tiền & Chuyển khoản nội bộ**: Hỗ trợ chuyển khoản nội bộ miễn phí theo email (`INTERNAL_TRANSFER_IN` / `OUT`), kiểm tra hạn mức rút 24h (`dailyWithdrawalLimit`), xác thực 2FA nếu bật, và relayer tự động (`WithdrawalRelayerService`) dùng Redis distributed mutex để tránh xung đột nonce và hoàn tiền an toàn.

### Real-time, Bảo mật & Quản trị
- **WebSocket phân tán (`/ws`)**: Dùng Socket.IO kết hợp `RedisIoAdapter` (`@socket.io/redis-adapter`) phát sóng public (`orderbook.update`, `trade.created`) và các kênh private tách biệt theo phòng `user:<userId>` (`order.updated`, `wallet.updated`, `deposit.updated`, `withdrawal.updated`).
- **Bảo mật đa lớp**: JWT Access + Refresh Token Rotation (pre-hash SHA-256 trước khi băm bcrypt để vượt giới hạn 72 byte), thu hồi phiên tức thì qua Redis denylist (`SessionSecurityService`), TOTP 2FA mã hóa AES-256-GCM kèm chống replay (`SET NX EX 90`), API Keys (`hau_` với quyền `READ` / `TRADE`), Rate Limiting nguyên tử bằng Redis Lua script, SSRF defense cho Webhooks (chặn IP nội bộ + kiểm tra DNS trước khi gửi + chặn redirect + ký HMAC-SHA256), và gửi email giao dịch qua SMTP.
- **Cổng Admin & Audit Log**: Quản trị User (`USER_LOCKED`/`UNLOCKED`), Asset, TradingPair (`OPEN`/`SUSPENDED`), Withdrawal và Treasury kèm `AdminAuditLog` ghi nguyên bản snapshot `before`/`after` trong cùng transaction DB.
- **Trading Terminal & Quan sát hệ thống**: Giao diện React 19 + `lightweight-charts` v5 (nến OHLCV, volume, MA7/MA25), đa ngôn ngữ EN/VI, MetaMask Web3 tích hợp, kết hợp Prometheus + Grafana (`HAU-CEX Overview`) và Structured JSON Logging gắn `X-Request-Id`.

---

## Kiến trúc tổng quan

```mermaid
flowchart LR
    Web["Web Terminal<br/>React 19 + Vite + Ethers v6"] -->|REST /api/v1 & WS /ws| Api["Backend API<br/>NestJS + RedisIoAdapter"]
    Bot["Trading Bots & Clients<br/>API Key / JWT"] -->|REST + Idempotency-Key| Api
    Api <-->|SQL + Tx Outbox| Pg[("PostgreSQL 17<br/>Double-Entry Ledger")]
    Api <-->|Cache / PubSub / Streams| Redis[("Redis 7<br/>Streams & RateLimit")]
    Worker["Backend Worker<br/>Outbox Poller & Consumers"] <-->|FOR UPDATE SKIP LOCKED| Pg
    Worker -->|XADD stream:engine:commands| Redis
    Redis -->|XREADGROUP / XAUTOCLAIM| Engine["Go Matching Engine<br/>Single-Writer Per Pair"]
    Engine -->|XADD stream:engine:events| Redis
    Engine <-->|Snapshot engine:snapshot:v1| Redis
    Web -->|MetaMask Deposit / Faucet| Evm["EVM Chain<br/>ExchangeVault & TokenFaucet"]
    Evm <-->|Logs & Relayer Withdraw| Worker
```

---

## Cấu trúc Monorepo

```text
hau-cex/
├── apps/
│   ├── backend/                  # NestJS API + Worker + Prisma PostgreSQL
│   │   ├── prisma/               # schema.prisma (21 models), 11 migrations, seed.ts
│   │   ├── src/common/           # Guards, interceptors, structured logging, shared helpers
│   │   ├── src/core/             # PrismaService, RedisModule
│   │   ├── src/modules/          # admin, auth, deposits, engine, engine-events, market, metrics, notifications, orders, outbox, wallets
│   │   ├── src/workers/          # BlockchainListenerWorker, DepositConfirmationWorker, WithdrawalExecutorWorker
│   │   └── test/                 # Bộ kiểm thử E2E (trading, P3 TIF/Stop/Amend/WS, P4 OCO/Trailing/Webhooks)
│   └── web/                      # React 19 + TypeScript + Vite 8 + Tailwind v4
│       ├── src/api/              # Axios client + single-flight refresh mutex
│       ├── src/components/       # admin, auth, dashboard, layout, markets, orders, profile, trades, trading, ui, wallet
│       ├── src/hooks/            # React Query hooks, Socket.IO hooks, UI helpers
│       ├── src/lib/              # authToken, chartUtils, realtime/*, i18n (EN/VI), evmValidation
│       └── test/                 # Native Node unit tests (`node --test`)
├── services/
│   └── matching-engine/          # Go 1.24 Matching Engine (cmd/engine + internal/{fixed,matching,orderbook,pair,transport,publisher,metrics})
├── contracts/                    # Hardhat 3 + Solidity 0.8.28 (ExchangeVault, TokenFaucet, MockERC20)
├── packages/
│   └── shared-types/             # DTOs & Enums dùng chung CJS/ESM giữa Backend và Web
├── infrastructure/
│   └── monitoring/               # Prometheus scrape config & Grafana dashboard provisioning
├── scripts/                      # reconcile.ts, trading-bot.ts, setup-bots-and-market.ts, benchmark-load.ts, reset-demo.sh, ...
├── tests/load/                   # Script kiểm thử tải k6 (k6-spot-load.js)
├── docs/                         # Bộ tài liệu kỹ thuật chi tiết bằng tiếng Việt (01 -> 10)
├── docker-compose.yml            # Core services + profiles: blockchain, monitoring
└── .github/workflows/ci.yml      # Pipeline CI 5 jobs (Go, Contracts, Backend, Web, E2E + Reconcile)
```

---

## Tài liệu chi tiết (`docs/`)

Toàn bộ thiết kế kỹ thuật, công thức kế toán, luồng nghiệp vụ, cấu trúc mã nguồn và lý do đằng sau từng quyết định kiến trúc được trình bày đầy đủ bằng tiếng Việt trong thư mục `docs/`:

| STT | Tài liệu | Nội dung chính |
| :--- | :--- | :--- |
| **01** | [Tổng quan & Kiến trúc Hệ thống](docs/01-overview-and-architecture.md) | Triết lý thiết kế, sơ đồ tổng thể, cấu trúc Monorepo và lý do chọn từng công nghệ |
| **02** | [Cơ sở dữ liệu & Kế toán Sổ cái kép](docs/02-database-and-ledger-accounting.md) | Chi tiết 21 bảng Prisma, 15 enum, 11 SQL `CHECK`, toán học 18 decimals, khóa `FOR UPDATE` và đối soát `reconcile.ts` |
| **03** | [Matching Engine & Vòng đời Lệnh](docs/03-matching-engine-and-order-lifecycle.md) | Go Engine (`LIMIT`, `MARKET`, `STOP_LIMIT`, `TRAILING_STOP`, `OCO`, TIF, `AmendOrder`, STP), Snapshot + Replay và Settlement |
| **04** | [Truyền thông Nội bộ & Đồng thời](docs/04-internal-messaging-and-concurrency.md) | Transactional Outbox (`SKIP LOCKED`), `pg_advisory_xact_lock`, Redis Streams, PEL/DLQ và cơ chế chống trùng lặp `ProcessedEvent` |
| **05** | [Đặc tả REST API & WebSocket](docs/05-api-and-websocket-specification.md) | Toàn bộ 84 REST routes (21 controllers), `ApiResponse` envelope, cursor pagination, mã lỗi và Socket.IO `/ws` |
| **06** | [Bảo mật, Xác thực & Thông báo](docs/06-security-auth-and-notifications.md) | JWT rotation, Session Denylist, 2FA AES-256-GCM + anti-replay, API Keys, Rate Limit Lua, Admin Audit, Webhooks SSRF & SMTP |
| **07** | [Lưu ký Blockchain & Relayer](docs/07-blockchain-custody-and-relayer.md) | `ExchangeVault.sol`, `TokenFaucet.sol`, quy trình nạp/rút on-chain, chống reorg và cơ chế Relayer Lock + Safe-Refund |
| **08** | [Kiến trúc Mã nguồn Backend & Frontend](docs/08-backend-and-frontend-architecture.md) | Tổ chức module sau tái cấu trúc, shared helpers/primitives, Vite lazy chunking, Web3 MetaMask, Chart & i18n |
| **09** | [Vận hành, Giám sát & Triển khai](docs/09-operations-observability-and-deployment.md) | Danh mục `.env`, Docker Compose profiles, triển khai Public Testnet, Prometheus/Grafana, Logging và scripts vận hành |
| **10** | [Kiểm thử, Benchmark & CI/CD](docs/10-testing-benchmarking-and-ci.md) | Chiến lược test 4 tầng (Go, Hardhat, NestJS Unit/E2E, Web), Load Test (`k6`, `benchmark-load.ts`) và GitHub Actions CI |

---

## Hướng dẫn khởi chạy nhanh

### Yêu cầu môi trường
- **Docker & Docker Compose v2** (để chạy toàn bộ stack hoặc DB/Redis/Hardhat)
- Khi chạy local dev ngoài Docker: **Node.js >= 22**, **pnpm >= 11**, **Go >= 1.24**

### Cách 1: Chạy toàn bộ hệ thống bằng Docker Compose (Khuyên dùng)

```bash
# 1. Tạo file biến môi trường từ mẫu
cp .env.example .env

# 2. Khởi chạy stack mặc định (Postgres, Redis, Matching Engine, Backend API, Backend Worker, Web UI)
docker compose up -d --build

# Hoặc chạy kèm Hardhat EVM node + tự động deploy & đồng bộ địa chỉ hợp đồng vào DB
docker compose --profile blockchain up -d --build

# Hoặc chạy kèm toàn bộ blockchain + Prometheus + Grafana + Mailpit (SMTP test UI)
docker compose --profile blockchain --profile monitoring up -d --build
```

Sau khi container khỏe mạnh, nạp dữ liệu mẫu ban đầu:

```bash
docker compose exec backend-api npx prisma migrate deploy
docker compose exec backend-api npx tsx prisma/seed.ts
```

Các cổng dịch vụ mặc định:
- **Web Trading Terminal**: http://localhost:5173
- **Backend REST API**: http://localhost:3000/api/v1
- **Swagger OpenAPI Docs**: http://localhost:3000/api/docs
- **Prometheus & Grafana** *(profile `monitoring`)*: http://localhost:9090 & http://localhost:3001 (Admin mặc định: `admin` / `admin`)
- **Mailpit UI** *(profile `monitoring`)*: http://localhost:8025
- **Hardhat JSON-RPC** *(profile `blockchain`)*: http://127.0.0.1:8545

---

### Cách 2: Chạy phát triển Local (Từng tiến trình)

```bash
# 1. Cài đặt dependencies & build gói shared-types
pnpm install
pnpm --filter @hau-cex/shared-types build

# 2. Chỉ bật Postgres và Redis qua Docker
docker compose up -d postgres redis

# 3. Sinh Prisma Client, migrate và seed dữ liệu mẫu
pnpm db:generate
pnpm db:migrate
pnpm db:seed

# 4. Mở 4 terminal chạy song song:
pnpm dev:engine    # Go Matching Engine (cổng metrics :9100)
pnpm dev:worker    # NestJS Background Worker (Outbox Poller, Engine Consumer, Blockchain Workers)
pnpm dev:api       # NestJS REST API + WebSocket (cổng :3000)
pnpm dev:web       # React Vite Dev Server (cổng :5173)
```

---

## Tài khoản Demo (Sau khi chạy `seed.ts`)

Mật khẩu chung cho toàn bộ tài khoản demo: **`123456`**

| Tài khoản | Vai trò (`UserRole`) | Số dư khởi tạo trong `seed.ts` | Mục đích |
| :--- | :--- | :--- | :--- |
| `alice@haucex.com` | `USER` | `7,000` USDT khả dụng (`3,000` khóa) · `0.5` BTC khả dụng | Trader mẫu 1 |
| `bob@haucex.com` | `USER` | `5,000` USDT khả dụng (`1,998` khóa) · `0.5` BTC khả dụng | Trader mẫu 2 |
| `admin@haucex.com` | `ADMIN` | Không tạo ví | Quản trị viên (`/admin`) |
| `treasury@haucex.com` | `SYSTEM` | `1,000,000` USDT khả dụng | Tài khoản Treasury thu phí sàn |

> [!TIP]
> Để kích hoạt cặp bot Market Maker + Taker giả lập thanh khoản liên tục trên giao diện (lấy giá tham chiếu thực từ Binance/Coinbase/Kraken/OKX), chạy:
> ```bash
> pnpm bot:setup   # Khởi tạo tài khoản mm-bot@haucex.com & taker-bot@haucex.com và làm mới sổ lệnh
> pnpm bot         # Chạy bot đặt lệnh Maker POST_ONLY và Taker IOC
> ```

---

## Kiểm thử, Đối soát & Benchmark

```bash
# Kiểm thử từng phân hệ
pnpm test:engine                 # Go Matching Engine unit & logic tests
pnpm contracts:test              # Hardhat Smart Contract + Reorg Simulation tests
pnpm test:backend                # NestJS unit & integration tests (21 spec files + swagger coverage)
pnpm test:e2e:backend            # NestJS E2E tests (yêu cầu Engine + Worker + Postgres + Redis)
pnpm --filter @hau-cex/web test  # Web helper & realtime unit tests (node --test)

# Đối soát toàn vẹn Sổ cái & On-chain Vault
cd apps/backend && npx tsx ../../scripts/reconcile.ts
# Hoặc bỏ qua bước kiểm tra RPC blockchain:
cd apps/backend && npx tsx ../../scripts/reconcile.ts --skip-chain

# Benchmark hiệu năng Matching Engine (Go) và HTTP Load Test (Node / k6)
pnpm bench:engine
pnpm bench:load -- --mode=mixed --vus=6 --duration=15
```

---

## Giới hạn môi trường Demo

- Khi dùng mạng Hardhat local mặc định (`chainId: 31337`), hệ thống dùng cặp token mẫu `MockERC20` (`USDT` và `USDC`, 6 chữ số thập phân) phát hành qua `TokenFaucet.sol` (giới hạn `1,000` token mỗi 24 giờ mỗi địa chỉ).
- Khi chạy với `BLOCKCHAIN_RPC_URL` chưa thiết lập hoặc không bật profile `blockchain`, các worker nạp/rút on-chain sẽ tự động ở chế độ nghỉ an toàn mà không ảnh hưởng đến luồng giao dịch off-chain.
- Tài khoản demo do `seed.ts` khởi tạo dùng mật khẩu đơn giản `123456` để tiện thử nghiệm; các tài khoản đăng ký mới qua `POST /api/v1/auth/register` hoặc đổi mật khẩu bắt buộc phải tuân theo chính sách mật khẩu mạnh (`STRONG_PASSWORD_REGEX`).
