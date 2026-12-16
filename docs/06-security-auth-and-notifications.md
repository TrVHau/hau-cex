# 06. Bảo mật, Xác thực & Thông báo

Hệ thống phòng vệ của HAU-CEX áp dụng nguyên tắc **Defense-in-Depth**: không dựa vào một chốt chặn đơn lẻ mà bảo vệ xuyên suốt từ HTTP headers, Rate Limit ở biên, quản lý phiên & 2FA, phân quyền API/Admin cho tới chống SSRF trên Webhooks.

---

## 1. HTTP Hardening & Quản lý Mật khẩu

### 1.1 Hardening ứng dụng API ([main-api.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/main-api.ts))
- Tắt `x-powered-by`, bật `trust proxy = 1` để `req.ip` nhận đúng IP thật sau Nginx/Reverse Proxy phục vụ Rate Limiting.
- Thiết lập bộ HTTP Security Headers trên mọi request: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-DNS-Prefetch-Control: off`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, và ở môi trường `production` bật `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- CORS kiểm tra `Origin` động qua [cors.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/helpers/cors.helper.ts) (`CORS_ORIGINS` hỗ trợ danh sách cách nhau bởi dấu phẩy hoặc `*`; mặc định cho phép `localhost:5173` & `127.0.0.1:5173` và request không có `Origin` cho server/CLI).

### 1.2 Chính sách Mật khẩu & Chống User Enumeration ([password-policy.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/helpers/password-policy.ts))
- `STRONG_PASSWORD_REGEX`: Độ dài `8–100` ký tự, không chứa khoảng trắng (`\S`), bắt buộc có đồng thời chữ thường, chữ hoa, chữ số và ký tự đặc biệt. Áp dụng cho `RegisterDto.password` và `ChangePasswordDto.newPassword` (cố ý *không* áp dụng cho `currentPassword` để các tài khoản demo khởi tạo mật khẩu ngắn `'123456'` vẫn có thể tự nâng cấp lên mật khẩu mạnh).
- Kiểm tra lúc khởi động `AuthService`: trong `NODE_ENV === 'production'`, nếu `JWT_ACCESS_SECRET === JWT_REFRESH_SECRET` hoặc giữ nguyên `'change-me'`, server **ném lỗi từ chối khởi động** (`fail-fast`).
- Khi đăng nhập sai email hoặc sai mật khẩu đều trả về cùng thông điệp `Invalid credentials` (`401`) để ngăn chặn tấn công dò email tồn tại.

---

## 2. JWT Rotation, Giới hạn 72-Byte của Bcrypt & Thu hồi Phiên Tức thì

### 2.1 Xử lý giới hạn 72-Byte của Bcrypt bằng SHA-256 Pre-Hash ([auth.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/services/auth.service.ts))
- **Vấn đề**: Thuật toán `bcrypt` mặc định chỉ đọc **72 byte đầu tiên** của đầu vào và cắt bỏ phần sau. Chuỗi JWT refresh token dài hàng trăm ký tự có phần Header + Payload ở 72 byte đầu giống nhau gần hết, nếu đưa thẳng vào `bcrypt` thì hai chữ ký token khác nhau có thể cho cùng kết quả xác thực!
- **Giải pháp**: Trước khi gọi `bcrypt.hash`, HAU-CEX băm Refresh Token bằng **SHA-256 hex** (cố định **64 ký tự < 72 byte**), nhờ đó toàn bộ token (bao gồm cả chữ ký HMAC) được bảo toàn đầy đủ khi lưu vào `sessions.refresh_token_hash` (vẫn giữ nhánh fallback cho dữ liệu cũ nếu có).

### 2.2 Refresh Token Rotation & Replay Detection
- Mỗi lần `POST /auth/refresh` được gọi:
  1. Nếu `verifyRefreshToken` thất bại trên một session còn sống → **thu hồi ngay session đó** (`revokeSessionById`), phòng trường hợp token giả/rò rỉ đang bị thử lại.
  2. Khi hợp lệ, trong `prisma.$transaction`, hệ thống thực hiện `updateMany` có điều kiện `where: { id: session.id, revokedAt: null }` và kiểm tra bắt buộc `count === 1` trước khi cấp session + token mới. Điều này loại bỏ triệt để điều kiện tranh chấp (race condition) nếu 2 request cùng dùng 1 refresh token bắn lên đồng thời.

### 2.3 Thu hồi Access Token tức thì (`SessionSecurityService`)
File: [session-security.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/services/session-security.service.ts)

Stateless JWT access token bình thường vẫn có hiệu lực cho đến lúc hết hạn (`JWT_ACCESS_EXPIRES_IN`), dù người dùng đã đổi mật khẩu hoặc bị Admin khóa tài khoản. HAU-CEX giải quyết bằng kiểm tra lai (Hybrid Fast-Path):
- `JwtAccessStrategy.validate()` yêu cầu `payload.type === 'access'` và gọi `sessionSecurity.isAccessAllowed(sub, sessionId)`.
- Hệ thống dùng `redis.mget` kiểm tra 3 key trong **1 vòng mạng duy nhất**:
  1. `auth:revoked:session:<sid>` & `auth:locked:user:<uid>` (Denylist — TTL tối thiểu bằng thời gian sống tối đa của Access Token `max(60s, expiresIn)`). Nếu xuất hiện → từ chối ngay (`401` / `403`).
  2. `auth:valid:session:<sid>` (Positive Cache — TTL **`60 giây`**). Nếu trúng cache → cho qua mà không cần query PostgreSQL.
  3. Cache miss (hoặc Redis lỗi) → truy vấn trực tiếp `sessions` + `users.status` trong PostgreSQL và ghi lại cache `auth:valid:session:*` nếu hợp lệ.
- Khi gọi `changePassword`, `disable2fa`, `revokeAllOtherSessions`, hoặc `AdminUsersService.lockUser`, hệ thống cập nhật DB **và** bắn `redis.pipeline()` xóa key `valid` + ghi key `revoked` / `locked` tức thì trên mọi phiên liên quan.

---

## 3. Xác thực 2 lớp (2FA / TOTP)

Triển khai tại [totp.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/helpers/totp.helper.ts) và [auth-2fa.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/services/auth-2fa.service.ts):
- **Sinh Secret & QR**: 20 byte ngẫu nhiên mã hóa Base32 (RFC 4648), tạo URI `otpauth://totp/...` (`SHA1`, 6 chữ số, chu kỳ 30 giây, issuer `HAU-CEX`).
- **Mã hóa Secret lúc lưu DB (`enc:v1:`)**: Dẫn xuất khóa AES-256 qua `SHA-256('hau-cex-totp-v1:' + (TOTP_ENCRYPTION_KEY || JWT_ACCESS_SECRET))`, mã hóa bằng **AES-256-GCM** kèm IV ngẫu nhiên 12 byte và Auth Tag (`enc:v1:<ivHex>:<tagHex>:<cipherHex>`). Hỗ trợ fallback giải mã dữ liệu cũ không có prefix `enc:v1:`.
- **Chống Tấn công Replay (TOTP One-Time Use)**:
  - `verifyTotpCodeWithStep` chấp nhận cửa sổ sai số `±1` bước (`±30s`) và so sánh bằng `timingSafeEqual` chống timing attack.
  - Khi khớp bước `matchedStep`, hệ thống lập tức chiếm khóa nguyên tử trên Redis:
    `SET auth:totp:used:<userId>:<matchedStep> 1 EX 90 NX` (90 giây bao phủ trọn vẹn cửa sổ 3 bước `[-1, 0, +1]`). Nếu key đã tồn tại → **từ chối mã TOTP đó** dù vẫn còn trong 30 giây hiệu lực!
- **Áp dụng cho hành động nhạy cảm**: `auth2faService.assertUser2faIfEnabled()` được gọi bắt buộc tại `Login`, `Disable 2FA` (cần thêm password), `WalletTransfersService.transferInternal`, và `WalletWithdrawalsService.requestWithdrawal`.

---

## 4. API Keys & `JwtOrApiKeyGuard`

- Người dùng có thể tạo tối đa **10 API Keys** đang hoạt động (`revokedAt: null`), mang tiền tố **`hau_`** + 24 byte hex ngẫu nhiên (52 ký tự).
- Database **không lưu khóa gốc**; chỉ lưu `keyPrefix` (12 ký tự đầu để hiển thị) và SHA-256 `keyHash` (`uq_api_keys_hash`).
- **Thứ tự ưu tiên và Cô lập quyền trong [jwt-or-api-key.guard.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/auth/guards/jwt-or-api-key.guard.ts)**:
  1. Nếu request có `Authorization: Bearer ...` → đi qua `JwtAuthGuard` (bỏ qua `X-API-KEY` nếu lỡ gửi kèm).
  2. Nếu có header `X-API-KEY` → xác thực key, kiểm tra trạng thái user (`ACTIVE`), đối chiếu `@RequireApiPermission`: quyền `TRADE` đòi hỏi key loại `TRADE`; quyền `READ` chấp nhận cả `READ` lẫn `TRADE`. Cập nhật `lastUsedAt` có debounce tối đa 1 lần mỗi **60 giây** để tránh tạo tải ghi DB cho bot giao dịch tốc độ cao.
  3. **Cô lập rủi ro**: Các API nhạy cảm về rút tiền (`WalletsWithdrawals`), chuyển khoản nội bộ (`WalletTransfers`), nạp (`Deposits`), 2FA, quản lý Session và Admin **chỉ dùng `JwtAuthGuard`** — API Key hoàn toàn không được phép chạm tới rút tiền hay cấu hình bảo mật.

---

## 5. Rate Limiting Nguyên tử bằng Redis Lua (`RedisRateLimitGuard`)

File: [redis-rate-limit.guard.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/common/guards/redis-rate-limit.guard.ts)

- Gắn làm **`APP_GUARD` toàn cục** trong `AppModule`, ngưỡng mặc định `{ limit: 600, windowSeconds: 60, keyBy: 'ip' }` (riêng `GET /api/v1/health` gắn `@SkipRateLimit()`).
- **Lua Script nguyên tử (`RATE_LIMIT_LUA`)**:
  ```lua
  local c = redis.call('INCR', KEYS[1])
  if c == 1 or redis.call('TTL', KEYS[1]) == -1 then
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  end
  return c
  ```
  *Lý do thêm `TTL == -1`*: Bảo vệ trường hợp tiến trình/Redis bị ngắt ngay giữa `INCR` và `EXPIRE` ở phiên bản cũ khiến key tồn tại vĩnh viễn không bao giờ reset hạn mức.
- **Giải bài toán `keyBy: 'user'` trước khi AuthGuard chạy**:
  - Trong NestJS lifecycle, `APP_GUARD` toàn cục luôn chạy **trước** guard gắn ở cấp Controller (`JwtAuthGuard` / `JwtOrApiKeyGuard`), lúc đó `req.user` chưa được gán!
  - `RedisRateLimitGuard` tự giải quyết theo thứ tự:
    1. Nếu `req.user.userId` đã có → `u:<userId>`.
    2. Else xác minh chữ ký Bearer JWT bằng `JWT_ACCESS_SECRET` để trích xuất `u:<sub_userId>` (nhờ vậy đổi access token mới vẫn giữ chung 1 bucket của user). Nếu JWT hết hạn/không hợp lệ thì dùng `cred:<sha256(token).slice(0,16)>`.
    3. Else nếu dùng `X-API-KEY` → `cred:<sha256('apikey:' + key).slice(0,16)>`.
    4. Else fallback về `ip:<clientIp>`.
- **Fail-Open**: Nếu Redis gặp sự cố mạng, Guard ghi warning và cho request đi qua để không làm sập toàn sàn chỉ vì lỗi cache rate-limit. Trả về các header chuẩn `X-RateLimit-Limit`, `X-RateLimit-Remaining`, và `Retry-After` khi trả `429`.

---

## 6. Quản trị Admin & Audit Log Bất biến

- Toàn bộ 6 Admin Controllers sử dụng decorator tổ hợp `@AdminAuth()` ([admin-auth.decorator.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/admin/admin-auth.decorator.ts)) kết hợp `JwtAuthGuard` + `RolesGuard` (`UserRole.ADMIN`).
- **[AdminAuditService](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/admin/services/admin-audit.service.ts)**: Ghi bản ghi vào `admin_audit_logs` (chứa `action`, `targetType`, `targetId`, snapshot JSON `before` và `after`, `reason`) **bên trong cùng transaction DB** của thao tác quản trị (nếu thao tác thất bại/rollback thì nhật ký cũng rollback, không ghi sai sự thật).
- Các sự kiện Audit: `USER_LOCKED`, `USER_UNLOCKED`, `ASSET_CREATED`, `ASSET_UPDATED`, `ASSET_ACTIVATED`, `ASSET_DEACTIVATED`, `MARKET_CREATED`, `MARKET_UPDATED`, `MARKET_OPENED`, `MARKET_SUSPENDED`, `WITHDRAWAL_APPROVED_ONCHAIN`, `WITHDRAWAL_COMPLETED`, `WITHDRAWAL_REJECTED`.
- `AdminUsersService` chỉ cho phép khóa tài khoản có `role === USER` (bảo vệ tự khóa `ADMIN` hoặc `SYSTEM` Treasury).

---

## 7. Thông báo, Email & Webhooks Chống SSRF

### 7.1 Dispatch Sự kiện ([NotificationDispatcherConsumer](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/notifications/consumers/notification-dispatcher.consumer.ts))
Lắng nghe `stream:market:events` trên group riêng `notification-dispatcher-v1`, ánh xạ:
- `OrderUpdated`: `FILLED` → `'ORDER_FILLED'`, `CANCELLED` → `'ORDER_CANCELLED'`
- `DepositUpdated`: `CREDITED` → `'DEPOSIT_CREDITED'`
- `WithdrawalUpdated`: `COMPLETED` → `'WITHDRAWAL_COMPLETED'`, `FAILED` → `'WITHDRAWAL_FAILED'`

Sau đó phát song song tới **Webhook** của user và **SMTP Email** (`EmailService` qua `nodemailer`, chỉ kích hoạt khi có `SMTP_HOST`; email nạp/rút luôn gửi để đảm bảo an toàn tài chính, trong khi email khớp/hủy lệnh tôn trọng tùy chọn `userPreference.notifOrders`).

### 7.2 Phòng chống SSRF (Server-Side Request Forgery) & Ký HMAC cho Webhooks
File: [webhook-security.helper.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/notifications/helpers/webhook-security.helper.ts) & [webhooks.service.ts](file:///home/dau/code/blockchain/hau-cex/apps/backend/src/modules/notifications/services/webhooks.service.ts)

Vì người dùng được phép tự nhập URL webhook bất kỳ, hacker có thể lợi dụng server gửi request vào mạng nội bộ (ví dụ `http://127.0.0.1:6379`, `http://169.254.169.254`, `http://postgres:5432`) hoặc dùng DNS rebinding. HAU-CEX ngăn chặn bằng **4 lớp bảo vệ** *(chỉ nới lỏng khi `WEBHOOK_ALLOW_PRIVATE_URLS=true` hoặc `NODE_ENV=test`)*:

1. **Validate tĩnh URL khi tạo/sửa**: Chỉ nhận `http:` hoặc `https:`, cấm nhúng `username:password`, cấm hostname `localhost`, `.local`, `.internal`, và mọi dải IP nội bộ/loopback/link-local của cả IPv4 (`0.0.0.0`, `10/8`, `127/8`, `169.254/16`, `172.16-31`, `192.168/16`) lẫn IPv6 (`::1`, `::`, `fe80:`, `fc/fd`, và IPv4-mapped `::ffff:...`).
2. **Kiểm tra DNS trước mọi lần gửi (`assertResolvedWebhookSafe`)**: Giải phân giải tên miền (`dns.lookup(..., { all: true })`) ngay thời điểm bắn HTTP request để chặn tấn công **DNS Rebinding** (lúc đăng ký trỏ IP public, lúc gửi trỏ về `127.0.0.1`).
3. **Chặn HTTP Redirect (`redirect: 'manual'`)**: Không tự động đi theo phản hồi `301`/`302` vì kẻ tấn công có thể cấu hình server ngoài trả `302 Location: http://127.0.0.1/...`.
4. **Timeout & Ký xác thực**: Đặt `AbortSignal.timeout(5000)`, ký HMAC-SHA256 trên chuỗi `${timestampMs}.${bodyJson}` gửi kèm các header `X-HauCex-Event`, `X-HauCex-Timestamp`, `X-HauCex-Signature: sha256=<hex>`. Tự động retry tối đa **3 lần** (`400ms * attempt`) chỉ với lỗi mạng, `429`, hoặc `5xx`, và ghi vết đầy đủ vào `webhook_deliveries`.
