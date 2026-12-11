-- Extend ledger_entry_type enum with WITHDRAWAL_FEE for treasury withdrawal fee revenue
ALTER TYPE "ledger_entry_type" ADD VALUE IF NOT EXISTS 'WITHDRAWAL_FEE';
