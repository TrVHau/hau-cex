-- Migration: add_p3_time_in_force
-- P3-1: Support TimeInForce (GTC, IOC, FOK, POST_ONLY) on orders

CREATE TYPE "time_in_force" AS ENUM ('GTC', 'IOC', 'FOK', 'POST_ONLY');

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "time_in_force" "time_in_force" NOT NULL DEFAULT 'GTC';
