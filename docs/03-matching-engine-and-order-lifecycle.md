# 03. Matching Engine & Vòng đời Lệnh

Tài liệu này mô tả chi tiết cấu trúc bên trong của **Go Matching Engine** (`services/matching-engine/`) kết hợp với tầng quản lý lệnh và thanh toán giao dịch của NestJS (`modules/orders/`, `modules/engine-events/`).

---

## 1. Kiến trúc nội bộ Go Matching Engine

### 1.1 Mô hình Single-Writer & Cấu trúc Sổ lệnh (`internal/orderbook/`, `internal/pair/`)
Go Matching Engine khởi chạy tại [cmd/engine/main.go](file:///home/dau/code/blockchain/hau-cex/services/matching-engine/cmd/engine/main.go), mở HTTP metrics `:9100` (`GET /metrics`) và chạy vòng lặp tiêu thụ Redis Stream trong `internal/transport/`.

- **Mỗi cặp giao dịch một `PairEngine` độc lập**: Quản lý toàn bộ trạng thái in-memory (`State` ∈ `RECOVERING | READY | SUSPENDED | FAILED`), `Book *OrderBook`, `StepSize`, `LastTradePrice`, `StopOrders`, và 3 bộ đếm đơn điệu (`LastProcessedCmdSeq`, `LastTradeSequence`, `LastBookSequence`).
- **Cấu trúc `SideBook` (Bids & Asks)**:
  - **Giá ưu tiên**: `PriceHeap` (Max-heap cho Bids, Min-heap cho Asks) đảm bảo lấy best price trong `O(1)`.
  - **Hàng đợi thời gian (Price-Time Priority — FIFO)**: Mỗi mức giá ánh xạ qua `map[price.String()]*PriceLevel` chứa một danh sách liên kết kép `container/list`.
  - **Tra cứu hủy/sửa lệnh `O(1)`**: `Book.ActiveOrders` lưu con trỏ trực tiếp tới `*list.Element`, giúp thao tác `CancelOrder` hay `ReduceOrderQuantity` không cần quét tuyến tính danh sách lệnh.

### 1.2 Toán học Fixed-Point 18 chữ số thập phân (`internal/fixed/decimal.go`)
Tất cả phép tính giá, khối lượng và ngân sách trong Go dùng struct `Decimal{raw *big.Int}` với hằng số `Scale = 18` (`scaleInt = 10^18`):
- `Parse`: Chỉ chấp nhận ký tự số ASCII dương và cắt bỏ phần thập phân vượt quá 18 chữ số.
- `Mul`: `(d.raw * other.raw) / 10^18` (cắt về 0 — tương đương `ROUND_DOWN`).
- `DivFloor`: `(d.raw * 10^18) / other.raw`.
- `QuantizeFloor(step)`: `(d.raw / step.raw) * step.raw` — chuẩn hóa khối lượng về bội số `stepSize`.
- Khi tuần tự hóa JSON (`MarshalJSON`), mọi `Decimal` được xuất thành **string** 18 chữ số thập phân để không mất độ chính xác qua Redis.

---

## 2. Cơ chế Khớp lệnh & Các Loại Lệnh Spot

### 2.1 Khớp lệnh cơ bản & Đấu giá Maker (`internal/matching/matcher.go`)
- Lệnh khớp theo **nguyên tắc Price-Time Priority**: duyệt lần lượt từ mức giá tốt nhất bên sổ đối ứng (`bestAsk` cho lệnh Mua, `bestBid` cho lệnh Bán) và theo thứ tự FIFO trong cùng mức giá.
- **Giá khớp lệnh (`executionPrice`)**: Luôn lấy **giá của lệnh Maker đang nằm trên sổ (`resting.Price`)**, nên người đặt lệnh Taker được hưởng *Price Improvement* nếu thị trường đang có giá tốt hơn giá giới hạn của họ.

### 2.2 Bốn chế độ Time-In-Force (`TimeInForce`)
| Chế độ | Tên đầy đủ | Hành vi trong `matcher.go` | Lý do nghiệp vụ |
| :--- | :--- | :--- | :--- |
| `GTC` | Good-Till-Cancelled | Khớp phần có thể, phần dư tiếp tục nằm trên `OrderBook`. | Mặc định cho lệnh `LIMIT` tiêu chuẩn. |
| `IOC` | Immediate-Or-Cancel | Khớp ngay phần tối đa có thể, **hủy ngay phần dư** (`IOC_REMAINDER`). | Bắt buộc duy nhất đối với lệnh `MARKET`. |
| `FOK` | Fill-Or-Kill | Gọi `canFillCompletely()` trước khi sửa OrderBook. Nếu không đủ thanh khoản (hoặc không đủ ngân sách `MaxQuoteBudget`), từ chối **toàn bộ lệnh** (`FOK_INSUFFICIENT_LIQUIDITY`). | Đảm bảo tính nguyên tử "All-or-Nothing"; không bao giờ khớp dở. *(Backend chỉ cho phép FOK trên LIMIT, chặn trên MARKET).* |
| `POST_ONLY` | Maker Only | Kiểm tra `BUY >= bestAsk` hoặc `SELL <= bestBid` trước khi khớp. Nếu có thể khớp ngay thì từ chối (`POST_ONLY_WOULD_TAKE`). | Dành cho Market Maker kiểm soát phí Maker và không vô tình ăn sổ. |

### 2.3 Lệnh `MARKET` — Chế độ `quantity` vs `quoteAmount` (`quoteBudgetMode`)
1. **Mua theo khối lượng Base (`quantity`)**:
   - Backend ([order-sizing.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/orders/helpers/order-sizing.helper.ts#L106-L164)) quét sổ lệnh `cache:orderbook:*` đang lưu trong Redis, ước tính chi phí cộng thêm **5% biên trượt giá** (`estimatedCost * 1.05` làm tròn lên `ROUND_UP`) để tạm giữ tiền `LOCKED`. Nếu ví khả dụng nằm giữa `[estimatedCost, bufferedCost)` thì cho phép khóa hết phần khả dụng hiện có thay vì từ chối oan.
2. **Mua theo ngân sách Quote (`quoteAmount` → `quoteBudgetMode = true`)**:
   - Backend tính `floorPrice = max(refPrice * 0.5, tickSize)` và sinh `upperQty = floor(quoteAmount / floorPrice)` đủ lớn để truyền cho Engine, đồng thời khóa đúng `quoteAmount` vào ví và truyền `MaxQuoteBudget = quoteAmount`.
   - Trong Engine (`capQtyByBudget`), ở mỗi bước khớp, Engine tính lượng base tối đa mua được bằng `remainingQuoteBudget / restingPrice` làm tròn xuống theo `stepSize`.
   - Khi ngân sách cạn không mua nổi thêm `1 * stepSize`, dù `upperQty` vẫn còn, Engine kết thúc lệnh với mã **`MARKET_BUDGET_SPENT`**, Backend hiểu mã này tương ứng trạng thái **`FILLED`** (chứ không phải `CANCELLED`) và tự động mở khóa số tiền lẻ `dust` còn thừa về `AVAILABLE`.

### 2.4 Self-Trade Prevention (STP — `CANCEL_MAKER`)
Nếu lệnh đến trùng `UserID` với lệnh đang resting ở đầu hàng đợi (`resting.UserID == incoming.UserID`), Engine **hủy lệnh resting của chính user đó** (`OrderCancelled` với `reasonCode: "SELF_TRADE_PREVENTION"`) thay vì tự khớp để tránh tạo khối lượng ảo (wash trading).
- **Bất biến quan trọng**: Trong `MARKET BUY` có giới hạn `MaxQuoteBudget`, Engine kiểm tra `affordableQty == 0` **trước** khi kiểm tra STP. Khi ngân sách đã cạn kiệt, vòng lặp dừng ngay (`break`) để không hủy oan các lệnh resting cùng chủ đang xếp trên sổ lệnh.

### 2.5 Lệnh `STOP_LIMIT`, `TRAILING_STOP` và Dây chuyền Kích hoạt (`cascadeTriggeredStops`)
- **`STOP_LIMIT`**: Khi gửi lên Engine, hướng kích hoạt (`GTE` hay `LTE`) được tự động suy ra theo `LastTradePrice` tại thời điểm đặt (nếu `stopPrice >= lastTradePrice` → `GTE`, ngược lại `LTE`; nếu chưa có giá khớp gần nhất, `BUY` dùng `GTE`, `SELL` dùng `LTE`). Lệnh nằm trong mảng `StopOrders` với trạng thái DB `TRIGGER_PENDING`.
- **`TRAILING_STOP`** (`UpdateAndCheckTrailing` trong `internal/orderbook/order.go`):
  - Hỗ trợ `0 < CallbackRate <= 20` (%). Nếu `Price <= 0` thì khi kích hoạt sẽ chuyển thành lệnh thị trường (`TriggerMarketOrder = true` — bắt buộc dùng `GTC` khi đặt ở DB/API).
  - Nếu có `ActivationPrice`: Engine chờ tới khi `lastPrice` chạm ngưỡng kích hoạt (`SELL: >= ActivationPrice`, `BUY: <= ActivationPrice`), lúc đó mới khởi tạo `TrailingExtremePrice = lastPrice` và tính `StopPrice = extreme * (1 - rate)` (Sell) hoặc `extreme * (1 + rate)` (Buy) — không bao giờ kích hoạt ngay ở nến vừa chạm `ActivationPrice`.
  - Sau khi kích hoạt: mỗi khi có giá khớp mới thuận chiều (`SELL`: đỉnh mới cao hơn; `BUY`: đáy mới thấp hơn), `StopPrice` tự động trượt bám theo; khi giá đảo chiều chạm `StopPrice`, lệnh lập tức kích hoạt vào sổ.
- **Kích hoạt dây chuyền (`cascadeTriggeredStops`)**: Sau mỗi lệnh khớp làm thay đổi `LastTradePrice`, Engine quét `collectTriggeredStopOrders` theo vòng lặp cho tới khi không còn lệnh stop nào kích hoạt thêm, phát ra `OrderTriggered` và khớp tiếp ngay trong cùng transaction xử lý lệnh.

### 2.6 Lệnh OCO (`One-Cancels-the-Other`) & Single-Pool Lock
Người dùng gửi một lệnh OCO (`POST /orders/oco`) gồm 2 chân liên kết (`ocoGroupId` chung, `linkedOrderId` trỏ chéo nhau): 1 chân `LIMIT` (chốt lời) và 1 chân `STOP_LIMIT` (cắt lỗ).

- **Cơ chế khóa 1 quỹ duy nhất (Single-Pool Collateral)**:
  - Trên chiều **MUA**: thay vì bắt người dùng khóa tiền gấp đôi (`limit + stop`), Backend khóa đúng phần lớn hơn `max(limitPrice, stopLimitPrice) * quantity` và lưu **toàn bộ `lockedAmount` lên chân `limitOrder`** (`stopOrder.lockedAmount = 0`).
  - Trên chiều **BÁN**: khóa chung `quantity` Base Asset lên `limitOrder`.
- **Các kịch bản xảy ra trong Go Engine (`HandlePlaceOco`, `HandleCancelOrder`, `cascadeTriggeredStops`)**:
  1. Nếu chân `LIMIT` khớp hết ngay lúc đặt → Engine hủy luôn chân `STOP_LIMIT` (`OCO_PAIRED_FILLED`). Nếu khớp một phần và resting phần dư → Engine đồng bộ `stop.RemainingQuantity = limit.RemainingQuantity` (Backend cũng cập nhật `syncLinkedOcoStopOrderRemaining` mỗi lần `TradeCreated`) rồi đưa chân Stop vào danh sách chờ (`OrderTriggerPending`).
  2. Nếu chân `LIMIT` khớp tiếp hết sau đó → Engine tự động hủy chân `STOP_LIMIT`.
  3. Nếu giá chạm chân `STOP_LIMIT` → Engine phát `OrderCancelled` cho chân `LIMIT` **trước** với mã **`OCO_STOP_TRIGGERED`**, rồi mới phát `OrderTriggered` cho chân `STOP_LIMIT`. Khi nhận `OCO_STOP_TRIGGERED`, Backend ([transferOcoLockOnTrigger](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/engine-events/services/order-lifecycle-handler.service.ts#L160-L216)) khóa đồng thời 2 lệnh `ORDER BY id ASC FOR UPDATE` và **chuyển trực tiếp `remainingLockedAmount`** từ `limitOrder` sang `stopOrder` mà không cần trả về ví rồi khóa lại (tránh user rút tiền đúng lúc chuyển giao).
  4. Nếu user hủy chân `STOP` hoặc chân `LIMIT` → Engine luôn hủy cặp đối ứng kèm mã `OCO_CANCELLED` để giải phóng trọn vẹn tiền khóa.

### 2.7 Sửa lệnh (`AmendOrder` — `PATCH /orders/:orderId`)
- Hỗ trợ sửa `price` và/hoặc `quantity` cho lệnh `LIMIT` đang ở trạng thái `OPEN` / `PARTIALLY_FILLED` (không hỗ trợ cho OCO — `OCO_AMEND_NOT_SUPPORTED`).
- **Tối ưu hàng đợi FIFO**: Nếu chỉ **giảm `quantity` giữ nguyên `price`**, Go Engine gọi `ReduceOrderQuantity` giảm trực tiếp ngay trên node danh sách liên kết, **giữ nguyên thứ tự ưu tiên FIFO** trong `PriceLevel`. Nếu **đổi giá hoặc tăng khối lượng**, lệnh bị rút ra và chèn khớp lại (`matchAndCascade` — mất thứ tự FIFO cũ).
- **An toàn ký quỹ (Pre-lock Delta + Redis In-Flight Guard)**:
  - Trước khi gửi lệnh `AmendOrder` vào Outbox, [order-amend.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/orders/services/order-amend.service.ts) kiểm tra trường hợp xấu nhất (`worstCaseLock`), nếu sửa lệnh cần thêm tiền cọc (ví dụ tăng giá Mua hoặc tăng khối lượng), API **khóa thêm phần chênh lệch ngay lập tức**, lưu cờ `amend:inflight:<orderId>` vào Redis (`EX 30 NX`) để tránh amend chồng.
  - Khi Engine trả về `OrderAmended` ([OrderAmendHandlerService](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/engine-events/services/order-amend-handler.service.ts#L26-L100)), nếu dư tiền cọc thì hoàn về `AVAILABLE`, nếu thiếu (do có race với phần khớp vừa diễn ra trước lúc amend) thì thử khóa bổ sung; trường hợp bất khả kháng không đủ `AVAILABLE` sẽ đặt trạng thái `CANCEL_PENDING` và phát lệnh `SYSTEM` `CancelOrder` để tránh làm kẹt PEL.

---

## 3. Khôi phục Engine & Phát hiện Lệch Thứ tự (`Snapshot + Delta Replay`)

### 3.1 Quy trình Khôi phục khi Khởi động (`internal/transport/`)
```mermaid
sequenceDiagram
    participant Engine as Go Matching Engine
    participant Redis as Redis Snapshot & Streams
    participant Bootstrap as NestJS OpenMarketBootstrap

    Engine->>Redis: GET engine:snapshot:v1
    alt Snapshot hợp lệ (Version = 1)
        Redis-->>Engine: SnapshotDocument (PairEngines + Book + StopOrders + Sequences)
        Engine->>Redis: XRANGE stream:engine:commands (SnapshotStreamID, +]
        Engine->>Engine: Lọc bỏ các pendingIDs trong PEL & Replay delta vào PairEngine
    else Chưa có Snapshot hoặc JSON hỏng
        Engine->>Redis: Replay từ đầu stream (hoặc chờ Bootstrap)
    end
    Engine->>Redis: Phát OrderBookChanged để Backend cập nhật cache:orderbook:*
    Engine->>Redis: Drain toàn bộ PEL ("0") bằng XREADGROUP
    Engine->>Redis: Bắt đầu vòng lặp đọc lệnh mới (">")
    Bootstrap->>Redis: Nếu pair còn RECOVERING và chưa có OpenMarket PENDING -> Enqueue OpenMarket
```

- **Tần suất lưu Snapshot**: Lưu định kỳ mỗi **500 commands** (`SnapshotCommandInterval = 500`) và lúc graceful shutdown (`SIGINT`/`SIGTERM`), nhưng **chỉ lưu khi `!hasAnyUnackedState()`** (không có batch bị kẹt hoặc `inFlight` chưa ACK) để đảm bảo `SnapshotStreamID` luôn là ranh giới sạch.

### 3.2 Kiểm tra liên tục `cmdSeq` & Chống kẹt PEL (`COMMAND_SEQUENCE_GAP`)
- `PairEngine.checkSeq(cmdSeq)` đòi hỏi mỗi command mới phải có **`cmdSeq == LastProcessedCmdSeq + 1`** (cặp mới khởi tạo bắt buộc `OpenMarket` có `cmdSeq == 1`; cặp đang `SUSPENDED` mở lại phải có `LastProcessedCmdSeq + 1`).
- Khi phát hiện nhảy cóc (`cmdSeq > expected`), Engine chuyển sang `StateFailed` và phát sự kiện `EngineFailed("COMMAND_SEQUENCE_GAP")`.
- **Cơ chế cách ly (`stream:engine:commands:dlq`)**: Tại `dispatch`, Engine gọi `BuildSequenceGapRejectionEvents` tạo thêm sự kiện bù (`OrderRejected` / `AmendOrderRejected` / `CancelOrderRejected` với `reasonCode: "COMMAND_SEQUENCE_GAP"`) để Backend nhận về mở khóa tiền đang giữ trong DB, ghi bản tin lỗi sang stream cách ly `stream:engine:commands:dlq`, xuất sự kiện ra `stream:engine:events`, **rồi mới ACK** bản tin gốc khỏi PEL (với context 5 giây tách khỏi hủy `WithoutCancel`). Khi cặp ở `StateFailed`, mọi lệnh `HandleOpenMarket` hoặc `HandleSuspendMarket` đều bị từ chối với `ENGINE_IN_FAILED_STATE` cho đến khi quản trị viên kiểm tra và khôi phục thủ công.

---

## 4. Thanh toán Giao dịch (`TradeSettlementService`)

Khi nhận `TradeCreated` từ Engine, [TradeSettlementService.settleTrade](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/engine-events/services/trade-settlement.service.ts) thực thi trọn vẹn trong **1 PostgreSQL Transaction**:

1. **Idempotency**: Kiểm tra `tx.trade.findUnique({ where: { engineMatchId } })`. Nếu trùng khớp giá & khối lượng → `return`; nếu sai lệch → throw lỗi ngay.
2. **Khóa hàng loạt theo thứ tự tăng dần**: Khóa 2 lệnh `[buyOrderId, sellOrderId]` (`ORDER BY id ASC FOR UPDATE`) và khóa đồng loạt tối đa 6 ví liên quan (`buyerQuote`, `buyerBase`, `sellerBase`, `sellerQuote`, `treasuryBase`, `treasuryQuote`) cũng theo **thứ tự UUID ví tăng dần**.
3. **Tính phí 18 chữ số thập phân (`computeTradeAccounting`)**:
   - Bên nào làm Maker áp dụng `makerFeeRate`, bên nào làm Taker áp dụng `takerFeeRate` (làm tròn `ROUND_DOWN` 18 số lẻ).
   - **Bên Mua (`Buyer`)**: Trả `quoteAmount` từ ví `LOCKED`; nhận `executedQuantity - buyerFeeAmount` Base Asset vào ví `AVAILABLE`. Phí `buyerFeeAmount` (tính bằng **Base Asset**) cộng trực tiếp vào ví `AVAILABLE` của Treasury (`TRADING_FEE`).
   - **Bên Bán (`Seller`)**: Trả `executedQuantity` Base Asset từ ví `LOCKED`; nhận `quoteAmount - sellerFeeAmount` Quote Asset vào ví `AVAILABLE`. Phí `sellerFeeAmount` (tính bằng **Quote Asset**) cộng trực tiếp vào ví `AVAILABLE` của Treasury (`TRADING_FEE`).
4. **Giải phóng thặng dư Price Improvement & Dust (`computeBuyerPriceImprovementSurplus`)**:
   - Nếu lệnh Mua giới hạn giá `100` nhưng khớp ở giá `95`, phần chênh lệch `(100 - 95) * executedQty` được mở khóa ngay (`ORDER_UNLOCK`) từ `LOCKED` về `AVAILABLE` ngay trong lần khớp đó.
   - Khi lệnh Mua khớp xong hoàn toàn (`buyNewRemaining == 0`), toàn bộ `remainingLockedAmount` còn sót (kể cả phần dư từ biên trượt giá 5% của MARKET BUY hoặc dust làm tròn) được hoàn trả 100% về `AVAILABLE` và đưa `remainingLockedAmount = 0`.
5. **Đồng bộ OCO**: Nếu một trong hai lệnh thuộc nhóm OCO và chưa khớp hết, cập nhật giảm `remainingQuantity` trên lệnh Stop đối ứng (`syncLinkedOcoStopOrderRemaining`).
