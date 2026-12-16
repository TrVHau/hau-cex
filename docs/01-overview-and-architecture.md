# 01. Tổng quan & Kiến trúc Hệ thống

Tài liệu này trình bày toàn cảnh hệ thống **HAU-CEX**, các nguyên tắc bất biến cốt lõi, cấu trúc monorepo hiện tại và lý do đằng sau từng lựa chọn kiến trúc.

---

## 1. Mục tiêu và Phạm vi của HAU-CEX

**HAU-CEX** là nền tảng mô phỏng đầy đủ quy trình vận hành của một sàn giao dịch tiền mã hóa tập trung (**Centralized Spot Exchange — CEX**) theo chuẩn production-grade. Khác với các bản prototype chỉ xử lý CRUD trên một DB duy nhất, HAU-CEX tách biệt rõ ràng ba miền trách nhiệm:

1. **Miền Kế toán & Lưu trữ Trạng thái (System of Record — PostgreSQL + NestJS)**: Nơi quản lý danh tính, khóa/mở khóa tài sản ký quỹ, ghi bút toán sổ cái kép (`LedgerEntry`), tính phí và thanh toán giao dịch.
2. **Miền Khớp lệnh Hiệu năng cao (Deterministic Matching Engine — Go 1.24)**: Xử lý sổ lệnh hoàn toàn trong bộ nhớ (in-memory) theo mô hình đơn luồng trên từng cặp giao dịch để đạt độ trễ cỡ micro-giây và tính tất định tuyệt đối.
3. **Miền Lưu ký On-Chain (EVM Smart Contracts — Solidity 0.8.28 + Custody Workers)**: Tiếp nhận nạp token ERC-20 từ người dùng qua `ExchangeVault.sol`, xử lý confirmation & shallow reorg, và thực thi rút tiền on-chain qua relayer bảo vệ bằng distributed lock.

---

## 2. Triết lý & Nguyên tắc Bất biến (Core Principles)

Toàn bộ mã nguồn Backend, Go Engine và Smart Contract được xây dựng quanh các nguyên tắc bảo toàn tiền tệ sau:

| Nguyên tắc | Ý nghĩa triển khai thực tế trong mã nguồn | Lý do bắt buộc |
| :--- | :--- | :--- |
| **PostgreSQL là Source of Truth tài sản** | Số dư ví (`wallets`), lệnh (`orders`) và giao dịch (`trades`) chỉ được coi là xác nhận sau khi commit trên PostgreSQL. OrderBook trong Go Engine có thể tái dựng lại từ Snapshot + Outbox/Redis Stream. | Engine in-memory có thể khởi động lại; chỉ có ACID transaction trên RDBMS mới bảo đảm tiền không tự sinh ra hoặc biến mất. |
| **Kế toán Sổ cái kép (Double-Entry Ledger)** | Mọi thay đổi ở `availableBalance` hoặc `lockedBalance` bắt buộc đi qua `WalletBalanceService` và sinh bản ghi trong `ledger_entries` kèm `beforeBalance`, `afterBalance`, `operationId`. | Cho phép truy vết 100% lịch sử biến động số dư và kiểm chứng lại tổng tài sản qua `scripts/reconcile.ts`. |
| **Tuyệt đối không dùng Float cho tiền tệ** | Go dùng `fixed.Decimal` (`*big.Int` tỷ lệ `10^18`); Backend dùng `Prisma.Decimal` (`Decimal(38,18)`); Frontend dùng `decimal.js`; Solidity dùng `uint256` nguyên thủy. | Dấu phẩy động IEEE-754 gây sai số làm tròn tích lũy (ví dụ `0.1 + 0.2 !== 0.3`), dẫn tới lệch sổ cái khi khớp hàng triệu lệnh. |
| **Thứ tự khóa & Chống Deadlock** | Mọi transaction chạm nhiều ví hoặc nhiều lệnh (như `TradeSettlementService`, `WalletTransfersService`) đều khóa dòng `SELECT ... FOR UPDATE` theo **thứ tự UUID tăng dần (`ORDER BY id ASC`)**. | Khi 2 giao dịch chéo (ví dụ A↔B và B↔A) chạy đồng thời, khóa cùng chiều tăng dần loại bỏ hoàn toàn vòng chờ deadlock. |
| **Idempotency ở mọi ranh giới** | API đặt lệnh bắt buộc header `Idempotency-Key` kèm SHA-256 hash payload; Consumer kiểm tra bảng `processed_events` (`consumerName + messageId`); Trade kiểm tra `engineMatchId` và `(tradingPairId, sequence)`; Vault kiểm tra `usedDepositKeys` & `processedWithdrawals`. | Mạng và hàng đợi luôn có khả năng retry/at-least-once delivery; idempotency giúp xử lý trùng lặp trở thành thao tác an toàn tuyệt đối. |
| **Phát sự kiện Real-time sau Commit (Post-Commit)** | WebSocket, Webhook và Email chỉ đọc sự kiện từ `outbox_events` / Redis Stream sau khi PostgreSQL transaction đã commit thành công. | Ngăn UI hoặc Webhook nhận thông báo "đã khớp/đã nạp" của một giao dịch mà sau đó DB transaction lại bị rollback. |
| **Cô lập kênh Private Real-time** | Gateway `/ws` xác thực JWT trước khi cho phép `user.subscribe` và từ chối nếu `data.userId !== authUser.userId`. | Đảm bảo không ai có thể nghe trộm trạng thái lệnh, số dư ví hay nạp/rút của người dùng khác. |

---

## 3. Kiến trúc Tổng thể

```mermaid
flowchart TB
    subgraph ClientLayer ["Tầng Khách hàng & Tương tác"]
        WebUI["Web Terminal<br/>React 19 + Vite 8 + Ethers v6"]
        BotClient["Bot / API Clients<br/>JWT hoặc X-API-KEY"]
        MetaMask["MetaMask Wallet<br/>ERC-20 Approve & Deposit"]
    end

    subgraph ApiGateway ["Tầng Giao tiếp API & WebSocket"]
        Nginx["Nginx Reverse Proxy<br/>/api/ & /socket.io/"]
        NestApi["NestJS API Process (main-api.ts)<br/>REST /api/v1 · Swagger /api/docs · WS /ws"]
    end

    subgraph DataPlane ["Tầng Lưu trữ & Truyền thông Nội bộ"]
        Postgres[("PostgreSQL 17<br/>21 Tables · 11 CHECKs · Ledger")]
        Redis[("Redis 7 AOF<br/>Streams · Cache · RateLimit · Locks · Adapter")]
    end

    subgraph AsyncLayer ["Tầng Xử lý Bất đồng bộ & Khớp lệnh"]
        NestWorker["NestJS Worker Process (main-worker.ts)<br/>OutboxPoller · EngineConsumer · BlockchainWorkers"]
        GoEngine["Go Matching Engine<br/>Single-Writer Goroutine per Pair + Snapshotter"]
    end

    subgraph ChainLayer ["Tầng Blockchain EVM"]
        Vault["ExchangeVault.sol · TokenFaucet.sol · MockERC20.sol<br/>(Hardhat 31337 / Sepolia 11155111 / BSC Testnet 97)"]
    end

    WebUI --> Nginx
    BotClient --> NestApi
    Nginx --> NestApi
    MetaMask -->|deposit / claim| Vault

    NestApi -->|SQL Tx + Outbox| Postgres
    NestApi -->|RateLimit / Orderbook Cache / Session / PubSub| Redis

    NestWorker <-->|Poll Outbox & Settle Tx| Postgres
    NestWorker -->|XADD commands & market events| Redis
    Redis <-->|stream:engine:commands / events / dlq| GoEngine
    Vault <-->|RPC getLogs & Relayer withdraw| NestWorker
```

---

## 4. Tách biệt hai tiến trình Backend: `main-api` vs `main-worker`

Thay vì gộp chung API và các vòng lặp nền trong một process NestJS duy nhất, HAU-CEX tách làm 2 entrypoint độc lập dùng chung codebase `@hau-cex/backend`:

| Tiến trình | Entrypoint & Module | Thành phần chạy bên trong | Lý do tách biệt |
| :--- | :--- | :--- | :--- |
| **Backend API** | `src/main-api.ts` → `AppModule` | 21 REST Controllers, `RedisRateLimitGuard`, `MarketGateway` (`/ws` + `RedisIoAdapter`), `MarketEventsConsumerService`, `MetricsService`, Swagger | Chuyên trách phục vụ request độ trễ thấp và duy trì kết nối WebSocket. Có thể scale ngang nhiều replica đằng sau load balancer nhờ `RedisIoAdapter`. |
| **Backend Worker** | `src/main-worker.ts` → `WorkerModule` | `OutboxPollerService`, `OpenMarketBootstrapService`, `EngineEventConsumerService`, `BlockchainListenerWorker`, `BlockchainDepositConsumer`, `DepositConfirmationWorker`, `WithdrawalExecutorWorker`, `NotificationDispatcherConsumer` | Chạy các vòng lặp polling/stream dài hơi. Khi worker xử lý nặng (settlement batch hoặc quét log blockchain), event loop của API không bị block. |

> [!NOTE]
> `MarketEventsConsumerService` chạy trong `MarketModule` của `AppModule` (`main-api.ts`), đọc `stream:market:events` bằng Consumer Group `market-websocket-fanout-v1` (mỗi instance API có consumer riêng hoặc đọc qua Redis Adapter) để đẩy trực tiếp sự kiện tới `MarketGateway`. Trong khi đó `NotificationDispatcherConsumer` chạy trong `WorkerModule` (`main-worker.ts`) bằng Consumer Group riêng `notification-dispatcher-v1` trên cùng stream để gửi Webhook và Email.

---

## 5. Cấu trúc Monorepo

| Thư mục / Gói | Vai trò | Công nghệ chính |
| :--- | :--- | :--- |
| `apps/backend` | REST API, WebSocket Gateway, Settlement Workers, Blockchain Custody, Prisma Schema | NestJS 11, TypeScript, Prisma 7 (`@prisma/adapter-pg`), `ioredis`, `ethers` v6 |
| `apps/web` | Giao diện Web Trading, Wallet Web3, Orders/Trades/Ledger, Profile/2FA/API Key, Admin Portal | React 19, Vite 8 (Rolldown), Tailwind v4, TanStack Query 5, `lightweight-charts` 5, `decimal.js`, `ethers` 6, `socket.io-client` |
| `services/matching-engine` | Sổ lệnh in-memory hiệu năng cao, khớp lệnh, Trailing Stop/OCO/Amend, Snapshot & Metrics | Go 1.24, `go-redis/v9`, `google/uuid`, `prometheus/client_golang` |
| `contracts` | Smart Contracts lưu ký nạp/rút, Faucet token test và bài test reorg | Solidity `0.8.28`, Hardhat 3, OpenZeppelin `^5.6.1`, `ethers` |
| `packages/shared-types` | Định nghĩa DTO và Enum dùng chung cho Backend và Frontend (dual CJS + ESM build) | TypeScript (`@hau-cex/shared-types`) |
| `infrastructure/monitoring` | Cấu hình scrape Prometheus và provisioning Dashboard Grafana | Prometheus v3.2.1, Grafana 11.6.0 |
| `scripts` | Công cụ vận hành, đối soát sổ cái, bot thanh khoản, benchmark tải và check testnet | TypeScript (`tsx`), Bash |
| `tests/load` | Kịch bản kiểm thử chịu tải API giao dịch & thị trường | k6 |

---

## 6. Lý do Đằng sau Các Quyết định Kiến trúc Trọng tâm

### 6.1 Vì sao viết Matching Engine bằng Go thay vì gộp trong Node.js (NestJS)?
- **Đơn luồng trên từng cặp (Single-Writer Goroutine per Pair)**: `PairEngine` chạy tuần tự từng lệnh trong bộ nhớ cho một cặp giao dịch cụ thể mà không cần mutex tranh chấp bộ nhớ hay round-trip khóa DB cho từng bước khớp lệnh.
- **Độ trễ thấp & Dự đoán được**: Cấu trúc `PriceHeap` + FIFO `container/list` + `map[string]*list.Element` cho phép khớp lệnh, hủy lệnh `O(1)` và giảm số lượng `ReduceOrderQuantity` tại chỗ mà không bị pause bất ngờ bởi các tác vụ HTTP/DB I/O của NestJS.
- **Tách lỗi rõ ràng (Fault Isolation)**: Nếu API server cần restart hoặc cập nhật, Go Engine vẫn giữ nguyên trạng thái OrderBook; khi Engine khởi động lại, trạng thái được khôi phục từ `engine:snapshot:v1` + replay `stream:engine:commands`.

### 6.2 Vì sao chọn PostgreSQL + Redis Streams thay vì Kafka?
- **PostgreSQL 17 làm Outbox + Sổ cái**: Tận dụng tính nguyên tử của cùng một local transaction — lệnh đặt (`Order`), bút toán khóa tiền (`LedgerEntry`) và bản ghi thông điệp gửi engine (`OutboxEvent`) **hoặc cùng thành công, hoặc cùng rollback**. Không cần 2-Phase Commit phân tán.
- **Redis Streams (`stream:engine:*`, `stream:market:*`, `stream:blockchain:*`)**: Cung cấp Consumer Groups (`XREADGROUP`), danh sách tin nhắn chưa xử lý (`PEL` + `XAUTOCLAIM`), thứ tự tuần tự và thông lượng hàng chục nghìn thông điệp/giây với chỉ 1 hạ tầng Redis sẵn dùng chung cho Cache, Rate Limit, Distributed Lock và Socket.IO Adapter.

### 6.3 Vì sao dùng `@hau-cex/shared-types` dạng `as const` objects thay vì Prisma Client cho Frontend?
- Backend sử dụng `@prisma/client` sinh ra từ PostgreSQL cho runtime Node.js, nhưng bundle trình duyệt không thể import runtime của Prisma.
- `packages/shared-types` định nghĩa enum bằng pattern `export const OrderType = { ... } as const` và build song song 2 bản **CommonJS** (cho NestJS/Jest) và **ESM** (cho Vite/React + `node --test`), đảm bảo hợp đồng dữ liệu khớp 100% ở cả API và UI.

### 6.4 Vì sao Backend nạp/rút dùng mô hình Intent (`accountReference`) thay vì sinh ví HD riêng cho từng User?
- Tạo ví deposit riêng lẻ cho hàng nghìn user đòi hỏi phải **sweep** (gom token + nạp ETH gas lẻ vào từng địa chỉ con), rất tốn kém và phức tạp ở tầng gas/relayer.
- Với `ExchangeVault.sol` và `accountReference` (`bytes32`), **mọi người dùng nạp trực tiếp vào 1 Smart Contract Vault duy nhất**, đính kèm mã định danh của phiên nạp (`Deposited(accountReference, depositor, token, amount)`). Tiền lập tức tập trung tại Vault để phục vụ lệnh rút ngay lập tức, không tốn chi phí sweep.
