-- Additive only: optional payment method chosen for a purchase order.
-- Existing POs keep NULL and are unaffected.

ALTER TABLE "purchase_orders"
  ADD COLUMN IF NOT EXISTS "paymentMethodOptionId" TEXT;

DO $$
BEGIN
  ALTER TABLE "purchase_orders"
    ADD CONSTRAINT "purchase_orders_paymentMethodOptionId_fkey"
    FOREIGN KEY ("paymentMethodOptionId") REFERENCES "payment_method_options"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "purchase_orders_paymentMethodOptionId_idx"
  ON "purchase_orders"("paymentMethodOptionId");
