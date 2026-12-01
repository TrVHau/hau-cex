-- Migration: add_p2_features
-- P2: Market Orders (OrderType, nullable price, quoteBudget), Asset Withdrawal Rules, Processing WithdrawalStatus

CREATE TYPE "order_type" AS ENUM ('LIMIT', 'MARKET');

ALTER TYPE "withdrawal_status" ADD VALUE IF NOT EXISTS 'PROCESSING';

ALTER TABLE "assets"
  ADD COLUMN IF NOT EXISTS "withdrawal_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "withdrawal_fee" DECIMAL(38, 18) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "min_withdrawal" DECIMAL(38, 18) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "daily_withdrawal_limit" DECIMAL(38, 18);

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "type" "order_type" NOT NULL DEFAULT 'LIMIT',
  ADD COLUMN IF NOT EXISTS "quote_budget" DECIMAL(38, 18),
  ALTER COLUMN "price" DROP NOT NULL;

ALTER TABLE "withdrawals"
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMPTZ(6);
