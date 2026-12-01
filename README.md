# Hau CEX

A full-stack spot cryptocurrency exchange simulation built with a NestJS API & Worker architecture, a Go deterministic matching engine, PostgreSQL + Prisma double-entry ledger accounting, Redis Streams + Socket.IO Redis Adapter real-time fanout, Solidity smart contracts (`ExchangeVault` + `TokenFaucet`), and a bilingual (`EN` / `VI`) React trading terminal.

---

## Architecture

```text
React Web App (Vite / Nginx :5173)
  │ REST (/api/v1) + WebSocket (/ws, Socket.IO + Redis Adapter)
  ▼
NestJS API (:3000) ──► OpenAPI Swagger (/api/docs) & Metrics (/api/v1/metrics)
  │
  ├──► PostgreSQL (:5432)  Source of truth: Users, Wallets, Immutable Ledger, Orders, Trades, Outbox, AuditLogs
  │
  └──► NestJS Worker
         ├── Outbox Poller ──► stream:engine:commands ──► Go Matching Engine (:9100/metrics)
         │                                                   │ (Snapshot engine:snapshot:v1 every 500 cmds)
         ├── Engine Event Consumer ◄── stream:engine:events ◄┘
         ├── Blockchain Listener & Deposit Confirmation Worker ◄── Hardhat EVM RPC (:8545)
         └── Withdrawal Relayer (Redis serialized nonce lock) ──► ExchangeVault.sol
```

### Core Guarantees
- **PostgreSQL-First Financial Truth**: All wallet mutations (`AVAILABLE` / `LOCKED`) are recorded atomically alongside immutable `LedgerEntry` rows and `Idempotency-Key` protection (`SHA-256` payload checks).
- **Deterministic Matching Engine**: Single-writer goroutine per trading pair, pure fixed-point decimal arithmetic (`no float32/float64`), Price-Time FIFO matching, and Redis snapshot + delta recovery.
- **Idempotent Async Pipeline**: Transactional Outbox pattern → Redis Streams → consumer-group delivery with `ProcessedEvent` + `engineMatchId` deduplication.

---

## Core Features

### Spot Trading & Matching Engine
- Order types: **LIMIT**, **MARKET** (quote-budget `BUY` & base-quantity `SELL`), **STOP_LIMIT**, **TRAILING_STOP** (`callbackRate` 0–20% + optional `activationPrice`), and atomic **OCO** (`POST /api/v1/orders/oco` with single-pool wallet lock).
- Time-In-Force: **GTC**, **IOC**, **FOK**, and **POST_ONLY**.
- Live order management: **Amend Order** (`PATCH /api/v1/orders/:orderId`), single cancel, and **Cancel All** (`DELETE /api/v1/orders`).
- **Self-Trade Prevention (`STP`)**: automatically cancels the resting maker order when `buyerUserId == sellerUserId`.
- Real candlestick Klines (`GET /api/v1/markets/:symbol/klines`) aggregated from settled trades and rendered via TradingView `lightweight-charts`.

### Authentication, Security & Notifications
- JWT Access + Refresh tokens with session tracking, rotation, and revocation (`sessions` table).
- **2FA TOTP (RFC 6238)** encrypted at rest with AES-256-GCM (`TOTP_ENCRYPTION_KEY`) and enforced on sensitive flows when enabled.
- **API Keys (`X-API-KEY`)** with scoped permissions (`READ`, `TRADE`) and SHA-256 hashed secrets.
- **Outbound Webhooks & Email Alerts**: User-managed HMAC-SHA256 webhooks (`/api/v1/webhooks` with SSRF URL validation, `X-HauCex-Signature`, and retry delivery logs) plus optional SMTP email notifications (`SMTP_HOST`, tested locally via Mailpit).
- Redis-backed distributed sliding/fixed-window rate limiting + WebSocket room authorization (`user:<userId>`).

### Wallet, Ledger & Local EVM Blockchain
- On-chain ERC-20 deposits via **ExchangeVault.sol** + **TokenFaucet.sol** (`DepositModal` + MetaMask Web3 flow) with block confirmation tracking.
- On-chain withdrawals (`WithdrawalRelayerService` guarded by per-chain Redis nonce locks) + free internal email transfers.
- Ledger reconciliation utility (`scripts/reconcile.ts`) checking DB invariants (`Wallet == SUM(LedgerEntry)`) and optional on-chain vault reserves.

### Admin Panel & Observability
- **Admin Control Panel**: Asset CRUD, Trading Pair CRUD & Open/Suspend controls, Withdrawal approval/rejection, System Treasury revenue overview, and immutable `AdminAuditLog` viewer.
- **OpenAPI / Swagger UI**: Interactive docs across all 20 NestJS controllers at [`/api/docs`](http://localhost:3000/api/docs).
- **Prometheus Metrics**: NestJS API at `GET /api/v1/metrics` and Go Engine at `:9100/metrics`.
- **Structured Logging**: JSON log output in Docker/production (`LOG_FORMAT=json`) and `pretty` locally with `AsyncLocalStorage` `requestId` synced with `X-Request-Id`.
- **Frontend UI**: Responsive dark trading terminal with full **English / Vietnamese (`EN / VI`)** internationalization.

---

## Repository Structure

```text
hau-cex/
├─ apps/
│  ├─ backend/                 # NestJS API + Background Worker + Prisma ORM + Unit/E2E tests
│  └─ web/                     # React + Vite + Tailwind + lightweight-charts frontend
├─ services/
│  └─ matching-engine/         # Go Matching Engine + Redis Streams + Prometheus metrics
├─ contracts/                  # Solidity ExchangeVault, TokenFaucet, MockERC20 & Hardhat scripts
├─ packages/
│  └─ shared-types/            # Shared TypeScript contracts & enums across backend/web
├─ scripts/                    # Demo reset, ledger reconciliation, bot liquidity & setup scripts
├─ docs/                       # System architecture, DB, API, message contract & roadmap docs
├─ .github/workflows/ci.yml    # Go, Hardhat, Backend, Web, and full Postgres+Redis+Engine E2E CI
├─ docker-compose.yml          # Full stack + optional "blockchain" profile
└─ .env.example                # Environment variable template
```

---

## Quick Start

### Prerequisites
- **Docker** & **Docker Compose** (recommended for full stack)
- **Node.js 22+**, **pnpm 11+**, **Go 1.24+** (for local host development / tests)

### 1. Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` to set non-empty values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `TOTP_ENCRYPTION_KEY` (64-char hex key, e.g. `openssl rand -hex 32`), and `TREASURY_USER_ID` (synced with the seeded `treasury@haucex.com` ID).

### 2. Start Full Stack with Docker Compose

Core stack (PostgreSQL, Redis, Matching Engine, Backend API, Backend Worker, Web UI):

```bash
pnpm start:build
```

With local Hardhat EVM node & auto-deployed `ExchangeVault` / `TokenFaucet` contracts:

```bash
docker compose --profile blockchain up -d --build
```

> After the first `contracts-deploy` run, check `contracts/deployments/localhost.json` and copy `ExchangeVault` / `TokenFaucet` into `EXCHANGE_VAULT_ADDRESS` / `TOKEN_FAUCET_ADDRESS` in `.env`, then run `docker compose up -d backend-api backend-worker`.

Default endpoints:
- **Web App**: http://localhost:5173
- **Swagger API Docs**: http://localhost:3000/api/docs
- **Backend Health**: http://localhost:3000/api/v1/health
- **API Metrics**: http://localhost:3000/api/v1/metrics
- **Engine Metrics**: http://localhost:9100/metrics

Start the optional monitoring & local SMTP stack (**Prometheus** + **Grafana** + **Mailpit**):

```bash
docker compose --profile monitoring up -d
# Prometheus: http://localhost:9090
# Grafana:    http://localhost:3001 (admin / admin, or anonymous viewer)
# Mailpit UI: http://localhost:8025 (set SMTP_HOST=mailpit in .env to capture emails)
```

Deploy & operate on a **Public EVM Testnet** (Ethereum Sepolia `11155111` or BSC Testnet `97`):

```bash
# 1. Verify RPC connectivity & deployer gas balance in .env
pnpm contracts:check-testnet --network sepolia

# 2. Deploy contracts (writes contracts/deployments/sepolia.json with startBlock)
pnpm --filter @hau-cex/contracts deploy:sepolia

# 3. Sync token contractAddress to PostgreSQL and point .env to testnet
cd apps/backend && NODE_PATH="$PWD/node_modules" ./node_modules/.bin/tsx ../../scripts/update-asset-contracts.ts --from-deployment sepolia
# Set BLOCKCHAIN_RPC_URL=<SEPOLIA_RPC_URL>, DOCKER_BLOCKCHAIN_RPC_URL="", BLOCKCHAIN_CHAIN_ID=11155111, BLOCKCHAIN_CONFIRMATIONS=3, BLOCKCHAIN_START_BLOCK=<startBlock>, EXCHANGE_VAULT_ADDRESS, TOKEN_FAUCET_ADDRESS in .env
```

---

## Demo Accounts & Liquidity Bot

Default seeded accounts (password for all accounts: `123456`):

| Email | Role | Seeded Balances |
| :--- | :--- | :--- |
| `alice@haucex.com` | `USER` | `7000` avail / `3000` locked `USDT`, `0.5` `BTC` |
| `bob@haucex.com` | `USER` | `5000` avail / `1998` locked `USDT`, `0.5` `BTC` |
| `admin@haucex.com` | `ADMIN` | Platform operator (no trading wallets) |
| `treasury@haucex.com` | `SYSTEM` | `1000000` `USDT` (collects trading fees) |

Run automated market-maker / taker bots against `BTC_USDT`:

```bash
pnpm bot:setup   # ensure BTC_USDT is opened and bots funded
pnpm bot         # run live quoting/matching loop (Ctrl+C to stop)
pnpm bot:clean   # cancel active bot orders
```

Full clean demo reset (re-seeds PostgreSQL and flushes Redis streams, orderbook caches, and `engine:snapshot:v1`):

```bash
bash scripts/reset-demo.sh
```

---

## Testing, Reconciliation & Verification

```bash
# 1. Go Matching Engine unit tests
pnpm test:engine

# 2. Smart Contract compile & Hardhat tests
pnpm contracts:compile && pnpm contracts:test

# 3. Backend lint, build & unit tests
pnpm lint:backend && pnpm build:backend && pnpm test:backend

# 4. Web TypeScript build & ESLint
pnpm build:web && pnpm lint:web

# 5. Backend End-to-End suite (requires running Postgres, Redis, Engine & Worker)
pnpm test:e2e:backend

# 6. Matching engine micro-benchmarks & API load benchmark
pnpm bench:engine
pnpm bench:load --mode=read --vus=4 --duration=10
pnpm bench:load --mode=mixed --vus=8 --duration=10
# Stress rate-limit saturation test (pushes past 600 req/min/route/IP guard):
# pnpm bench:load --mode=read --vus=10 --duration=8 --read-delay-ms=0
# Or run k6 via Docker:
# docker run --rm --network host -v "$PWD/tests/load:/scripts:ro" grafana/k6 run /scripts/k6-spot-load.js

# 7. Double-entry financial ledger reconciliation
cd apps/backend && NODE_PATH="$PWD/node_modules" ./node_modules/.bin/tsx ../../scripts/reconcile.ts --skip-chain
```

---

## Known Limitations

- **Local EVM Relayer Only**: `contracts/` targets a local Hardhat node (`chainId: 31337`) by default with a single hot-wallet signer (`HOT_WALLET_PRIVATE_KEY` / `DEPLOYER_PRIVATE_KEY`) — not hardened with MPC/multisig custody for mainnet funds.
- **Simulated Market Data**: Default liquidity and candlestick Klines come from internal user/bot settled trades rather than external exchange price feeds.
- **Rate Limits During Heavy Local Testing**: `POST /auth/login` limits rapid consecutive attempts per IP via Redis (`rl:*`); use `e2e-harness` or wait for window expiry when scripting repeated logins.

---

## Documentation

Detailed architectural and design specifications live in [docs/](docs):

- [docs/01-overview.md](docs/01-overview.md) & [docs/05-business-rules.md](docs/05-business-rules.md)
- [docs/06-system-architecture.md](docs/06-system-architecture.md)
- [docs/07-database-design.md](docs/07-database-design.md)
- [docs/08-api-design.md](docs/08-api-design.md)
- [docs/09-internal-message-contract.md](docs/09-internal-message-contract.md)
- [docs/10-matching-engine-design.md](docs/10-matching-engine-design.md)
- [docs/11-smart-contract-design.md](docs/11-smart-contract-design.md)
- [docs/12-test-plan.md](docs/12-test-plan.md) & [docs/13-implementation-roadmap.md](docs/13-implementation-roadmap.md)

## License

Intended for educational and internal engineering practice. See [LICENSE](LICENSE).
