# 04. Truyền thông Nội bộ & Xử lý Đồng thời

HAU-CEX không gọi HTTP/gRPC đồng bộ từ API tới Matching Engine trong lúc đặt lệnh để tránh thắt nút cổ chai và hỏng tính nhất quán khi mạng chập chờn. Thay vào đó, hệ thống sử dụng chuỗi đường ống bất đồng bộ đảm bảo **At-Least-Once Delivery + Idempotent Processing**.

---

## 1. Luồng Đường ống Sự kiện Toàn hệ thống

```mermaid
flowchart LR
    API["API Service"] -->|"1. ACID Tx: Order + Wallet Lock + OutboxEvent"| PG[("PostgreSQL<br/>outbox_events")]
    PG -->|"2. SKIP LOCKED Poll (100ms)"| Poller["OutboxPollerService"]
    Poller -->|"3. XADD"| CmdStream["stream:engine:commands"]
    CmdStream -->|"4. XREADGROUP (engine-1)"| Engine["Go Matching Engine"]
    Engine -->|"5a. Gap -> Quarantine"| DLQ["stream:engine:commands:dlq"]
    Engine -->|"5b. Pipeline XADD"| EvtStream["stream:engine:events"]
    EvtStream -->|"6. XREADGROUP (backend-engine-events-v1)"| EngineConsumer["EngineEventConsumerService"]
    EngineConsumer -->|"7. Settle Tx + processed_events"| PG
    EngineConsumer -->|"8. Post-commit Cache + XADD"| MktStream["stream:market:events"]
    Poller -->|"Wallet/Deposit/Withdrawal Outbox"| MktStream
    MktStream -->|"9a. Group: market-websocket-fanout-v1"| WsConsumer["MarketEventsConsumerService (API)"]
    MktStream -->|"9b. Group: notification-dispatcher-v1"| NotifConsumer["NotificationDispatcherConsumer (Worker)"]
```

---

## 2. Transactional Outbox Pattern (`OutboxPollerService`)

### 2.1 Tại sao không ghi thẳng vào Redis trong API đặt lệnh?
Nếu `OrderPlacementService` thực hiện `COMMIT` PostgreSQL rồi mới gọi `redis.xadd()`:
- Trường hợp 1: DB commit xong nhưng tiến trình sập trước khi gọi `xadd` → lệnh nằm mãi ở `PENDING`, tiền bị khóa vĩnh viễn.
- Trường hợp 2: Gọi `xadd` trước khi DB commit, sau đó DB rollback → Matching Engine khớp một lệnh không tồn tại trong DB!

Với **Transactional Outbox** ([engine-outbox.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/engine-outbox.helper.ts), [private-event.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/private-event.helper.ts)), mọi sự kiện (`OpenMarket`, `SuspendMarket`, `PlaceOrder`, `PlaceOco`, `CancelOrder`, `AmendOrder`, `OrderUpdated`, `WalletUpdated`, `DepositUpdated`, `WithdrawalUpdated`) được ghi vào bảng `outbox_events` **trong cùng PostgreSQL transaction** với thao tác nghiệp vụ.

### 2.2 Cơ chế quét an toàn của `OutboxPollerService`
File: [outbox-poller.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/outbox/outbox-poller.service.ts)

1. **Chu kỳ Polling thông minh (`PollingLoop`)**: Chu kỳ nghỉ `100ms` khi rỗi, nhưng bật `immediateOnWork: true` — hễ lô trước có bản ghi thì quay vòng quét tiếp ngay lập tức (`0ms` wait).
2. **Thuê lô (Lease) không tranh chấp (`FOR UPDATE SKIP LOCKED`)**:
   - Mở transaction ngắn chỉ để lấy tối đa **50 bản ghi** `PENDING` sắp xếp theo `ORDER BY command_sequence ASC NULLS LAST, created_at ASC`.
   - Cấp phát **lease 30 giây** (`SET next_retry_at = NOW() + INTERVAL '30 seconds'`) rồi **đóng transaction ngay** trước khi gọi mạng tới Redis. Nếu worker bị kill giữa lúc gọi Redis, các worker khác sẽ tự động nhặt lại sau 30 giây.
3. **Giữ đúng thứ tự Partition khi Redis lỗi (`failedPartitions`)**:
   - Trong một batch 50 dòng, nếu bản ghi có `partition_key` (ví dụ `tradingPairId`) của `cmdSeq = 10` bị lỗi khi gọi `redis.xadd()`, Poller thêm `tradingPairId` đó vào tập `failedPartitions`.
   - Mọi bản ghi phía sau cùng `partition_key` trong batch (ví dụ `cmdSeq = 11, 12`) sẽ bị hoãn lại `next_retry_at = NOW() + 2s` thay vì đẩy lên trước, giúp tránh gây `COMMAND_SEQUENCE_GAP` trong Go Engine!
4. **Atomic SQL Exponential Backoff (Chống race nhiều Poller)**:
   - Khi publish lỗi, câu lệnh SQL tự tính thời gian retry theo `retry_count` hiện tại trong DB:
     `LEAST(POWER(2, retry_count + 1), 32) * INTERVAL '1 second'` (`2s, 4s, 8s, 16s, 32s`).
   - Nếu `retry_count + 1 >= 5`, bản ghi chuyển sang trạng thái `FAILED` và lưu nguyên nhân vào `last_error` để tránh làm tắc mãi batch quét.

---

## 3. Phân luồng Công bằng & Thứ tự Lệnh (`sequence.helper.ts`)

- Mỗi cặp giao dịch có bộ đếm `cmd_seq_<pairId>` riêng.
- Hàm `nextCommandSequence(tx, tradingPairId)` lấy khóa tư vấn cấp transaction `pg_advisory_xact_lock(hashtext('cmd_seq_' || tradingPairId))` trước khi gọi `nextval()`.
- **Tác dụng kép**:
  - Các giao dịch thuộc **cùng một cặp** được xếp hàng ghi vào `outbox_events` theo đúng thứ tự tuần tự từ nhỏ đến lớn của `command_sequence`, khớp hoàn toàn với thứ tự commit DB.
  - Các giao dịch thuộc **những cặp khác nhau** (ví dụ `BTC_USDT` vs `ETH_USDT`) dùng khóa hash khác nhau nên vẫn chạy song song hoàn toàn.

---

## 4. Redis Streams & `ManagedStreamConsumer`

Tất cả các Consumer phía Backend dùng chung lớp chuẩn hóa [ManagedStreamConsumer](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/redis-stream.helper.ts#L325-L363) với 4 cơ chế bảo vệ chống kẹt và mất tin nhắn:

| Stream | Consumer Group | Consumer & Tiến trình | Tham số vận hành |
| :--- | :--- | :--- | :--- |
| `stream:engine:commands` | `matching-engine-v1` | `engine-1` (Go Engine) | Đọc đơn luồng theo cặp; DLQ `stream:engine:commands:dlq` |
| `stream:engine:events` | `backend-engine-events-v1` | `backend-<host>-<pid>` (`WorkerModule`) | `pending: 10`, `batch: 10`, `block: 200ms`, `drainFullPelOnReclaim: true` |
| `stream:market:events` | `market-websocket-fanout-v1` | `api-fanout-<host>-<pid>` (`AppModule`) | `pending: 50`, `batch: 20`, `block: 200ms`, `drainFullPelOnReclaim: false` |
| `stream:market:events` | `notification-dispatcher-v1` | `notif-<host>-<pid>` (`WorkerModule`) | Group độc lập phục vụ Webhook & Email |
| `stream:blockchain:events` | `blockchain-deposit-v1` | `deposit-consumer-<host>-<pid>` (`WorkerModule`) | `pending: 10`, `batch: 10`, `block: 2000ms`, `reclaimEveryTicks: 15`, `drainFullPelOnReclaim: true` |

### Các kỹ thuật bảo vệ trong `runRedisStreamConsumer`:
1. **Dedicated Blocking Connection (`getBlockingStreamClient`)**:
   - Lệnh `XREADGROUP ... BLOCK` chiếm kết nối Redis trong suốt thời gian chờ. Consumer gọi `.duplicate()` trên ioredis để tách kết nối đọc riêng khỏi singleton `REDIS_CLIENT`, ngăn không làm treo lệnh `GET`/`SET`/`XADD` của toàn hệ thống.
2. **Thu hồi tin nhắn treo bằng `XAUTOCLAIM` + Khởi động Drain PEL**:
   - Ngay khi khởi động và định kỳ mỗi `reclaimEveryTicks` vòng lặp (`50` hoặc `15` ticks), consumer gọi `XAUTOCLAIM` (`minIdleMs = 30_000`) để thu hồi các tin nhắn thuộc consumer cũ bị crash chưa ACK, sau đó đọc sạch danh sách pending (`'0'`) trước khi đọc tin mới (`'>'`).
   - Khi bật `drainFullPelOnReclaim: true`, vòng lặp pending phát hiện điểm dừng (`stalled`: danh sách ID trả về y hệt lần trước) để không lặp vô hạn nếu một tin nhắn liên tục ném lỗi tạm thời.
3. **Tự phục hồi sau `REDIS FLUSHDB` (`isNoGroupError`)**:
   - Nếu Redis bị xóa sạch khiến stream/group biến mất (`NOGROUP`), vòng lặp bắt lỗi, gọi lại `XGROUP CREATE ... MKSTREAM` tự động và tiếp tục chạy không cần restart tiến trình.
4. **Chống tin nhắn "độc" làm kẹt PEL (`Malformed JSON`)**:
   - Trong `EngineEventConsumerService`, nếu `JSON.parse(fields.payload)` bị lỗi cú pháp (dữ liệu hỏng vĩnh viễn), consumer ghi log lỗi và **chủ động `XACK`** để tin nhắn rác không treo vĩnh viễn trong PEL. Ngược lại, mọi lỗi nghiệp vụ/DB tạm thời đều **không `XACK`** để `XAUTOCLAIM` thử lại an toàn.

---

## 5. Idempotency & Chuyển đổi UUID Tất định (`toDeterministicUuid`)

Nhiều bảng nghiệp vụ dùng cột `UUID` (`processed_events.message_id`, `ledger_entries.operation_id`, `trades.engine_message_id`), trong khi một số nguồn dữ liệu không sinh UUID chuẩn (như Redis Stream ID dạng `1734249000123-0`, hoặc khóa xác nhận nạp `confirm-${depositId}-${txHash}`).

Hàm [toDeterministicUuid(seed)](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/idempotency.helper.ts) giải quyết bài toán này:
- Nếu `seed` đã là UUID hợp lệ (`UUID_REGEX`) → giữ nguyên ở dạng lowercase.
- Nếu không → băm `seed` bằng SHA-256, lấy 16 byte đầu và gán bit phiên bản UUIDv5 (`0x50`) + variant RFC 4122 (`0x80`).
- **Kết quả**: Cùng một sự kiện dù chạy lại bao nhiêu lần vẫn cho ra đúng **1 UUID duy nhất**, giúp các bảng `processed_events` và `ledger_entries` chống trùng lặp tuyệt đối.

---

## 6. Thứ tự Cache & Fan-out Real-time (`MarketEventFanoutService`)

Sau khi PostgreSQL transaction trong `EngineEventConsumerService` commit thành công:
1. **Kiểm tra đơn điệu `bookSequence`**: Khi xử lý `OrderBookChanged`, [MarketEventFanoutService](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/engine-events/services/market-event-fanout.service.ts) kiểm tra Redis `cache:orderbook:seq:<pairId>`. Chỉ cập nhật `cache:orderbook:<pairId>` và `cache:orderbook:<MARKET>` nếu `bookSequence >= lastSeq` (ngăn replay snapshot cũ ghi đè sổ lệnh mới hơn).
2. **Xóa khóa Amend In-Flight**: Khi gặp `OrderAmended`, `AmendOrderRejected`, `OrderCancelled`, hoặc `OrderRejected`, tự động xóa `amend:inflight:<orderId>` khỏi Redis.
3. **Phát sự kiện đa mục tiêu qua Redis Pipeline**: Đẩy đồng loạt `orderbook.update`, `trade.created`, `OrderUpdated` (bao gồm cả **chân OCO liên kết `linkedOrderId`**) và `WalletUpdated` (cả ngăn ví Base và ví Quote của các bên liên quan) vào `stream:market:events`.

---

## 7. Vòng đời Background Loop (`PollingLoop`)

`OutboxPollerService`, `BlockchainListenerWorker` và `DepositConfirmationWorker` dùng chung tiện ích [PollingLoop](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/polling-loop.helper.ts):
- Khi ứng dụng nhận tín hiệu `SIGINT` / `SIGTERM`, `onApplicationShutdown()` gọi `await this.loop.stop(timeoutMs = 3000)` để chờ bước poll đang chạy hoàn tất tối đa 3 giây rồi mới đóng kết nối Postgres/Redis, hạn chế tối đa giao dịch bị ngắt ngang giữa chừng.
