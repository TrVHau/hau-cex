# 09. Vận hành, Giám sát & Triển khai

Tài liệu này hướng dẫn cấu hình biến môi trường, các chế độ chạy Docker Compose, quy trình triển khai lên Public Testnet (Sepolia / BSC Testnet), giám sát bằng Prometheus + Grafana + Structured Logging, cùng các script vận hành và bot giả lập thị trường.

---

## 1. Cấu hình Biến Môi trường (`.env.example`)

Toàn bộ dịch vụ dùng chung file `.env` ở thư mục gốc của monorepo (Backend, Vite `envDir: "../../"`, Hardhat `hardhat.config.ts` và các script đều tự nạp từ root `.env`):

| Nhóm | Biến tiêu biểu | Giá trị mẫu / Ý nghĩa |
| :--- | :--- | :--- |
| **App & Logging** | `NODE_ENV`, `LOG_FORMAT` | `development` / `production`; `pretty` (dev) hoặc `json` (mặc định khi `production`). |
| **Web Frontend** | `WEB_PORT`, `VITE_API_URL`, `VITE_WS_URL` | `5173`, `http://localhost:3000/api/v1`, `http://localhost:3000/ws`. |
| **Backend & CORS** | `API_PORT`, `CORS_ORIGINS` | `3000`; danh sách origin hợp lệ cách nhau bởi dấu phẩy (hoặc `*`). |
| **Auth & Security** | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `TOTP_ENCRYPTION_KEY`, `BCRYPT_SALT_ROUNDS`, `TREASURY_USER_ID` | Ở `production`, hai JWT secret bắt buộc phải khác nhau và không được giữ giá trị mặc định. `TREASURY_USER_ID` bắt buộc trỏ tới UUID của tài khoản `SYSTEM` để `TradeSettlementService` khởi động thành công. |
| **Database & Redis** | `POSTGRES_DB/USER/PASSWORD/PORT`, `DATABASE_URL`, `REDIS_HOST/PORT/URL` | Postgres 17 và Redis 7 AOF (`postgresql://hau:200605@localhost:5432/hau_cex?schema=public`). |
| **Redis Streams** | `ENGINE_COMMAND_STREAM`, `ENGINE_EVENT_STREAM`, `MARKET_EVENT_STREAM`, `DEAD_LETTER_STREAM` | Mặc định `stream:engine:commands`, `stream:engine:events`, `stream:market:events`, `stream:dead-letter`. |
| **Blockchain & Custody** | `BLOCKCHAIN_RPC_URL`, `DOCKER_BLOCKCHAIN_RPC_URL`, `BLOCKCHAIN_CHAIN_ID`, `BLOCKCHAIN_CONFIRMATIONS`, `BLOCKCHAIN_START_BLOCK`, `BLOCKCHAIN_LOG_CHUNK_SIZE`, `BLOCKCHAIN_POLL_INTERVAL_MS`, `EXCHANGE_VAULT_ADDRESS`, `TOKEN_FAUCET_ADDRESS`, `DEPLOYER_PRIVATE_KEY`, `HOT_WALLET_PRIVATE_KEY` | Mặc định Hardhat local (`chainId=31337`, `confirmations=1`, `chunk=500`, `poll=5000`). Với Public Testnet đặt `confirmations=3+` và thiết lập `START_BLOCK`. |
| **Monitoring & Mail** | `PROMETHEUS_PORT`, `GRAFANA_PORT`, `GRAFANA_ADMIN_USER/PASSWORD`, `WEBHOOK_ALLOW_PRIVATE_URLS`, `SMTP_HOST/PORT/SECURE/USER/PASS/FROM`, `MAILPIT_PORT` | Prometheus `:9090`, Grafana `:3001` (`admin`/`admin`), Mailpit SMTP `:1025` / Web UI `:8025`. |

---

## 2. Kiến trúc Docker Compose & Các Profiles

File [docker-compose.yml](file:///home/dau/code/blockchain/hau-cex/docker-compose.yml) chia thành 3 nhóm dịch vụ dựa trên Docker Compose Profiles:

| Profile | Dịch vụ | Ảnh / Build & Cổng | Cơ chế Khởi động & Healthcheck |
| :--- | :--- | :--- | :--- |
| **Mặc định (Core)** | `postgres` | `postgres:17-alpine` (`5432`) | Healthcheck `pg_isready`, lưu dữ liệu vào volume `postgres-data`. |
| **Mặc định (Core)** | `redis` | `redis:7-alpine` (`6379`) | Chạy với `--appendonly yes`, healthcheck `redis-cli ping`, volume `redis-data`. |
| **Mặc định (Core)** | `matching-engine` | Build `./services/matching-engine` (`9100`) | Kết nối tới `redis` khi healthy, mở HTTP `/metrics`. |
| **Mặc định (Core)** | `backend-api` | `apps/backend/Dockerfile` (`3000`) | Entrypoint chạy `npx prisma migrate deploy` rồi khởi chạy `dist/api/main-api.js`, healthcheck `/api/v1/health`. |
| **Mặc định (Core)** | `backend-worker` | `apps/backend/Dockerfile` | Entrypoint chạy `npx prisma migrate deploy` rồi khởi chạy `dist/worker/main-worker.js`. |
| **Mặc định (Core)** | `web` | `apps/web/Dockerfile` (`5173 -> 80`) | Build multi-stage React và phục vụ qua `nginx:1.27-alpine`, reverse proxy `/api/` và `/socket.io/` sang `backend-api:3000`. |
| **`blockchain`** | `hardhat-node` | `node:22-slim` (`8545`) | Chạy `hardhat node --hostname 0.0.0.0`. |
| **`blockchain`** | `contracts-deploy` | `node:22-slim` | Đợi `hardhat-node` mở cổng `8545`, biên dịch + deploy hợp đồng lên `localhost` và chạy `update-asset-contracts.ts` cập nhật thẳng vào Postgres. |
| **`monitoring`** | `prometheus` | `prom/prometheus:v3.2.1` (`9090`) | Lưu giữ dữ liệu 7 ngày, scrape cả `backend-api` và `matching-engine`. |
| **`monitoring`** | `grafana` | `grafana/grafana:11.6.0` (`3001`) | Tự động nạp datasource Prometheus và dashboard `HAU-CEX Overview`. |
| **`monitoring`** | `mailpit` | `axllent/mailpit:v1.24.0` (`1025`, `8025`) | Máy chủ SMTP giả lập xem email trực tiếp trên trình duyệt trong môi trường test. |

---

## 3. Triển khai Public Testnet (Sepolia / BSC Testnet)

Khi triển khai lên Testnet thật thay cho Hardhat local:

1. **Cấu hình `.env`**: Điền `SEPOLIA_RPC_URL` (hoặc `BSC_TESTNET_RPC_URL`), `PRIVATE_KEY` (hoặc `DEPLOYER_PRIVATE_KEY`) có đủ native gas (`SepoliaETH` / `tBNB`), cập nhật `BLOCKCHAIN_CHAIN_ID` (`11155111` hoặc `97`), đặt `BLOCKCHAIN_CONFIRMATIONS=3`, và lưu ý để trống `DOCKER_BLOCKCHAIN_RPC_URL` nếu chạy ngoài Docker `hardhat-node`.
2. **Kiểm tra điều kiện trước khi deploy (`check-testnet-ready.ts`)**:
   ```bash
   pnpm contracts:check-testnet -- --network sepolia
   ```
   Script kiểm tra kết nối RPC, khớp `chainId`, số dư gas của ví Deployer, trạng thái manifest triển khai và mã bytecode của `ExchangeVault` trên chain.
3. **Deploy Smart Contract & Đồng bộ địa chỉ vào Database**:
   ```bash
   cd contracts && npx hardhat run scripts/deploy.ts --network sepolia
   cd ../apps/backend && npx tsx ../../scripts/update-asset-contracts.ts --from-deployment sepolia
   ```
   Ghi chú lại `EXCHANGE_VAULT_ADDRESS`, `TOKEN_FAUCET_ADDRESS` và `startBlock` trong `contracts/deployments/sepolia.json` vào `.env` để Listener bắt đầu quét từ đúng block khởi tạo.

---

## 4. Giám sát Hệ thống (Prometheus, Grafana & Structured Logging)

### 4.1 Metrics (`infrastructure/monitoring/`)
Prometheus ([prometheus.yml](file:///home/dau/code/blockchain/hau-cex/infrastructure/monitoring/prometheus/prometheus.yml)) thu thập mỗi **5 giây** từ hai nguồn:

- **Backend API (`GET /api/v1/metrics`)** ([metrics.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/metrics/metrics.service.ts)):
  - Process gauges: `hau_cex_api_uptime_seconds`, `hau_cex_api_process_rss_bytes`, `hau_cex_api_nodejs_heap_used_bytes`.
  - HTTP traffic & latency: `hau_cex_api_http_requests_total`, `hau_cex_api_http_duration_ms` (buckets `[5, 15, 50, 100, 250, 500, 1000, +Inf]`), `hau_cex_api_route_requests_total`, `hau_cex_api_route_errors_total`, `hau_cex_api_route_duration_ms_sum`.
  - **Bảo vệ bùng nổ Cardinality (`MAX_TRACKED_ROUTES = 200`)**: Mọi UUID trong đường dẫn được chuẩn hóa thành `:id`, bỏ query string, và nếu số route vượt quá `200` sẽ gộp về nhãn `route="OTHER"` để tránh tràn RAM của Prometheus.
- **Go Matching Engine (`GET /metrics` trên cổng `9100`)** (`internal/metrics/metrics.go`):
  - Counters: `hau_cex_engine_commands_total`, `hau_cex_engine_trades_total`, `hau_cex_engine_orders_rejected_total`, `hau_cex_engine_snapshots_saved_total`, `hau_cex_engine_snapshot_replayed_commands`.
  - Gauges: `hau_cex_engine_active_pairs`, `hau_cex_engine_resting_orders`.
  - Histogram: `hau_cex_engine_command_duration_us` (buckets `50µs` đến `5000µs`).

Dashboard Grafana `HAU-CEX Overview` (`hau-cex-overview.json`) hiển thị sẵn 8 biểu đồ (tốc độ request, p50/p95/p99 latency API & Engine, tỷ lệ lỗi 4xx/5xx, top 8 route, RAM RSS/Heap, thông lượng khớp lệnh và độ sâu OrderBook/Snapshots).

### 4.2 Structured Logging & Truy vết Request
- [request-context.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/logging/request-context.ts): Tự động gắn `requestId` (`X-Request-Id`) vào `AsyncLocalStorage` trên mỗi HTTP request và ghi access log khi kết thúc phản hồi.
- [structured-logger.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/logging/structured-logger.service.ts): Hỗ trợ 2 định dạng qua `LOG_FORMAT`: `json` (một dòng JSON gồm `service: 'api' | 'worker'`, `level`, `requestId`, `context`, `message` để dễ đẩy vào Loki/ELK) và `pretty` (kèm `[req:<8 ký tự đầu>]` cho môi trường dev).

---

## 5. Bộ Scripts Vận hành (`scripts/`)

| Lệnh / Script | Mục đích & Cơ chế hoạt động |
| :--- | :--- |
| `scripts/reset-demo.sh [--skip-redis]` | Tạm dừng `matching-engine` & `backend-worker`, chạy `prisma migrate deploy` + `seed.ts`, xóa toàn bộ Redis streams/snapshots/orderbook cache/rate-limit/seq, rồi khởi động lại worker & engine. |
| `pnpm bot:setup` (`setup-bots-and-market.ts`) | Khởi tạo `mm-bot@haucex.com` & `taker-bot@haucex.com`, cấp vốn (`200 BTC / 10M USDT` cho bot, `50 BTC / 1M USDT` cho Alice/Bob), xóa dữ liệu giao dịch cũ, reset sequence về `0`, đưa cặp về `RECOVERING` và xóa cache Redis. |
| `pnpm bot` (`trading-bot.ts`) | **MM Bot** duy trì sổ lệnh `LIMIT + POST_ONLY` 5 bậc giá mỗi bên (chỉ hủy toàn bộ để rải lại khi giá biến động quá `0.05%` `DRIFT_REBALANCE_THRESHOLD` hoặc số lệnh dư ngưỡng). **Taker Bot** liên tục đẩy lệnh `LIMIT + IOC` hướng theo giá tham chiếu từ Binance → Coinbase → Kraken → OKX (fallback đi bộ ngẫu nhiên nếu mất mạng). Cấu hình qua `BOT_TAKER_INTERVAL_MS`, `BOT_TAKER_CONCURRENCY`, `BOT_MM_INTERVAL_MS`. |
| `pnpm bot:clean` (`clean-bot-orders.ts`) | Hủy toàn bộ lệnh đang mở của 2 tài khoản bot qua `DELETE /orders`. |
| `scripts/reconcile.ts [--skip-chain]` | Kiểm toán tự động 100% số dư ví ↔ sổ cái `LedgerEntry` ↔ tổng cung nội bộ ↔ số dư thực trên `ExchangeVault.sol`. |
| `scripts/update-asset-contracts.ts` | Cập nhật `Asset.contractAddress` trong DB từ `contracts/deployments/<network>.json` hoặc tham số CLI. |
| `scripts/benchmark-load.ts` (`pnpm bench:load`) | Công cụ load-test HTTP không phụ thuộc ngoài đo RPS và phân vị p50/p95/p99. |
