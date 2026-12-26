-- Packaging stock units now come from Settings → Units instead of the old
-- fixed PackagingUnit enum. Existing data is preserved:
--   PIECE -> UNITS (the built-in piece unit), ROLL/BOX/METER keep their keys.
-- Missing Roll / Box / Meter units are seeded for every existing tenant so
-- current packaging items keep resolving to a real active unit.

ALTER TABLE "packaging_items" ALTER COLUMN "unit" DROP DEFAULT;

ALTER TABLE "packaging_items"
  ALTER COLUMN "unit" TYPE TEXT
  USING (
    CASE "unit"::text
      WHEN 'PIECE' THEN 'UNITS'
      ELSE "unit"::text
    END
  );

ALTER TABLE "packaging_items" ALTER COLUMN "unit" SET DEFAULT 'UNITS';

INSERT INTO "raw_material_units" (
  "id",
  "tenantId",
  "key",
  "name",
  "shortLabel",
  "allowDecimal",
  "isActive",
  "createdAt",
  "updatedAt"
)
SELECT
  'seed_' || t."id" || '_' || u."key",
  t."id",
  u."key",
  u."name",
  u."shortLabel",
  false,
  true,
  NOW(),
  NOW()
FROM "tenants" t
CROSS JOIN (
  VALUES
    ('ROLL', 'Roll', 'roll'),
    ('BOX', 'Box', 'box'),
    ('METER', 'Meter', 'm')
) AS u("key", "name", "shortLabel")
ON CONFLICT ("tenantId", "key") DO NOTHING;
