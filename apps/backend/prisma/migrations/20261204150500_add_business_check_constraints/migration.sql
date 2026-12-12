-- Add database-level invariants for financial and order state.
-- The constraint-name guards keep this migration safe for databases where
-- prisma/add-contrains.sql was previously applied manually.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_trading_pairs_diff_assets'
  ) THEN
    ALTER TABLE "trading_pairs"
      ADD CONSTRAINT "chk_trading_pairs_diff_assets"
      CHECK ("base_asset_id" <> "quote_asset_id");
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_wallets_available_positive'
  ) THEN
    ALTER TABLE "wallets"
      ADD CONSTRAINT "chk_wallets_available_positive"
      CHECK ("available_balance" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_wallets_locked_positive'
  ) THEN
    ALTER TABLE "wallets"
      ADD CONSTRAINT "chk_wallets_locked_positive"
      CHECK ("locked_balance" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_quantity_positive'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_quantity_positive"
      CHECK ("quantity" > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_price_positive'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_price_positive"
      CHECK ("price" > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_filled_positive'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_filled_positive"
      CHECK ("filled_quantity" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_remaining_positive'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_remaining_positive"
      CHECK ("remaining_quantity" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_remaining_locked_positive'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_remaining_locked_positive"
      CHECK ("remaining_locked_amount" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_quantity_invariant'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "chk_orders_quantity_invariant"
      CHECK ("filled_quantity" + "remaining_quantity" = "quantity");
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_trades_executed_quantity_positive'
  ) THEN
    ALTER TABLE "trades"
      ADD CONSTRAINT "chk_trades_executed_quantity_positive"
      CHECK ("executed_quantity" > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_trades_execution_price_positive'
  ) THEN
    ALTER TABLE "trades"
      ADD CONSTRAINT "chk_trades_execution_price_positive"
      CHECK ("execution_price" > 0);
  END IF;
END $$;
