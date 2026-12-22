-- Additive columns/updates for partial COD split sales.
-- Existing deliveries keep NULL and use the legacy goods + shipping calculation.

ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "codCollectableAmount" DECIMAL(12, 2);

-- COD can now be one leg of a split sale (for example Bank Transfer + COD).
-- The previous forced-false value is no longer a business rule.
UPDATE "payment_method_options"
SET "allowSplit" = true,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "behavior" = 'COD'
  AND "allowSplit" = false;
