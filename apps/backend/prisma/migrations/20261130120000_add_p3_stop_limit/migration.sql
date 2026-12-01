-- AlterEnum
ALTER TYPE "order_type" ADD VALUE 'STOP_LIMIT';

-- AlterEnum
ALTER TYPE "order_status" ADD VALUE 'TRIGGER_PENDING';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN "stop_price" DECIMAL(38,18);
