-- Tenant-configurable payment methods / gateways + exact payment-account legs.
-- Additive only: legacy PaymentMethod / PaymentLegMethod enums and all live
-- sale, payment and return rows stay untouched. New nullable links let new sales
-- and returns reference a tenant's system or custom method and the actual
-- account that received / refunded the money.

DO $$
BEGIN
    CREATE TYPE "PaymentMethodBehavior" AS ENUM (
        'CASH',
        'CARD',
        'BANK_TRANSFER',
        'LANKAQR',
        'DIGITAL_GATEWAY'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "payment_method_options" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "behavior" "PaymentMethodBehavior" NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "requiresReference" BOOLEAN NOT NULL DEFAULT false,
    "allowSplit" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_method_options_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_method_options_tenantId_code_key"
    ON "payment_method_options"("tenantId", "code");

CREATE UNIQUE INDEX IF NOT EXISTS "payment_method_options_tenantId_name_key"
    ON "payment_method_options"("tenantId", "name");

CREATE INDEX IF NOT EXISTS "payment_method_options_tenantId_isActive_sortOrder_idx"
    ON "payment_method_options"("tenantId", "isActive", "sortOrder");

CREATE TABLE IF NOT EXISTS "payment_method_accounts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "methodId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_method_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_method_accounts_methodId_accountId_key"
    ON "payment_method_accounts"("methodId", "accountId");

CREATE INDEX IF NOT EXISTS "payment_method_accounts_tenantId_idx"
    ON "payment_method_accounts"("tenantId");

CREATE INDEX IF NOT EXISTS "payment_method_accounts_methodId_isDefault_idx"
    ON "payment_method_accounts"("methodId", "isDefault");

ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "paymentMethodOptionId" TEXT;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "paymentMethodNameSnapshot" TEXT;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "paymentMethodOptionId" TEXT;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "paymentMethodNameSnapshot" TEXT;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "accountId" TEXT;
ALTER TABLE "returns" ADD COLUMN IF NOT EXISTS "refundMethodOptionId" TEXT;
ALTER TABLE "returns" ADD COLUMN IF NOT EXISTS "refundMethodNameSnapshot" TEXT;
ALTER TABLE "returns" ADD COLUMN IF NOT EXISTS "refundAccountId" TEXT;

CREATE INDEX IF NOT EXISTS "sales_paymentMethodOptionId_idx"
    ON "sales"("paymentMethodOptionId");
CREATE INDEX IF NOT EXISTS "payments_paymentMethodOptionId_idx"
    ON "payments"("paymentMethodOptionId");
CREATE INDEX IF NOT EXISTS "payments_accountId_idx"
    ON "payments"("accountId");
CREATE INDEX IF NOT EXISTS "returns_refundMethodOptionId_idx"
    ON "returns"("refundMethodOptionId");
CREATE INDEX IF NOT EXISTS "returns_refundAccountId_idx"
    ON "returns"("refundAccountId");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_method_options_tenantId_fkey') THEN
        ALTER TABLE "payment_method_options"
            ADD CONSTRAINT "payment_method_options_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_method_accounts_tenantId_fkey') THEN
        ALTER TABLE "payment_method_accounts"
            ADD CONSTRAINT "payment_method_accounts_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_method_accounts_methodId_fkey') THEN
        ALTER TABLE "payment_method_accounts"
            ADD CONSTRAINT "payment_method_accounts_methodId_fkey"
            FOREIGN KEY ("methodId") REFERENCES "payment_method_options"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_method_accounts_accountId_fkey') THEN
        ALTER TABLE "payment_method_accounts"
            ADD CONSTRAINT "payment_method_accounts_accountId_fkey"
            FOREIGN KEY ("accountId") REFERENCES "payment_accounts"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_paymentMethodOptionId_fkey') THEN
        ALTER TABLE "sales"
            ADD CONSTRAINT "sales_paymentMethodOptionId_fkey"
            FOREIGN KEY ("paymentMethodOptionId") REFERENCES "payment_method_options"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_paymentMethodOptionId_fkey') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "payments_paymentMethodOptionId_fkey"
            FOREIGN KEY ("paymentMethodOptionId") REFERENCES "payment_method_options"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_accountId_fkey') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "payments_accountId_fkey"
            FOREIGN KEY ("accountId") REFERENCES "payment_accounts"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'returns_refundMethodOptionId_fkey') THEN
        ALTER TABLE "returns"
            ADD CONSTRAINT "returns_refundMethodOptionId_fkey"
            FOREIGN KEY ("refundMethodOptionId") REFERENCES "payment_method_options"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'returns_refundAccountId_fkey') THEN
        ALTER TABLE "returns"
            ADD CONSTRAINT "returns_refundAccountId_fkey"
            FOREIGN KEY ("refundAccountId") REFERENCES "payment_accounts"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Seed the four system methods for every existing tenant (idempotent).
INSERT INTO "payment_method_options" (
    "id", "tenantId", "code", "name", "behavior", "isSystem", "isActive",
    "requiresReference", "allowSplit", "sortOrder", "createdAt", "updatedAt"
)
SELECT
    'pmo_' || substr(md5(t."id" || ':' || v.code), 1, 24),
    t."id",
    v.code,
    v.name,
    v.behavior::"PaymentMethodBehavior",
    true,
    true,
    false,
    true,
    v.sort_order,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "tenants" t
CROSS JOIN (VALUES
    ('CASH', 'Cash', 'CASH', 1),
    ('CARD', 'Card', 'CARD', 2),
    ('BANK_TRANSFER', 'Bank Transfer', 'BANK_TRANSFER', 3),
    ('LANKAQR', 'LankaQR', 'LANKAQR', 4)
) AS v(code, name, behavior, sort_order)
ON CONFLICT ("tenantId", "code") DO NOTHING;

-- Map existing accounts to their default system method so current sales
-- behaviour is preserved without manual re-configuration.
INSERT INTO "payment_method_accounts" (
    "id", "tenantId", "methodId", "accountId", "isDefault", "createdAt"
)
SELECT
    'pma_' || substr(md5(a."tenantId" || ':' || m."code" || ':' || a."id"), 1, 24),
    a."tenantId",
    m."id",
    a."id",
    a."isDefault",
    CURRENT_TIMESTAMP
FROM "payment_accounts" a
JOIN "payment_method_options" m
  ON m."tenantId" = a."tenantId"
 AND m."code" = CASE a."type"::text
        WHEN 'CASH' THEN 'CASH'
        WHEN 'CREDIT_CARD' THEN 'CARD'
        WHEN 'BANK' THEN 'BANK_TRANSFER'
        WHEN 'PAYMENT_GATEWAY' THEN 'LANKAQR'
        ELSE NULL
    END
WHERE m."code" IS NOT NULL
ON CONFLICT ("methodId", "accountId") DO NOTHING;

-- Backfill method links for existing core-tender rows. Legacy rows remain
-- fully readable even if their links stay null (split/credit sales).
UPDATE "sales" s
SET "paymentMethodOptionId" = m."id",
    "paymentMethodNameSnapshot" = m."name"
FROM "payment_method_options" m
WHERE m."tenantId" = s."tenantId"
  AND s."paymentMethod" IS NOT NULL
  AND m."code" = s."paymentMethod"::text
  AND s."paymentMethod"::text IN ('CASH', 'CARD', 'BANK_TRANSFER', 'LANKAQR')
  AND s."paymentMethodOptionId" IS NULL;

UPDATE "payments" p
SET "paymentMethodOptionId" = m."id",
    "paymentMethodNameSnapshot" = m."name"
FROM "sales" s, "payment_method_options" m
WHERE p."saleId" = s."id"
  AND m."tenantId" = s."tenantId"
  AND p."method"::text IN ('CASH', 'CARD', 'BANK_TRANSFER', 'LANKAQR')
  AND m."code" = p."method"::text
  AND p."paymentMethodOptionId" IS NULL;
