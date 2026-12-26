-- Product units + decimal quantities for product variants and sales/purchases.
-- Safe on live data: existing integer quantities are preserved as decimals and
-- existing variants default to the built-in whole-unit option.

ALTER TABLE "raw_material_units"
  ADD COLUMN IF NOT EXISTS "allowDecimal" BOOLEAN NOT NULL DEFAULT false;

UPDATE "raw_material_units"
SET "allowDecimal" = true
WHERE "key" IN ('KILOGRAMS', 'LITERS');

ALTER TABLE "product_variants"
  ADD COLUMN IF NOT EXISTS "unit" TEXT NOT NULL DEFAULT 'UNITS';

ALTER TABLE "product_variants"
  ALTER COLUMN "stockQuantity" TYPE DOUBLE PRECISION USING "stockQuantity"::double precision,
  ALTER COLUMN "lowStockThreshold" TYPE DOUBLE PRECISION USING "lowStockThreshold"::double precision;

ALTER TABLE "stock_movements"
  ALTER COLUMN "quantityDelta" TYPE DOUBLE PRECISION USING "quantityDelta"::double precision,
  ALTER COLUMN "quantityBefore" TYPE DOUBLE PRECISION USING "quantityBefore"::double precision,
  ALTER COLUMN "quantityAfter" TYPE DOUBLE PRECISION USING "quantityAfter"::double precision;

ALTER TABLE "batch_trackings"
  ALTER COLUMN "quantity" TYPE DOUBLE PRECISION USING "quantity"::double precision;

ALTER TABLE "production_logs"
  ALTER COLUMN "quantity" TYPE DOUBLE PRECISION USING "quantity"::double precision;

ALTER TABLE "stock_take_items"
  ALTER COLUMN "systemQuantity" TYPE DOUBLE PRECISION USING "systemQuantity"::double precision,
  ALTER COLUMN "countedQuantity" TYPE DOUBLE PRECISION USING "countedQuantity"::double precision,
  ALTER COLUMN "discrepancy" TYPE DOUBLE PRECISION USING "discrepancy"::double precision;

ALTER TABLE "sale_lines"
  ALTER COLUMN "quantity" TYPE DOUBLE PRECISION USING "quantity"::double precision;

ALTER TABLE "return_lines"
  ALTER COLUMN "quantity" TYPE DOUBLE PRECISION USING "quantity"::double precision;

ALTER TABLE "purchase_order_lines"
  ALTER COLUMN "orderedQty" TYPE DOUBLE PRECISION USING "orderedQty"::double precision,
  ALTER COLUMN "receivedQty" TYPE DOUBLE PRECISION USING "receivedQty"::double precision;

ALTER TABLE "delivery_lines"
  ALTER COLUMN "quantity" TYPE DOUBLE PRECISION USING "quantity"::double precision;

ALTER TABLE "deliveries"
  ALTER COLUMN "itemCount" TYPE DOUBLE PRECISION USING "itemCount"::double precision;
