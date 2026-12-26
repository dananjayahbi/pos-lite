-- Additive only: raw-material purchase-order lines live in a new table so
-- existing product lines and live data are untouched.

CREATE TABLE IF NOT EXISTS "purchase_order_raw_material_lines" (
  "id" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "rawMaterialId" TEXT NOT NULL,
  "rawMaterialNameSnapshot" TEXT NOT NULL,
  "rawMaterialUnitSnapshot" TEXT NOT NULL,
  "orderedQty" DECIMAL(12,4) NOT NULL,
  "expectedCostPrice" DECIMAL(12,2) NOT NULL,
  "receivedQty" DECIMAL(12,4) NOT NULL DEFAULT 0,
  "actualCostPrice" DECIMAL(12,2),
  "isFullyReceived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_order_raw_material_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "purchase_order_raw_material_lines_purchaseOrderId_idx"
  ON "purchase_order_raw_material_lines"("purchaseOrderId");

CREATE INDEX IF NOT EXISTS "purchase_order_raw_material_lines_rawMaterialId_idx"
  ON "purchase_order_raw_material_lines"("rawMaterialId");

DO $$
BEGIN
  ALTER TABLE "purchase_order_raw_material_lines"
    ADD CONSTRAINT "purchase_order_raw_material_lines_purchaseOrderId_fkey"
    FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "purchase_order_raw_material_lines"
    ADD CONSTRAINT "purchase_order_raw_material_lines_rawMaterialId_fkey"
    FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
