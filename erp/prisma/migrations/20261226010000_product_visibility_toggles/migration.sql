-- Additive product-level visibility and low-stock alert switches.
-- Defaults are TRUE so every existing product stays visible on POS/Website
-- and keeps alerting, with no change to live rows.

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "showOnPos" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "showOnWebsite" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "lowStockAlertsEnabled" BOOLEAN NOT NULL DEFAULT true;
