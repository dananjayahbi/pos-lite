-- Payment accounts: per-method defaults and provider fees.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER' BEFORE 'SPLIT';
ALTER TYPE "PaymentLegMethod" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER' BEFORE 'LANKAQR';

-- New ledger sources for money received outside a POS/ERP sale.
ALTER TYPE "PaymentEntrySource" ADD VALUE IF NOT EXISTS 'PAYHERE_ORDER_PAYMENT';
ALTER TYPE "PaymentEntrySource" ADD VALUE IF NOT EXISTS 'COURIER_COD_SETTLEMENT';

ALTER TABLE "payment_accounts"
  ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "feePercent" DECIMAL(5, 2) NOT NULL DEFAULT 0;

CREATE INDEX "payment_accounts_tenantId_type_isDefault_idx"
  ON "payment_accounts"("tenantId", "type", "isDefault");

-- One delivery per sale (nullable saleId, so unrelated manual deliveries are
-- unaffected). Guards the "single delivery per sale" rule at the database.
CREATE UNIQUE INDEX "deliveries_saleId_key" ON "deliveries"("saleId");
