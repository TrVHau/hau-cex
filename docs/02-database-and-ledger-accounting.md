# 02. Cơ sở dữ liệu & Kế toán Sổ cái kép

Cơ sở dữ liệu là nền tảng bảo đảm an toàn tài chính của **HAU-CEX**. Toàn bộ cấu trúc dữ liệu được định nghĩa trong [schema.prisma](file:///home/dau/code/blockchain/hau-cex/apps/backend/prisma/schema.prisma) và quản lý bởi **11 migration SQL** cùng các ràng buộc `CHECK` mức database.

---

## 1. Kiến trúc Sổ cái Kép & Toán học Dấu phẩy Tĩnh

### 1.1 Mô hình hai ngăn số dư trên mỗi Ví (`Wallet`)
Mỗi người dùng sở hữu tối đa một ví cho mỗi tài sản (`uq_wallets_user_asset(user_id, asset_id)`), chia thành hai ngăn rõ ràng:

- `available_balance` (`Decimal(38,18)`): Số dư khả dụng để đặt lệnh mới, rút on-chain hoặc chuyển khoản nội bộ.
- `locked_balance` (`Decimal(38,18)`): Số dư đang bị tạm giữ làm tài sản đảm bảo cho các lệnh đang chờ kích hoạt / đang mở trên OrderBook (`OPEN`, `TRIGGER_PENDING`, `PARTIALLY_FILLED`, `PENDING`, `CANCEL_PENDING`).

**Quy tắc bảo toàn tài sản**:
$$\text{Total Balance} = \text{available\_balance} + \text{locked\_balance}$$

Khi đặt lệnh, tiền **không rời khỏi quyền sở hữu của người dùng** mà chỉ chuyển từ ngăn `AVAILABLE` sang ngăn `LOCKED` (`ORDER_LOCK`). Khi hủy lệnh hoặc hoàn tiền dư, tiền chuyển ngược từ `LOCKED` về `AVAILABLE` (`ORDER_UNLOCK`). Chỉ khi có sự kiện bên ngoài ví đó (khớp lệnh `TRADE_SETTLEMENT`, thu phí `TRADING_FEE`/`WITHDRAWAL_FEE`, nạp `DEPOSIT`, rút `WITHDRAWAL`, chuyển khoản `INTERNAL_TRANSFER_IN`/`OUT`) thì tổng tài sản trong ví mới thay đổi.

### 1.2 Sổ cái Bất biến (`LedgerEntry`) & `WalletBalanceService`
Không một dịch vụ nào được phép sửa trực tiếp cột `available_balance` hay `locked_balance` ngoài [wallet-balance.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/wallets/services/wallet-balance.service.ts).

Mọi thao tác trong `WalletBalanceService`:
1. Kiểm tra `amount > 0` (ném `InvalidAmountException` nếu `<= 0`).
2. Khóa dòng ví bằng câu lệnh SQL nguyên thủy:
   `SELECT id, available_balance, locked_balance FROM wallets WHERE id = $1::uuid FOR UPDATE`
3. Kiểm tra không cho phép số dư xuống âm (`InsufficientBalanceException`).
4. Ghi đồng thời bản ghi `LedgerEntry` (hoặc **2 bản ghi** khi `transferBucket` di chuyển tiền giữa `AVAILABLE` và `LOCKED`: một bản ghi `-amount` ở ngăn nguồn và một bản ghi `+amount` ở ngăn đích, dùng chung `operationId`).

Danh sách **10 loại bút toán (`LedgerEntryType`)**:
- `INITIAL_BALANCE`: Cấp vốn khởi tạo trong script `seed.ts` / `setup-bots-and-market.ts`.
- `DEPOSIT`: Cộng số dư `AVAILABLE` khi nạp on-chain đủ xác nhận.
- `WITHDRAWAL`: Trừ số dư `AVAILABLE` khi user yêu cầu rút on-chain (số tiền gộp cả phí).
- `INTERNAL_TRANSFER_IN` / `INTERNAL_TRANSFER_OUT`: Chuyển khoản nội bộ giữa 2 người dùng.
- `ORDER_LOCK` / `ORDER_UNLOCK`: Di chuyển giữa `AVAILABLE` ↔ `LOCKED` khi đặt/sửa/hủy/hoàn tiền dư lệnh.
- `TRADE_SETTLEMENT`: Thanh toán khớp lệnh (Buyer nhận Base vào `AVAILABLE`, trả Quote từ `LOCKED`; Seller nhận Quote vào `AVAILABLE`, trả Base từ `LOCKED`).
- `TRADING_FEE`: Thu phí giao dịch vào ví `AVAILABLE` của tài khoản `SYSTEM` (Treasury).
- `WITHDRAWAL_FEE`: Thu phí rút tiền vào ví `AVAILABLE` của Treasury khi lệnh rút on-chain hoàn tất.

### 1.3 Toán học 18 chữ số thập phân & Chính sách Làm tròn
- Trong DB, mọi cột tiền, giá và khối lượng đều là `NUMERIC(38,18)`.
- Helper `quantize18(d, ROUND_DOWN)` trong [decimal.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/decimal.helper.ts) khớp chính xác với kiểu `fixed.Decimal` (`10^18`, cắt phần dư về 0) trong Go Matching Engine (`Mul`, `DivFloor`, `QuantizeFloor`).
- **Lý do dùng `ROUND_DOWN`**: Sàn không bao giờ làm tròn lên số tiền thanh toán hay tiền trả lại người dùng để tránh thâm hụt "1 wei/1 satoshi" qua hàng triệu phép tính. Đối với phần ước tính khóa tiền khi đặt `MARKET BUY` theo số lượng (`quantity`), Backend cộng thêm biên trượt giá `1.05` làm tròn lên (`ROUND_UP`) ở lúc tạm giữ, sau đó giải phóng toàn bộ phần dư (`dust`) khi lệnh khớp xong hoặc chạm trần ngân sách (`MARKET_BUDGET_SPENT` / `ORDER_UNLOCK`).

---

## 2. Toàn bộ Mô hình Dữ liệu (21 Models & 15 Enums)

### 2.1 Sơ đồ Thực thể — Liên kết (ER Diagram)

```mermaid
erDiagram
    User ||--o{ Session : "has"
    User ||--o| UserPreference : "has"
    User ||--o{ Notification : "receives"
    User ||--o{ ApiKey : "owns"
    User ||--o{ WebhookSubscription : "configures"
    User ||--o{ AdminAuditLog : "executes"
    User ||--o{ Wallet : "owns"
    User ||--o{ Order : "places"
    User ||--o{ Deposit : "requests"
    User ||--o{ Withdrawal : "requests"

    Asset ||--o{ Wallet : "denominates"
    Asset ||--o{ TradingPair : "base/quote"
    Asset ||--o{ Deposit : "token"
    Asset ||--o{ Withdrawal : "token"

    TradingPair ||--o| OrderSequence : "order_seq"
    TradingPair ||--o| EngineCommandSequence : "cmd_seq"
    TradingPair ||--o{ Order : "lists"
    TradingPair ||--o{ Trade : "executes"

    Wallet ||--o{ LedgerEntry : "records"
    Order ||--o{ Trade : "buy/sell/maker/taker"
    WebhookSubscription ||--o{ WebhookDelivery : "logs"
```

### 2.2 Chi tiết 15 Enums

| Enum (DB Name) | Giá trị hợp lệ | Mô tả |
| :--- | :--- | :--- |
| `UserRole` (`user_role`) | `USER`, `ADMIN`, `SYSTEM` | Phân quyền người dùng (`SYSTEM` dành cho Treasury). |
| `UserStatus` (`user_status`) | `ACTIVE`, `LOCKED` | Trạng thái khóa tài khoản (chặn đăng nhập, API key, chuyển khoản). |
| `AssetStatus` (`asset_status`) | `ACTIVE`, `INACTIVE` | Trạng thái hoạt động của đồng coin/token. |
| `TradingPairStatus` (`trading_pair_status`) | `RECOVERING`, `READY`, `SUSPENDED` | `RECOVERING` khi khởi động/chờ Engine OpenMarket; `READY` khi giao dịch; `SUSPENDED` khi tạm ngưng. |
| `OrderSide` (`order_side`) | `BUY`, `SELL` | Chiều mua / bán. |
| `OrderType` (`order_type`) | `LIMIT`, `MARKET`, `STOP_LIMIT`, `TRAILING_STOP` | Loại lệnh hỗ trợ. |
| `TimeInForce` (`time_in_force`) | `GTC`, `IOC`, `FOK`, `POST_ONLY` | Chính sách hiệu lực lệnh. |
| `OrderStatus` (`order_status`) | `PENDING`, `TRIGGER_PENDING`, `OPEN`, `PARTIALLY_FILLED`, `FILLED`, `CANCEL_PENDING`, `CANCELLED`, `REJECTED` | 8 trạng thái vòng đời lệnh từ lúc submit outbox tới khi kết thúc. |
| `LedgerBalanceType` (`ledger_balance_type`) | `AVAILABLE`, `LOCKED` | Ngăn số dư bị tác động. |
| `LedgerEntryType` (`ledger_entry_type`) | `INITIAL_BALANCE`, `DEPOSIT`, `WITHDRAWAL`, `INTERNAL_TRANSFER_IN`, `INTERNAL_TRANSFER_OUT`, `ORDER_LOCK`, `ORDER_UNLOCK`, `TRADE_SETTLEMENT`, `TRADING_FEE`, `WITHDRAWAL_FEE` | 10 loại bút toán kế toán. |
| `OutboxStatus` (`outbox_status`) | `PENDING`, `PUBLISHED`, `FAILED` | Trạng thái phát tán sự kiện từ `outbox_events` sang Redis Stream. |
| `DepositStatus` (`deposit_status`) | `PENDING`, `DETECTED`, `CONFIRMING`, `CREDITED`, `EXPIRED`, `FAILED` | Vòng đời Deposit Intent on-chain. |
| `WithdrawalStatus` (`withdrawal_status`) | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED` | Vòng đời yêu cầu rút tiền on-chain. |
| `NotificationType` (`notification_type`) | `SECURITY`, `WALLET`, `ORDER`, `SYSTEM` | Phân loại thông báo người dùng. |
| `ApiKeyPermission` (`api_key_permission`) | `READ`, `TRADE` | Quyền tối đa của một API Key. |

### 2.3 Danh mục 21 Bảng & Các Ràng buộc Quan trọng

#### Nhóm Người dùng, Bảo mật & Thông báo
1. **`users`**: UUIDv7 PK (`pk_users`), `email` (`uq_users_email`), `password_hash`, `full_name`, `role`, `status`, `two_factor_enabled`, `two_factor_secret` (`VarChar(128)` lưu dạng `enc:v1:...`), `locked_at`, `locked_reason`, `last_login_at`.
2. **`sessions`**: Lưu `refresh_token_hash` (bcrypt của SHA-256 token), `expires_at`, `revoked_at`, FK `onDelete: Cascade` tới `users`.
3. **`user_preferences`**: PK là `user_id`, cấu hình nhận thông báo (`notif_login`, `notif_orders`, `notif_security`, `notif_newsletter`), `base_currency` (`USDT`), `language` (`en`), `confirm_order` (`true`).
4. **`notifications`**: Lưu thông báo trong app (tối đa 30 bản ghi gần nhất khi đọc).
5. **`api_keys`**: Lưu `key_prefix` (12 ký tự đầu) và `key_hash` (SHA-256 duy nhất `uq_api_keys_hash`), `permissions`, `last_used_at`, `revoked_at`.
6. **`webhook_subscriptions`** & **`webhook_deliveries`**: Cấu hình URL, `secret` (`whsec_...`), mảng `events` (`String[]`), lịch sử từng lần gửi (`status_code`, `attempt_count`, `last_error`, `delivered_at`).
7. **`admin_audit_logs`**: Ghi nhận `admin_user_id`, `action`, `target_type`, `target_id`, JSON `before` & `after`, `reason`.

#### Nhóm Tài sản, Ví & Kế toán
8. **`assets`**: `symbol` (`uq_assets_symbol`), `name`, `decimals`, `contract_address`, `status`, các cờ `deposit_enabled`, `trading_enabled`, `withdrawal_enabled`, và cấu hình phí/hạn mức (`withdrawal_fee`, `min_withdrawal`, `daily_withdrawal_limit`).
9. **`wallets`**: Cặp duy nhất `(user_id, asset_id)`, lưu `available_balance` & `locked_balance`.
10. **`ledger_entries`**: Bút toán chi tiết gắn `wallet_id`, `user_id`, `asset_id`, `entry_type`, `balance_type`, `amount`, `before_balance`, `after_balance`, `reference_type`, `reference_id`, `operation_id`. Chỉ mục theo `(wallet_id, created_at DESC)`, `(user_id, created_at DESC)`, `(reference_type, reference_id)`, `(operation_id)`.
11. **`internal_transfers`**: Lưu giao dịch chuyển tiền nội bộ giữa `sender_user_id` và `recipient_user_id`, kèm `amount`, `note`.
12. **`deposits`**: Lưu Deposit Intent gồm `account_reference` (`VarChar(66)` unique `uq_deposits_account_reference`), `depositor_address` (`VarChar(42)`), `token_address`, `chain_id` (`BigInt`), `tx_hash`, `log_index`, `block_number`, `block_hash`, `amount_raw` (`Decimal(78,0)`), `amount` (`Decimal(38,18)`), `status`, `confirmation_count`, `expires_at`, `detected_at`, `credited_at`, `failure_reason`. Ngoài ra migration bổ sung **Partial Unique Index**:
    `uq_deposit_chain_event ON deposits(chain_id, tx_hash, log_index) WHERE tx_hash IS NOT NULL AND log_index IS NOT NULL` để đảm bảo mỗi event log on-chain không bao giờ bị gán cho hai Deposit Intent khác nhau.
13. **`withdrawals`**: Lưu yêu cầu rút `to_address`, `amount`, `fee`, `status`, `tx_hash`, `failure_reason`, `approved_at`, `processed_at`.

#### Nhóm Thị trường, Lệnh & Khớp lệnh
14. **`trading_pairs`**: `symbol` (`uq_trading_pairs_symbol`), `uq_trading_pairs_base_quote(base_asset_id, quote_asset_id)`, `price_precision`, `quantity_precision`, `tick_size`, `step_size`, `min_quantity`, `min_notional`, `maker_fee_rate`, `taker_fee_rate`, `status`.
15. **`order_sequences`** & **`engine_command_sequences`**: Bảng đồng bộ trạng thái sequence cho từng cặp (kết hợp cùng PostgreSQL Sequence `order_seq_<id>` và `cmd_seq_<id>`).
16. **`orders`**: Chứa toàn bộ thông số lệnh bao gồm các trường nâng cao: `type`, `time_in_force`, `price` (nullable cho MARKET), `stop_price`, `quote_budget`, `oco_group_id`, `linked_order_id`, `callback_rate` (`Decimal(10,4)`), `activation_price`, `trailing_extreme_price`, `quantity`, `filled_quantity`, `remaining_quantity`, `locked_asset_id`, `locked_amount`, `remaining_locked_amount`, `order_sequence`, `idempotency_key`, `idempotency_payload_hash`. Ràng buộc duy nhất `(user_id, idempotency_key)` và `(trading_pair_id, order_sequence)`.
17. **`trades`**: Lưu các giao dịch đã khớp: `engine_match_id` (`uq_trades_engine_match_id`), `engine_message_id` (`uq_trades_engine_message_id`), `(trading_pair_id, sequence)` duy nhất, thông tin 2 lệnh đối ứng & vai trò maker/taker, `execution_price`, `executed_quantity`, `quote_amount`, `maker_fee_rate`, `taker_fee_rate`, `buyer_fee_amount`, `seller_fee_amount`, `matched_at`, `settled_at`.

#### Nhóm Nhắn tin & Idempotency
18. **`outbox_events`**: Bảng Transactional Outbox (`message_id` unique, `version`, `correlation_id`, `stream_name`, `message_type`, `payload` JsonB, `status`, `partition_key`, `command_sequence`, `occurred_at`, `retry_count`, `last_error`, `next_retry_at`, `published_at`).
19. **`processed_events`**: Lưu `(consumer_name, message_id)` duy nhất kèm `payload_hash`, `result`, `result_reference_id`, `processed_at`.

---

## 3. Ràng buộc CHECK ở Tầng PostgreSQL (Last Line of Defense)

Ngoài validation ở NestJS DTO và logic service, migration `20261204150500_add_business_check_constraints` cài đặt **11 ràng buộc `CHECK`** trực tiếp trong PostgreSQL để ngay cả một lỗi code hoặc thao tác SQL thủ công cũng không thể làm hỏng bất biến tài chính:

| Bảng | Tên Constraint | Biểu thức `CHECK` | Lý do |
| :--- | :--- | :--- | :--- |
| `trading_pairs` | `chk_trading_pairs_diff_assets` | `base_asset_id <> quote_asset_id` | Không cho phép cặp tự giao dịch chính nó (ví dụ `BTC_BTC`). |
| `wallets` | `chk_wallets_available_positive` | `available_balance >= 0` | Số dư khả dụng không bao giờ âm. |
| `wallets` | `chk_wallets_locked_positive` | `locked_balance >= 0` | Số dư đang khóa không bao giờ âm. |
| `orders` | `chk_orders_quantity_positive` | `quantity > 0` | Khối lượng đặt lệnh phải dương. |
| `orders` | `chk_orders_price_positive` | `price > 0` | Giá phải dương (cho phép `NULL` đối với lệnh `MARKET` vì `NULL > 0` không vi phạm CHECK trong SQL). |
| `orders` | `chk_orders_filled_positive` | `filled_quantity >= 0` | Khối lượng đã khớp không âm. |
| `orders` | `chk_orders_remaining_positive` | `remaining_quantity >= 0` | Khối lượng còn lại không âm. |
| `orders` | `chk_orders_remaining_locked_positive` | `remaining_locked_amount >= 0` | Ký quỹ còn lại không âm. |
| `orders` | `chk_orders_quantity_invariant` | `filled_quantity + remaining_quantity = quantity` | Bảo toàn tổng khối lượng của lệnh qua mọi lần partial fill / amend / cancel. |
| `trades` | `chk_trades_executed_quantity_positive` | `executed_quantity > 0` | Giao dịch khớp phải có khối lượng dương. |
| `trades` | `chk_trades_execution_price_positive` | `execution_price > 0` | Giá khớp phải dương. |

---

## 4. PostgreSQL Sequences & Khóa Tư vấn (`pg_advisory_xact_lock`)

Mỗi cặp giao dịch `TradingPair` (tạo trong `seed.ts` hoặc `AdminMarketsService.createMarket`) đều được cấp 2 PostgreSQL native sequences đặt tên theo UUID thay `-` thành `_`:
- `order_seq_<sanitized_pair_id>`: sinh `orderSequence` đơn điệu cho bảng `orders`.
- `cmd_seq_<sanitized_pair_id>`: sinh `commandSequence` đơn điệu cho mọi command gửi vào Go Matching Engine (`OpenMarket`, `SuspendMarket`, `PlaceOrder`, `PlaceOco`, `CancelOrder`, `AmendOrder`).

**Vấn đề concurrency cần giải quyết**: `nextval()` của PostgreSQL vốn không block lẫn nhau, nên nếu Transaction A lấy `cmdSeq = 10` trước Transaction B (`cmdSeq = 11`), nhưng Transaction B commit nhanh hơn Transaction A 5ms, `OutboxPollerService` sẽ nhìn thấy bản ghi `cmdSeq = 11` trước khi nhìn thấy `cmdSeq = 10` và đẩy sang Go Engine sai thứ tự → Engine lập tức báo `COMMAND_SEQUENCE_GAP`!

**Giải pháp trong [sequence.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/sequence.helper.ts)**:
Trước khi gọi `nextval('cmd_seq_...')`, `nextCommandSequence` gọi:
```sql
SELECT pg_advisory_xact_lock(hashtext('cmd_seq_' || $tradingPairId))
```
Khóa này tự động được giải phóng khi transaction commit/rollback, buộc các command trên **cùng một cặp giao dịch** phải đi vào Outbox theo thứ tự commit nghiêm ngặt đúng bằng thứ tự `commandSequence`, trong khi các cặp khác nhau vẫn chạy song song hoàn toàn.

---

## 5. Đối soát Toàn vẹn Tài chính (`scripts/reconcile.ts`)

Script [reconcile.ts](file:///home/dau/code/blockchain/hau-cex/scripts/reconcile.ts) thực hiện 5 bước kiểm tra độc lập và thoát với mã lỗi khác 0 nếu phát hiện bất kỳ sai lệch nào vượt ngưỡng `EPSILON = 0.000001`:

1. **Khớp `AVAILABLE` Ledger**: `wallet.availableBalance === SUM(ledger_entries.amount WHERE balance_type = 'AVAILABLE')` cho mọi ví.
2. **Khớp `LOCKED` Ledger**: `wallet.lockedBalance === SUM(ledger_entries.amount WHERE balance_type = 'LOCKED')` cho mọi ví.
3. **Không âm số dư**: Kiểm tra không ví nào có `availableBalance < 0` hoặc `lockedBalance < 0`.
4. **Tổng cung nội bộ theo từng Asset**: Báo cáo tổng `available + locked` trên toàn bộ ví (bao gồm ví User và Treasury).
5. **Đối chiếu Solvency On-Chain** *(khi có `BLOCKCHAIN_RPC_URL` + `EXCHANGE_VAULT_ADDRESS` và không truyền `--skip-chain`)*: Với mọi tài sản có `contractAddress`, truy vấn `IERC20(token).balanceOf(EXCHANGE_VAULT_ADDRESS)` và khẳng định lượng token thực giữ trong Smart Contract Vault `>=` tổng trách nhiệm nợ off-chain (`SUM(wallets)` trên DB sau điều chỉnh vốn seed/faucet hoặc trong vòng đời nạp/rút sạch).

Pipeline CI luôn tự động chạy `reconcile.ts --skip-chain` ngay sau khi bộ E2E kết thúc để xác nhận toàn bộ test giao dịch không để lại bất kỳ sai lệch kế toán nào.
