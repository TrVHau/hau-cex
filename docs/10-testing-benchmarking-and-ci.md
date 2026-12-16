# 10. Kiểm thử, Benchmark & CI/CD

Chất lượng và tính đúng đắn của HAU-CEX được bảo chứng qua **4 tầng kiểm thử tự động**, bộ công cụ **Benchmark chịu tải**, và quy trình **GitHub Actions CI** tự động kiểm tra lại sổ cái sau mỗi đợt chạy E2E.

---

## 1. Chiến lược Kiểm thử 4 Tầng

### 1.1 Tầng 1: Go Matching Engine (`services/matching-engine/`)
Chạy bằng `pnpm test:engine` hoặc `go test -race -v ./...`:
- **`internal/fixed/decimal_test.go`**: Kiểm tra phép cộng, trừ, nhân `10^18`, chia làm tròn xuống, chuẩn hóa `QuantizeFloor`, cắt số thập phân quá 18 chữ số và serialize JSON dạng string.
- **`internal/matching/matcher_test.go`**: Kiểm tra Price-Time Priority, FIFO cùng mức giá, Self-Trade Prevention (`CANCEL_MAKER`), bảo vệ `TestMarketBuyStopsBeforeStpWhenBudgetExhausted` (dừng khớp trước khi hủy oan lệnh của chính mình khi cạn ngân sách), `FOK` kiểm tra thanh khoản + ngân sách trước khi sửa OrderBook, và `POST_ONLY`.
- **`internal/pair/engine_test.go` & `engine_p4_test.go`**: Kiểm tra vòng đời trạng thái `RECOVERING`/`READY`/`SUSPENDED`/`FAILED`, chặn `OpenMarket`/`SuspendMarket` khi ở `StateFailed`, dây chuyền `STOP_LIMIT`, kích hoạt đỉnh/đáy và callback `TRAILING_STOP`, cặp lệnh `OCO` + chuyển giao `OCO_STOP_TRIGGERED`, `AmendOrder` (giữ FIFO khi giảm khối lượng, kiểm tra `POST_ONLY` trước khi rút lệnh cũ).
- **`internal/transport/redis_customer_test.go`**: Kiểm tra lưu và khôi phục `engine:snapshot:v1`, lọc bỏ tin nhắn trùng từ PEL khi delta replay `XRANGE`, cô lập `COMMAND_SEQUENCE_GAP` vào `stream:engine:commands:dlq` kèm phát lệnh bù từ chối để không khóa tiền DB, và không ACK mù khi lỗi.
- **`internal/metrics/metrics_test.go`**: Kiểm tra bộ đếm và histogram độ trễ micro-giây Prometheus.

### 1.2 Tầng 2: Smart Contracts Solidity (`contracts/`)
Chạy bằng `pnpm contracts:test` (Hardhat 3 + Mocha `tsx/esm`):
- **`ExchangeVault.test.ts`**: Kiểm tra nạp `deposit()` và sự kiện `Deposited`, 2 người dùng khác nhau dùng cùng `accountReference` không chặn nhau nhưng cùng một người dùng lại bị từ chối `DepositReferenceAlreadyUsed`, từ chối ETH gốc, kiểm tra `withdraw()` phân quyền `RELAYER_ROLE` và chống lặp `WithdrawalAlreadyProcessed`, kiểm tra `recoverERC20` cấm rút token đang hỗ trợ (`CannotRecoverSupportedToken`).
- **`TokenFaucet.test.ts`**: Kiểm tra cấp token test và cooldown 24 giờ (`increaseTime(86_400n)`) độc lập theo từng user/token.
- **`MockERC20.test.ts`**: Kiểm tra quyền `MINTER_ROLE` tách biệt với `DEFAULT_ADMIN_ROLE`.
- **`ReorgSimulation.test.ts`**: Giả lập trực tiếp phân nhánh chuỗi blockchain bằng `evm_snapshot` và `evm_revert`: chứng minh `usedDepositKeys` và số dư Vault quay về trạng thái trước nhánh mồ côi (orphaned fork) và chỉ có log `Deposited` trên nhánh chính mới được giữ lại.

### 1.3 Tầng 3: Backend Unit/Integration Tests & E2E Tests (`apps/backend/`)

#### Bộ Unit & Integration Specs (21 tệp `*.spec.ts`, chạy bằng `pnpm test:backend`)
- **Guards, Logging & Swagger**: `security-guards.spec.ts` (`JwtOrApiKeyGuard`, `RedisRateLimitGuard`), `structured-logger.spec.ts`, `swagger-coverage.spec.ts` (đảm bảo toàn bộ 21 Controller gắn `@ApiTags` và sinh OpenAPI spec không lỗi).
- **Auth & Security**: `auth-security.spec.ts` (password policy, `SessionSecurityService`, `Auth2faService` chống replay, `MarketGateway` chống nghe trộm room user khác), `totp.helper.spec.ts` (AES-256-GCM + TOTP).
- **Orders & Engine Events**: `order-placement.service.spec.ts`, `order-amend.service.spec.ts`, `order-cancel.service.spec.ts`, `order-oco-trailing.spec.ts`, `trade-settlement.service.spec.ts`, `order-lifecycle-handler.spec.ts`, `order-amend-handler.spec.ts`.
- **Market, Admin & Notifications**: `market-events-consumer.spec.ts`, `market-klines.service.spec.ts`, `admin-assets-markets.spec.ts`, `admin-withdrawals-treasury.spec.ts`, `notifications.spec.ts` (kiểm thử SSRF IP/DNS + HMAC-SHA256 + lọc email), `metrics.service.spec.ts`.
- **Custody Workers & Relayer**: `withdrawal-relayer.service.spec.ts` (mutex + nonce lock + không hoàn tiền sau broadcast + `WITHDRAWAL_FEE`), `blockchain-deposit.consumer.spec.ts` (PEL drain, reorg demotion, `queryLogsChunked`), `blockchain-listener.worker.spec.ts` (cursor per-chainId, hết hạn theo `block.timestamp`).

#### Bộ E2E Full-Stack Tests (`apps/backend/test/`, chạy bằng `pnpm test:e2e:backend`)
Chạy tuần tự (`--runInBand`) giao tiếp qua stack thật (NestJS API + Worker + Go Matching Engine + PostgreSQL + Redis):
- **`app.e2e-spec.ts`**: Smoke test `GET /api/v1`.
- **`trading.e2e-spec.ts` (`E2E-01` → `E2E-08` + Health)**: Lệnh chưa khớp lên sổ, khớp toàn phần + phí Maker/Taker vào Treasury, khớp một phần, ưu tiên giá và ưu tiên FIFO, hủy lệnh + `ORDER_UNLOCK`, chống trùng lặp `ProcessedEvent`, tạm ngưng & mở lại thị trường qua Admin.
- **`p3-features.e2e-spec.ts` (`P3-E2E-01` → `P3-E2E-07`)**: `MARKET BUY` theo `quoteAmount` mở khóa dust & `MARKET SELL`, Self-Trade Prevention + Cancel All, `POST_ONLY`/`FOK`/`IOC`, `PATCH /orders/:orderId` + hoàn cọc khi từ chối `POST_ONLY`, dây chuyền `STOP_LIMIT`, Private WebSocket `/ws` `user.subscribe`, và Admin Asset/Market CRUD + `AdminAuditLog` + `/api/docs-json`.
- **`p4-7.e2e-spec.ts` (`P4-E2E-01` → `P4-E2E-03`)**: `OCO` (single-pool lock, hủy chéo, limit khớp hết hủy stop, stop kích hoạt hủy limit + chuyển khóa), `TRAILING_STOP` (activation price, trượt đỉnh, trigger), và luồng Webhook hoàn chỉnh (tạo secret `whsec_*`, dựng HTTP server nhận sự kiện thật và kiểm chứng chữ ký HMAC-SHA256).

### 1.4 Tầng 4: Web Frontend Unit Tests (`apps/web/test/`)
Chạy không cần trình duyệt bằng Node native test runner (`pnpm --filter @hau-cex/web test` → `node --test test/*.test.ts`):
- `auth-token.test.ts`: Phân tích thời hạn JWT, ngưỡng làm mới trước 30 giây, và single-flight deduplication khi gọi refresh đồng thời.
- `deposit-address-guard.test.ts`: Kiểm tra `isSameEvmAddress` không phân biệt hoa thường và từ chối địa chỉ sai lệch.
- `realtime-order-helpers.test.ts`: Kiểm tra `applyOrderUpdatedEvent`, `computeBuyOcoRefPrice`, `estimateBuyTotal`/`estimateSellTotal`, `floorToStep`, và `buildOrderSubmissionPayload`.

---

## 2. Benchmark & Kiểm thử Chịu tải

- **Go Matching Engine Microbenchmark (`pnpm bench:engine`)**: Chạy `go test -run=^$ -bench=. -benchmem ./internal/pair` trên [engine_bench_test.go](file:///home/dau/code/blockchain/hau-cex/services/matching-engine/internal/pair/engine_bench_test.go) để đo tốc độ khớp lệnh thuần trong bộ nhớ và lượng cấp phát RAM.
- **Node HTTP Load Benchmark ([scripts/benchmark-load.ts](file:///home/dau/code/blockchain/hau-cex/scripts/benchmark-load.ts))**:
  ```bash
  pnpm bench:load -- --mode=mixed --vus=6 --duration=15
  ```
  Hỗ trợ `read | trade | mixed`, thực hiện chu trình đặt `POST_ONLY` → đọc lệnh đang mở → hủy lệnh, thống kê RPS, độ trễ p50/p95/p99/max và phân bố HTTP status code.
- **k6 Load Test ([tests/load/k6-spot-load.js](file:///home/dau/code/blockchain/hau-cex/tests/load/k6-spot-load.js))**: Kịch bản tải hai luồng (`public_market_reads` và `spot_trading_cycle` + `teardown` dọn lệnh) kèm ngưỡng kiểm soát SLA mặc định (`http_req_failed rate < 1%` và `p(95) < 100ms` cho đường đọc thị trường công khai).

---

## 3. Pipeline CI/CD Tự động (`.github/workflows/ci.yml`)

Kích hoạt tự động trên mọi push hoặc Pull Request vào nhánh `main` và `dev-modules` với **5 Jobs**:

```mermaid
flowchart LR
    J1["1. matching-engine<br/>go vet · test -race · build"] --> J5["5. e2e<br/>Postgres 17 + Redis 7 Service Containers<br/>Khởi chạy Engine + Worker<br/>Chạy toàn bộ Jest E2E<br/>Chạy scripts/reconcile.ts --skip-chain"]
    J3["3. backend<br/>shared-types · prisma generate · build · lint · unit tests"] --> J5
    J2["2. contracts<br/>hardhat compile · contracts:test"]
    J4["4. web<br/>shared-types · node --test · build · lint"]
```

- **Điểm nhấn của Job `e2e`**: Sau khi toàn bộ các test case giao dịch E2E hoàn tất, CI luôn chạy **`tsx ../../scripts/reconcile.ts --skip-chain`** như một chốt kiểm soát cuối cùng — nếu bất kỳ ví nào lệch khỏi tổng bút toán `LedgerEntry` dù chỉ `> 0.000001`, pipeline sẽ đánh dấu **thất bại (FAIL)**.
