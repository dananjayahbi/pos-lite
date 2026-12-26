-- Additive only: payment method direction (INBOUND / OUTBOUND / BOTH).
-- Existing system/custom methods get a safe default:
--   Cash + Bank Transfer -> BOTH
--   Card / LankaQR / Digital Gateway / COD -> INBOUND

DO $$
BEGIN
  CREATE TYPE "PaymentMethodDirection" AS ENUM ('INBOUND', 'OUTBOUND', 'BOTH');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payment_method_options'
      AND column_name = 'direction'
  ) THEN
    ALTER TABLE "payment_method_options"
      ADD COLUMN "direction" "PaymentMethodDirection" NOT NULL DEFAULT 'INBOUND';

    UPDATE "payment_method_options"
    SET "direction" = CASE
      WHEN "behavior" IN ('CASH', 'BANK_TRANSFER') THEN 'BOTH'::"PaymentMethodDirection"
      ELSE 'INBOUND'::"PaymentMethodDirection"
    END;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "payment_method_options_tenantId_direction_idx"
  ON "payment_method_options"("tenantId", "direction");
