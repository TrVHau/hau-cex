# 07. Lưu ký Blockchain & Relayer On-Chain

Hệ thống nạp/rút tiền điện tử của HAU-CEX kết nối trực tiếp với mạng EVM thông qua bộ Smart Contract Solidity `0.8.28` (`OpenZeppelin ^5.6.1`) và cụm worker xử lý bất đồng bộ (`BlockchainListenerWorker`, `BlockchainDepositConsumer`, `DepositConfirmationWorker`, `WithdrawalExecutorWorker`, `WithdrawalRelayerService`).

---

## 1. Kiến trúc Smart Contracts (`contracts/`)

### 1.1 `ExchangeVault.sol` — Hợp đồng Lưu ký Tập trung
Kế thừa `AccessControl`, `Pausable`, `ReentrancyGuard`, sử dụng `SafeERC20` cho mọi tương tác ERC-20 và cố ý **không cài đặt `receive()` hay `fallback()`** để từ chối chuyển nhầm ETH gốc vào Vault.

| Thành phần | Chi tiết thiết kế | Lý do kỹ thuật |
| :--- | :--- | :--- |
| **3 Roles (`AccessControl`)** | `DEFAULT_ADMIN_ROLE`, `PAUSER_ROLE`, `RELAYER_ROLE`. Constructor gán cả 3 role cho `admin`. | Tách quyền tạm dừng khẩn cấp (`PAUSER_ROLE`) và quyền chi trả rút tiền (`RELAYER_ROLE`) khỏi quyền quản trị tối cao (`DEFAULT_ADMIN_ROLE`). |
| **Chống replay Deposit (`usedDepositKeys`)** | `depositKey = keccak256(abi.encode(accountReference, msg.sender))`. Cập nhật `true` trước `safeTransferFrom` (Checks-Effects-Interactions). | Một người dùng không thể dùng lại cùng 1 `accountReference` 2 lần; dùng `depositKey` gắn với `msg.sender` để người khác cũng không thể "front-run" khóa hỏng `accountReference` của chủ intent! |
| **Chống replay Withdraw (`processedWithdrawals`)** | `bytes32 withdrawalId` (được Backend tính bằng `ethers.id(dbWithdrawalUuid)`). Cập nhật `true` trước `safeTransfer`. | Dù Relayer bị crash và gửi lại giao dịch rút tiền, hợp đồng thông minh tuyệt đối không bao giờ chi trả 2 lần cho cùng một `withdrawalId`. |
| **Khôi phục token kẹt (`recoverERC20`)** | Chỉ cho phép rút khẩn cấp khi `!supportedTokens[token]` (`CannotRecoverSupportedToken`). | Ngăn chặn kể cả Admin rút trực tiếp tiền ký quỹ của người dùng ra khỏi Vault khi token đó vẫn đang được sàn hỗ trợ. |

### 1.2 `TokenFaucet.sol`, `MockERC20.sol` & `IMintableERC20.sol`
- **`MockERC20`**: Token ERC-20 chuẩn cho phép tùy biến `decimals` (`USDT` và `USDC` trong `deploy.ts` dùng `6` decimals). Role `MINTER_ROLE` tách biệt hoàn toàn khỏi `DEFAULT_ADMIN_ROLE` (chỉ cấp cho `TokenFaucet`).
- **`TokenFaucet`**: Cấp token thử nghiệm miễn phí cho người dùng trên Local/Testnet (`claim(address token)`), kiểm soát giới hạn bằng `claimAmounts[token]` (`1,000` token) và thời gian chờ `claimCooldowns[token]` (`86,400` giây = 24 giờ cho mỗi cặp `(token, msg.sender)`), kèm quyền `PAUSER_ROLE`.

---

## 2. Luồng Nạp tiền On-Chain (Deposit Flow)

```mermaid
sequenceDiagram
    participant User as User + MetaMask
    participant API as DepositsService (API)
    participant Vault as ExchangeVault.sol
    participant Listener as BlockchainListenerWorker
    participant Consumer as BlockchainDepositConsumer
    participant Confirm as DepositConfirmationWorker
    participant Credit as DepositCreditService

    User->>API: POST /deposits/intents (asset, depositorAddress)
    API->>API: Sinh accountReference = 0x + randomBytes(32), hạn 24h
    API-->>User: DepositIntentDto (PENDING)
    User->>Vault: approve(vault, amt) + deposit(token, amt, accountReference)
    Listener->>Vault: queryLogsChunked(Deposited) với lookback 12 block
    Listener->>Listener: Kiểm tra block.timestamp <= expiresAt & khớp depositor/token
    Listener->>Consumer: XADD stream:blockchain:events (DepositDetected)
    Consumer->>Consumer: Cập nhật DETECTED/CONFIRMING, amountRaw -> 18 decimals
    Confirm->>Vault: getTransactionReceipt + kiểm tra blockHash reorg
    alt Confirmations >= requiredConfirmations
        Confirm->>Credit: creditDeposit(depositId, deterministicUuid)
        Credit->>Credit: Tx: Wallet +AVAILABLE (DEPOSIT) + status CREDITED + ProcessedEvent
    end
```

### 2.1 Cơ chế Deposit Intent (`DepositsService`)
- `POST /api/v1/deposits/intents` yêu cầu tài sản phải bật `depositEnabled` và có `contractAddress`.
- Hệ thống sinh ngẫu nhiên **`accountReference = '0x' + randomBytes(32).toString('hex')`** (`bytes32` duy nhất ở cột `deposits.account_reference`, tách biệt hoàn toàn với `deposit.id` UUIDv7) và đặt thời hạn `expiresAt` **24 giờ**.
- Người dùng phải nạp đúng từ địa chỉ `depositorAddress` đã khai báo (Frontend kiểm tra `isSameEvmAddress` trước khi gọi MetaMask, và `BlockchainListenerWorker` xác minh lại ở tầng sự kiện).

### 2.2 Quét Log an toàn & Adaptive Chunking (`BlockchainListenerWorker` & `evm-logs.helper.ts`)
File: [blockchain-listener.worker.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/workers/deposits/blockchain-listener.worker.ts), [evm-logs.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/evm-logs.helper.ts)

1. **Dùng Polling `eth_getLogs` thay vì WebSocket Filter (`eth_newFilter`)**: Các node RPC public (Alchemy Free, Sepolia RPC) thường tự xóa filter sau vài phút gây mất sự kiện ngầm. Dùng `PollingLoop` (`BLOCKCHAIN_POLL_INTERVAL_MS` mặc định `5000ms`) đảm bảo ổn định tuyệt đối.
2. **Tự động chia nhỏ Block Range (`queryLogsChunked`)**: Bắt đầu với `BLOCKCHAIN_LOG_CHUNK_SIZE` (`500` block). Nếu RPC trả lỗi giới hạn dải block (`block range`, `too many results`, `exceed`...), hàm **tự động chia đôi `chunkSize`** và thử lại ngay tại con trỏ hiện tại.
3. **Chiến lược khôi phục con trỏ khối (`resolveStartBlock`)**:
   - Có Redis `blockchain:last_scanned_block:<chainId>` → lùi lại **`REORG_LOOKBACK_BLOCKS = 12`** block để quét lại nếu có chuỗi vừa rẽ nhánh (reorg).
   - Mất Redis → lấy `MAX(blockNumber)` từ DB của đúng `chainId` đó rồi lùi **`BACKFILL_LOOKBACK_BLOCKS = 50`** block.
   - DB rỗng → dùng `BLOCKCHAIN_START_BLOCK` (nếu cấu hình) hoặc lùi **`INITIAL_LOOKBACK_BLOCKS = 100`** block từ `latestBlock`.
4. **Kiểm tra hết hạn bằng `block.timestamp` (không dùng đồng hồ máy chủ)**:
   - Khi quét được log `Deposited`, Worker lấy `block.timestamp` của block chứa giao dịch để so với `deposit.expiresAt`. Nhờ vậy, nếu Worker bị tắt máy vài tiếng rồi bật lại quét bù (*backfill*), một giao dịch nạp hợp lệ đã đào trên chain *trước* hạn 24h vẫn được ghi nhận chính xác thay vì bị hủy oan theo đồng hồ hiện tại.
   - Con trỏ Redis chỉ tiến tới `latestBlock` khi **toàn bộ** sự kiện trong đợt quét xử lý thành công (`!hadFailure`). Bộ nhớ đệm `seenEvents` dùng khóa `<txHash>:<logIndex>:<blockHash>` (tối đa `5000` phần tử) để cùng một giao dịch khi bị reorg sang `blockHash` mới vẫn được quét lại.

### 2.3 Xác nhận & Chống Reorg (`BlockchainDepositConsumer`, `DepositConfirmationWorker`, `DepositCreditService`)
1. **`BlockchainDepositConsumer`**: Đọc `stream:blockchain:events` (group `blockchain-deposit-v1`). Trong transaction với khóa `FOR UPDATE`, chuyển intent từ `PENDING` sang `CONFIRMING` (nếu `requiredConfirmations <= 1`) hoặc `DETECTED`, quy đổi `amountRaw / 10^decimals`. Nếu chỉ cần 1 confirmation (mặc định Hardhat local), gọi cộng ví ngay.
2. **`DepositConfirmationWorker`**: Quét tối đa 50 deposit đang ở `DETECTED` / `CONFIRMING` mỗi 5 giây:
   - Nếu `receipt` biến mất và độ sâu vượt quá `requiredConfirmations + 12` (`REORG_MISS_THRESHOLD = 12`), hoặc `receipt.status !== 1` (giao dịch revert) → đánh dấu `FAILED`.
   - Nếu `receipt.blockHash` thay đổi so với `deposit.blockHash` đã lưu (**Shallow Reorg**): cập nhật lại `blockNumber` và `blockHash` của nhánh chính mới, đồng thời nếu số confirmation trên nhánh mới chưa đủ thì **hạ trạng thái từ `CONFIRMING` về lại `DETECTED`**.
   - Khi `confirmations >= requiredConfirmations`, gọi `DepositCreditService.creditDeposit(depositId, toDeterministicUuid('confirm-' + depositId + '-' + txHash))`.
3. **`DepositCreditService`**: Kiểm tra `processed_events` (`consumerName = 'deposit-credit-v1'`, `messageId = operationId`), khóa dòng deposit `FOR UPDATE`, cộng `AVAILABLE` (`LedgerEntryType.DEPOSIT`), cập nhật `CREDITED`, và đẩy sự kiện `DepositUpdated` + `WalletUpdated` ra Outbox.

---

## 3. Luồng Rút tiền On-Chain & Chính sách Relayer An toàn

### 3.1 Yêu cầu Rút tiền & Kiểm soát Rủi ro (`WalletWithdrawalsService`)
Khi user gọi `POST /api/v1/wallets/withdrawals`:
- Xác thực tài sản `ACTIVE` & `withdrawalEnabled: true`, số lượng có số chữ số thập phân `<= asset.decimals`, đạt `minWithdrawal`, và bắt buộc **`amount > fee`** (`netAmount = amount - fee > 0`).
- Kiểm tra 2FA (`assertUser2faIfEnabled`) nếu user đã bật TOTP.
- Trong `prisma.$transaction`: khóa dòng ví `FOR UPDATE` trước khi tổng hợp hạn mức rút 24 giờ gần nhất (loại trừ `FAILED`/`CANCELLED`) để hai request đồng thời không thể lách vượt trần `dailyWithdrawalLimit`.
- Trừ **toàn bộ số gộp `amount`** từ `AVAILABLE` (`LedgerEntryType.WITHDRAWAL`) và tạo `Withdrawal` ở trạng thái `PENDING`.
- User có thể tự hủy khi đang `PENDING` (`POST /wallets/withdrawals/:id/cancel`) để nhận lại toàn bộ `amount`.

### 3.2 Relayer On-Chain & Chính sách "Không Tự động Hoàn tiền sau Broadcast"
File: [withdrawal-relayer.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/wallets/services/withdrawal-relayer.service.ts), [withdrawal-executor.worker.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/workers/withdrawals/withdrawal-executor.worker.ts)

```mermaid
flowchart TD
    Approve["Admin duyệt: status -> PROCESSING"] --> LockW["Distributed Mutex<br/>lock:relayer:withdrawal:&lt;id&gt;"]
    LockW --> HasHash{"Đã có txHash<br/>trong DB?"}
    HasHash -->|Có| CheckRcpt["getTransactionReceipt(txHash)"]
    CheckRcpt -->|status == 1| Complete["completeWithdrawalTx<br/>(COMPLETED + Treasury FEE)"]
    CheckRcpt -->|status == 0| Refund["markFailedAndRefund<br/>(explicitRevert -> Hoàn tiền)"]
    CheckRcpt -->|null| CheckChain1["vault.processedWithdrawals(onChainId)?"]
    CheckChain1 -->|true| Complete
    CheckChain1 -->|false| KeepProc1["Giữ nguyên PROCESSING<br/>(Chờ Worker thử lại, KHÔNG hoàn tiền)"]

    HasHash -->|Chưa| LockNonce["Distributed Mutex<br/>lock:relayer:nonce:&lt;signer&gt;"]
    LockNonce --> CheckChain2["Kiểm tra processedWithdrawals trước khi gửi"]
    CheckChain2 -->|true| RecoverHash["Quét log Withdrawn lấy txHash -> Lưu DB"] --> Complete
    CheckChain2 -->|false| SendTx["vault.withdraw(token, to, netAmount, id, nonce)<br/>Lưu NGAY txHash vào DB trước tx.wait()"]
    SendTx --> WaitTx["await tx.wait()"]
    WaitTx -->|status == 1| Complete
    WaitTx -->|status == 0| Refund
    WaitTx -->|Timeout / Network lỗi| KeepProc2["Giữ nguyên PROCESSING<br/>(TUYỆT ĐỐI KHÔNG tự hoàn tiền)"]
```

#### Các bất biến bảo vệ sống còn của Relayer:
1. **Distributed Mutex 2 tầng (`withDistributedMutex`)**:
   - Dùng chuỗi Promise cục bộ kết hợp Redis `SET <key> <token> PX 60000 NX` (thử lại mỗi `50ms`, timeout `30s`) và giải phóng bằng script Lua `GET == token ? DEL : 0` để khóa:
     - `lock:relayer:withdrawal:<withdrawalId>`: Ngăn Admin bấm duyệt trùng với `WithdrawalExecutorWorker` (vốn quét lại các lệnh `PROCESSING` bị treo quá `20 giây`).
     - `lock:relayer:nonce:<signerAddress>`: Tuần tự hóa việc xin `pending` nonce và phát giao dịch cho cùng một ví nóng `HOT_WALLET_PRIVATE_KEY`, ngăn hai lệnh rút cùng lấy chung 1 nonce làm kẹt/đè giao dịch.
2. **Lưu `txHash` NGAY TRƯỚC khi gọi `tx.wait()` (`persistTxHash`)**:
   - Ngay khi node RPC trả về object `tx` sau broadcast, Relayer lưu ngay `tx.hash` vào `withdrawals.tx_hash`. Nếu tiến trình sập trước khi block được đào, lần phục hồi tiếp theo sẽ đi nhánh `checkExistingBroadcastTx` để tra biên lai thay vì gửi lại giao dịch thứ hai!
3. **Phục hồi Replay qua `processedWithdrawals` & Log History**:
   - Nếu tiến trình sập ngay khoảnh khắc *sau* `broadcast` nhưng *trước* `persistTxHash`, lần sau khi lấy lại `nonceLock`, Relayer luôn hỏi `vault.processedWithdrawals(onChainId)` trước khi ký gửi lại. Nếu on-chain báo đã rút (`true`), nó quét sự kiện `Withdrawn(onChainId)` để lấy lại `txHash` thật và hoàn tất DB.
4. **Chính sách Safe-Refund (`canSafelyRefund`)**:
   - Chỉ tự động hoàn tiền `FAILED` khi chắc chắn 100% tiền chưa/không thể ra khỏi Vault: **`explicitRevert` (`receipt.status !== 1`)** hoặc **lỗi trước thời điểm broadcast (`!broadcastTxHash && !alreadyOnChain && !enteredCompletion`)**.
   - Nếu lỗi xảy ra sau khi đã broadcast (ví dụ timeout `tx.wait()` hoặc RPC rớt mạng khi kiểm tra biên lai), trạng thái giữ nguyên **`PROCESSING`**. Sàn tuyệt đối không tự động trả tiền vào ví khả dụng vì giao dịch on-chain có thể đã/sắp được đào — tránh rủi ro mất trắng kép (user vừa nhận token on-chain vừa được hoàn số dư off-chain).
5. **Thanh toán Phí Rút vào Treasury (`completeWithdrawalTx`)**:
   - User ban đầu bị trừ tổng `amount` (ví dụ `100 USDT`), Relayer chỉ chuyển on-chain đúng `netAmount = amount - fee` (`95 USDT`). Số `5 USDT` còn nằm lại trong `ExchangeVault.sol`.
   - Khi hoàn tất rút thành công, `completeWithdrawalTx` kiểm tra `saved.fee > 0` và ghi có `5 USDT` vào ví `AVAILABLE` của tài khoản Treasury (`LedgerEntryType.WITHDRAWAL_FEE`), giúp tổng tài sản on-chain trong Vault luôn cân bằng 100% với tổng sổ cái toàn sàn (`reconcile.ts`).
