-- AlterEnum
ALTER TYPE "order_type" ADD VALUE IF NOT EXISTS 'TRAILING_STOP';

-- AlterTable
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "oco_group_id" UUID,
  ADD COLUMN IF NOT EXISTS "linked_order_id" UUID,
  ADD COLUMN IF NOT EXISTS "callback_rate" DECIMAL(10,4),
  ADD COLUMN IF NOT EXISTS "activation_price" DECIMAL(38,18),
  ADD COLUMN IF NOT EXISTS "trailing_extreme_price" DECIMAL(38,18);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_orders_oco_group_id" ON "orders"("oco_group_id");

-- CreateTable
CREATE TABLE IF NOT EXISTS "webhook_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "secret" VARCHAR(128) NOT NULL,
    "events" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pk_webhook_subscriptions" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "event_type" VARCHAR(60) NOT NULL,
    "payload" JSONB NOT NULL,
    "status_code" INTEGER,
    "attempt_count" INTEGER NOT NULL DEFAULT 1,
    "last_error" TEXT,
    "delivered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_webhook_deliveries" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_webhook_subscriptions_user_active" ON "webhook_subscriptions"("user_id", "is_active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_webhook_deliveries_sub_delivered" ON "webhook_deliveries"("subscription_id", "delivered_at" DESC);

-- AddForeignKey
ALTER TABLE "webhook_subscriptions" ADD CONSTRAINT "fk_webhook_subscriptions_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "fk_webhook_deliveries_sub" FOREIGN KEY ("subscription_id") REFERENCES "webhook_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
