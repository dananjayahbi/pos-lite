-- Tenant-scoped custom health concerns. Additive only: the legacy
-- products."healthConcerns" enum column is kept untouched for rollback and
-- existing values are copied into the new relation table.
CREATE TABLE IF NOT EXISTS "health_concerns" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "health_concerns_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "health_concerns_tenantId_name_key"
    ON "health_concerns"("tenantId", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "health_concerns_tenantId_slug_key"
    ON "health_concerns"("tenantId", "slug");

CREATE INDEX IF NOT EXISTS "health_concerns_tenantId_idx"
    ON "health_concerns"("tenantId");

CREATE TABLE IF NOT EXISTS "product_health_concerns" (
    "productId" TEXT NOT NULL,
    "concernId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_health_concerns_pkey" PRIMARY KEY ("productId", "concernId")
);

CREATE INDEX IF NOT EXISTS "product_health_concerns_concernId_idx"
    ON "product_health_concerns"("concernId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'health_concerns_tenantId_fkey'
    ) THEN
        ALTER TABLE "health_concerns"
            ADD CONSTRAINT "health_concerns_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'product_health_concerns_productId_fkey'
    ) THEN
        ALTER TABLE "product_health_concerns"
            ADD CONSTRAINT "product_health_concerns_productId_fkey"
            FOREIGN KEY ("productId") REFERENCES "products"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'product_health_concerns_concernId_fkey'
    ) THEN
        ALTER TABLE "product_health_concerns"
            ADD CONSTRAINT "product_health_concerns_concernId_fkey"
            FOREIGN KEY ("concernId") REFERENCES "health_concerns"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Seed each existing tenant with the legacy default taxonomy unless that
-- tenant already has a concern with the same slug.
INSERT INTO "health_concerns" ("id", "tenantId", "name", "slug", "sortOrder", "createdAt", "updatedAt")
SELECT
    'hc_' || substr(md5(t."id" || ':' || v.slug), 1, 16),
    t."id",
    v.name,
    v.slug,
    v.sort_order,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "tenants" t
CROSS JOIN (VALUES
    ('JOINT_PAIN', 'Joint Pain', 0),
    ('SKIN_CARE', 'Skin Care', 1),
    ('DIGESTIVE_HEALTH', 'Digestive Health', 2),
    ('STRESS_RELIEF', 'Stress Relief', 3),
    ('IMMUNITY', 'Immunity', 4),
    ('HAIR_CARE', 'Hair Care', 5),
    ('RESPIRATORY', 'Respiratory', 6),
    ('CARDIOVASCULAR', 'Cardiovascular', 7),
    ('WOMENS_HEALTH', 'Women''s Health', 8),
    ('MENS_HEALTH', 'Men''s Health', 9),
    ('CHILD_HEALTH', 'Child Health', 10),
    ('SLEEP_SUPPORT', 'Sleep Support', 11),
    ('ENERGY_VITALITY', 'Energy & Vitality', 12),
    ('DIABETES_SUPPORT', 'Diabetes Support', 13),
    ('LIVER_KIDNEY_HEALTH', 'Liver & Kidney Health', 14),
    ('WEIGHT_MANAGEMENT', 'Weight Management', 15),
    ('ORAL_CARE', 'Oral Care', 16),
    ('EYE_HEALTH', 'Eye Health', 17)
) AS v(slug, name, sort_order)
ON CONFLICT ("tenantId", "slug") DO NOTHING;

-- Copy existing product enum assignments into the new relation table.
INSERT INTO "product_health_concerns" ("productId", "concernId")
SELECT DISTINCT p."id", hc."id"
FROM "products" p
CROSS JOIN LATERAL unnest(p."healthConcerns") AS legacy(value)
JOIN "health_concerns" hc
  ON hc."tenantId" = p."tenantId"
 AND hc."slug" = legacy.value::text
ON CONFLICT ("productId", "concernId") DO NOTHING;
