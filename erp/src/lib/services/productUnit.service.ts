import { prisma } from '@/lib/prisma';
import { ensureDefaultRawMaterialUnits } from '@/lib/services/rawMaterialUnit.service';
import {
  buildRawMaterialUnitCatalog,
  resolveRawMaterialUnitLabels,
  type RawMaterialUnitCatalog,
} from '@/lib/services/rawMaterialUnitCatalog.core';

export interface VariantUnitInfo {
  unit: string;
  unitName: string;
  unitShortLabel: string;
  unitAllowDecimal: boolean;
}

export async function readTenantVariantUnitCatalog(
  tenantId: string,
): Promise<RawMaterialUnitCatalog> {
  const rows = await prisma.rawMaterialUnit.findMany({
    where: { tenantId },
    select: {
      key: true,
      name: true,
      shortLabel: true,
      allowDecimal: true,
      isActive: true,
      deletedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  return buildRawMaterialUnitCatalog(rows);
}

export async function getTenantVariantUnitCatalog(
  tenantId: string,
): Promise<RawMaterialUnitCatalog> {
  await ensureDefaultRawMaterialUnits(tenantId);
  return readTenantVariantUnitCatalog(tenantId);
}

/**
 * Attach the tenant's current unit labels + decimal rule to variant payloads.
 * Stored variants only keep the stable unit key, so renames in Settings →
 * Units apply everywhere without rewriting product rows.
 */
export function mapVariantUnits<T extends { unit?: string | null }>(
  catalog: RawMaterialUnitCatalog,
  variants: readonly T[],
): Array<T & VariantUnitInfo> {
  return variants.map((variant) => {
    const unit = variant.unit?.trim() || 'UNITS';
    const info = resolveRawMaterialUnitLabels(catalog, unit);
    return {
      ...variant,
      unit,
      unitName: info.name,
      unitShortLabel: info.shortLabel,
      unitAllowDecimal: info.allowDecimal,
    };
  });
}

export async function attachVariantUnits<T extends { unit?: string | null }>(
  tenantId: string,
  variants: readonly T[],
): Promise<Array<T & VariantUnitInfo>> {
  if (variants.length === 0) return [];
  const catalog = await getTenantVariantUnitCatalog(tenantId);
  return mapVariantUnits(catalog, variants);
}

export async function getVariantUnitInfo(
  tenantId: string,
  unitKey: string | null | undefined,
): Promise<VariantUnitInfo> {
  const unit = unitKey?.trim() || 'UNITS';
  const catalog = await getTenantVariantUnitCatalog(tenantId);
  const info = resolveRawMaterialUnitLabels(catalog, unit);
  return {
    unit,
    unitName: info.name,
    unitShortLabel: info.shortLabel,
    unitAllowDecimal: info.allowDecimal,
  };
}

export async function findActiveUnitRow(tenantId: string, unitKey: string) {
  await ensureDefaultRawMaterialUnits(tenantId);
  return prisma.rawMaterialUnit.findFirst({
    where: { tenantId, key: unitKey, isActive: true, deletedAt: null },
    select: { id: true, key: true, name: true, shortLabel: true, allowDecimal: true },
  });
}
