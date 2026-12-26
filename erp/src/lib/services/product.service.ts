/**
 * Product Service Layer — sole entry point for all catalog read/write operations.
 *
 * IMPORTANT: This module never strips costPrice from variant data. The responsibility
 * for omitting costPrice from API responses rests entirely with the Route Handler.
 * This separation keeps the service layer usable in server-side contexts (reports,
 * PDF generation) where the full data is legitimately needed.
 */

import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import type { ProductSource, TaxRule } from '@/generated/prisma/client';
import { resolveHealthConcernIds } from '@/lib/services/healthConcerns.service';
import { createAuditLog, writeAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { ApiError } from '@/lib/api/errors';
import { findNearDuplicateCategoryName, normalizeCategoryName } from '@/lib/categories/categoryName.core';
import { assertProductHasNoStock } from '@/lib/services/productDelete.core';
import { adjustStockInTx } from '@/lib/services/inventory.service';
import { resolveOpeningStockQuantity } from '@/lib/services/openingStock.core';
import { matchesStockStatusFilter, type StockStateVariant } from '@/lib/inventory/stockState';
import { generateBarcode } from '@/lib/barcode';
import {
  attachVariantUnits,
  getTenantVariantUnitCatalog,
} from '@/lib/services/productUnit.service';
import {
  formatQuantity,
  isValidQuantityForUnit,
  quantityValidationMessage,
  roundQuantity,
} from '@/lib/units/quantity.core';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';
import {
  brandAuditSnapshot,
  categoryAuditSnapshot,
  changedAuditFields,
} from '@/lib/catalog/catalogAudit.core';

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Products carry tenant-scoped concern links; keep the legacy `healthConcerns`
 * response key as the linked concern ids so existing UI/service consumers work.
 */
function withHealthConcerns<
  T extends {
    healthConcernLinks?: Array<{
      concernId: string;
      concern?: { id: string; name: string; slug: string; sortOrder: number } | null;
    }>;
  },
>(product: T) {
  const { healthConcernLinks = [], ...rest } = product;
  return {
    ...rest,
    healthConcerns: healthConcernLinks.map((link) => link.concernId),
    healthConcernDetails: healthConcernLinks
      .map((link) => link.concern)
      .filter((concern): concern is NonNullable<typeof concern> => Boolean(concern)),
  };
}

const PRODUCT_CONCERN_INCLUDE = {
  healthConcernLinks: {
    include: { concern: true },
    orderBy: { concern: { sortOrder: 'asc' as const } },
  },
} as const;

/** Minimal client surface needed to reserve a barcode (works inside a tx). */
type BarcodeAllocationClient = Pick<Prisma.TransactionClient, 'productVariant'>;

/**
 * Reserves a tenant-unique EAN-13 barcode.
 *
 * Generation happens on the server (never in the browser) so the value that is
 * stored is the value that gets printed. `taken` lets a batch allocation avoid
 * colliding with itself before the rows are written.
 */
export async function allocateBarcode(
  client: BarcodeAllocationClient,
  tenantId: string,
  taken: Set<string> = new Set(),
): Promise<string> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = generateBarcode();
    if (taken.has(candidate)) continue;

    const existing = await client.productVariant.findFirst({
      where: { tenantId, barcode: candidate },
      select: { id: true },
    });

    if (!existing) {
      taken.add(candidate);
      return candidate;
    }
  }

  throw new Error('Could not allocate a unique barcode');
}

// ── Input Types ──────────────────────────────────────────────────────────────

export interface ProductFilters {
  search?: string | undefined;
  categoryId?: string | undefined;
  categoryIds?: string[] | undefined;
  brandId?: string | undefined;
  brandIds?: string[] | undefined;
  /** Variant forms to match (OIL, POWDER, ...); a product matches when any live variant has one. */
  forms?: string[] | undefined;
  /** Inventory stock-state filter, applied before pagination (shared rule). */
  stockStatus?: 'low_stock' | 'out_of_stock' | undefined;
  /** Fetch a specific set of products by ID (used to hydrate pickers). */
  ids?: string[] | undefined;
  isArchived?: boolean | undefined;
  /** When true, return only products enabled for the POS channel. */
  showOnPos?: boolean | undefined;
  /**
   * M02-03 — opt-in "Deleted" view: when true, return ONLY soft-deleted
   * products (deletedAt != null). The default (false/undefined) keeps the
   * hard `deletedAt: null` filter that every other caller relies on.
   */
  includeDeleted?: boolean | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface CreateProductInput {
  name: string;
  description?: string | undefined;
  categoryId: string;
  brandId?: string | undefined;
  tags?: string[] | undefined;
  taxRule?: TaxRule | undefined;
  mainImageUrl?: string | null | undefined;
  mainImageThumbnailUrl?: string | null | undefined;
  activeIngredients?: string | null | undefined;
  usageInstructions?: string | null | undefined;
  healthBenefits?: string | null | undefined;
  safetyPrecautions?: string | null | undefined;
  healthConcerns?: string[] | undefined;
  productSource?: ProductSource | undefined;
  showOnPos?: boolean | undefined;
  showOnWebsite?: boolean | undefined;
  lowStockAlertsEnabled?: boolean | undefined;
}

export interface UpdateProductInput {
  name?: string | undefined;
  description?: string | undefined;
  categoryId?: string | undefined;
  brandId?: string | null | undefined;
  tags?: string[] | undefined;
  taxRule?: TaxRule | undefined;
  isArchived?: boolean | undefined;
  mainImageUrl?: string | null | undefined;
  mainImageThumbnailUrl?: string | null | undefined;
  activeIngredients?: string | null | undefined;
  usageInstructions?: string | null | undefined;
  healthBenefits?: string | null | undefined;
  safetyPrecautions?: string | null | undefined;
  healthConcerns?: string[] | undefined;
  productSource?: ProductSource | undefined;
  showOnPos?: boolean | undefined;
  showOnWebsite?: boolean | undefined;
  lowStockAlertsEnabled?: boolean | undefined;
}

export interface CreateVariantInput {
  sku?: string | undefined;
  barcode?: string | undefined;
  form?: string | undefined;
  packSize?: string | undefined;
  unit?: string | undefined;
  costPrice: number;
  retailPrice: number;
  wholesalePrice?: number | undefined;
  stockQuantity?: number | undefined;
  initialStock?: number | undefined;
  lowStockThreshold?: number | undefined;
  imageUrls?: string[] | undefined;
  thumbnailImageUrls?: string[] | undefined;
}

export interface UpdateVariantInput {
  sku?: string | undefined;
  barcode?: string | null | undefined;
  form?: string | null | undefined;
  packSize?: string | null | undefined;
  unit?: string | undefined;
  costPrice?: number | undefined;
  retailPrice?: number | undefined;
  wholesalePrice?: number | null | undefined;
  stockQuantity?: number | undefined;
  lowStockThreshold?: number | undefined;
  imageUrls?: string[] | undefined;
  thumbnailImageUrls?: string[] | undefined;
}

export interface CreateCategoryInput {
  name: string;
  description?: string | null;
  sortOrder?: number;
  imageUrl?: string | null;
}

export interface UpdateCategoryInput {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  imageUrl?: string | null;
}

export interface CreateBrandInput {
  name: string;
  description?: string | null;
  logoUrl?: string;
}

export interface UpdateBrandInput {
  name?: string;
  description?: string | null;
  logoUrl?: string | null;
}

// ── SKU Generation (private) ─────────────────────────────────────────────────

function generateSku(brandName: string | null, form: string | undefined | null, packSize: string | undefined | null): string {
  const brandCode = brandName ? brandName.replace(/\s/g, '').slice(0, 4).toUpperCase() : 'GEN';
  const formCode = form ? form.replace(/\s/g, '').slice(0, 3).toUpperCase() : 'UNI';
  const packCode = packSize ? packSize.replace(/\s/g, '').slice(0, 4).toUpperCase() : 'OS';
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${brandCode}-${formCode}-${packCode}-${random}`;
}

// ── Product Functions ────────────────────────────────────────────────────────

export async function getAllProducts(tenantId: string, filters: ProductFilters = {}) {
  const { search, categoryId, categoryIds, brandId, brandIds, forms, stockStatus, ids, isArchived, showOnPos, includeDeleted, page = 1, limit = 20 } = filters;

  // M02-03: `includeDeleted` flips the hard filter into the "Deleted" view —
  // ONLY soft-deleted rows. Default behavior (deletedAt: null) is unchanged.
  const where: Prisma.ProductWhereInput = {
    tenantId,
    deletedAt: includeDeleted ? { not: null } : null,
  };

  if (ids && ids.length > 0) {
    where.id = { in: ids };
  }

  if (search) {
    // In the deleted view the variants are soft-deleted too, so the variant
    // sub-conditions must not re-filter them by deletedAt: null.
    const variantSearch = includeDeleted ? {} : { deletedAt: null };
    where.OR = [
      { name: { contains: search, mode: 'insensitive' as const } },
      { variants: { some: { sku: { contains: search, mode: 'insensitive' as const }, ...variantSearch } } },
      { variants: { some: { barcode: { contains: search, mode: 'insensitive' as const }, ...variantSearch } } },
    ];
  }

  if (categoryIds && categoryIds.length > 0) {
    where.categoryId = { in: categoryIds };
  } else if (categoryId) {
    where.categoryId = categoryId;
  }

  if (brandIds && brandIds.length > 0) {
    where.brandId = { in: brandIds };
  } else if (brandId) {
    where.brandId = brandId;
  }

  if (forms && forms.length > 0) {
    // The form is a variant attribute, so a product matches when any of its
    // live variants uses one of the selected forms (ARGUS #141). This is a
    // real query filter now, not just a URL chip. Matching is case-insensitive
    // because historical imports stored lowercase form values.
    where.variants = {
      some: {
        OR: forms.map((form) => ({
          form: { equals: form, mode: 'insensitive' as const },
        })),
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
    };
  }

  if (isArchived !== undefined) {
    where.isArchived = isArchived;
  }

  if (showOnPos !== undefined) {
    where.showOnPos = showOnPos;
  }

  if (stockStatus) {
    // Prisma cannot compare two columns, so the shared stock-state rule is
    // evaluated over the tenant's live variants and the matching product IDs
    // are pushed into the query BEFORE pagination. This keeps `total`,
    // `totalPages` and the page rows consistent (ARGUS #142).
    const variants = await prisma.productVariant.findMany({
      where: {
        tenantId,
        deletedAt: null,
        product: { tenantId, deletedAt: null },
      },
      select: { productId: true, stockQuantity: true, lowStockThreshold: true },
    });

    const variantsByProduct = new Map<string, StockStateVariant[]>();
    for (const variant of variants) {
      const list = variantsByProduct.get(variant.productId);
      if (list) list.push(variant);
      else variantsByProduct.set(variant.productId, [variant]);
    }

    const matchingIds = [...variantsByProduct.entries()]
      .filter(([, productVariants]) => matchesStockStatusFilter(productVariants, stockStatus))
      .map(([productId]) => productId);

    // A product with no live variants can never be sold, so the shared rule
    // calls it out of stock. It has no variant rows to appear in the map above,
    // so include it explicitly and keep the filter in step with the badge
    // (ARGUS #153).
    if (stockStatus === 'out_of_stock') {
      const emptyProducts = await prisma.product.findMany({
        where: { AND: [where, { variants: { none: { deletedAt: null } } }] },
        select: { id: true },
      });
      for (const product of emptyProducts) matchingIds.push(product.id);
    }

    const currentIds = (where.id as { in?: string[] } | undefined)?.in;
    const matchingSet = new Set(matchingIds);
    where.id = {
      in: currentIds ? currentIds.filter((id) => matchingSet.has(id)) : matchingIds,
    };
  }

  const [products, total, variantTotal] = await Promise.all([
    prisma.product.findMany({
      where,
      include: {
        category: { select: { id: true, name: true } },
        brand: { select: { id: true, name: true } },
        variants: {
          // Mirror the product-level filter: the Deleted view shows the
          // soft-deleted variants (so SKU/stock are visible before restore).
          where: { deletedAt: includeDeleted ? { not: null } : null },
          // Deterministic variant order (matches `getProductById`). Without an
          // explicit orderBy Postgres returns variants in arbitrary physical
          // order, so list consumers (POS/QA fixtures) that pick "the first
          // variant" could resolve a different row on every call. The `id`
          // tiebreaker matters because seeded variants often share a createdAt.
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            sku: true,
            barcode: true,
            form: true,
            packSize: true,
            unit: true,
            stockQuantity: true,
            lowStockThreshold: true,
            imageUrls: true,
            thumbnailImageUrls: true,
            retailPrice: true,
            costPrice: true,
            // Batch/expiry summary (doc 30) — surfaced in inventory lists.
            batchTrackings: {
              where: { quantity: { gt: 0 } },
              select: { id: true, batchNumber: true, expiryDate: true, quantity: true },
              orderBy: { receivedAt: 'desc' },
            },
          },
        },
        _count: {
          select: {
            variants: { where: { deletedAt: includeDeleted ? { not: null } : null } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.count({ where }),
    // Variant rows are what lists and label printing actually show, so expose a
    // faithful variant total for the same product filter (ARGUS #158). The
    // relation filter reuses `where`, keeping the two totals consistent.
    prisma.productVariant.count({
      where: {
        tenantId,
        deletedAt: includeDeleted ? { not: null } : null,
        product: where,
      },
    }),
  ]);

  const catalog = await getTenantVariantUnitCatalog(tenantId);
  const mappedProducts = products.map((product) => ({
    ...product,
    variants: product.variants.map((variant) => {
      const unit = variant.unit?.trim() || 'UNITS';
      const info = resolveRawMaterialUnitLabels(catalog, unit);
      return {
        ...variant,
        unit,
        unitName: info.name,
        unitShortLabel: info.shortLabel,
        unitAllowDecimal: info.allowDecimal,
      };
    }),
  }));

  return { products: mappedProducts, total, variantTotal };
}

/**
 * ARGUS #1146: purchase cost and wholesale price are commercially sensitive.
 * Routes serving catalogue/POS payloads strip both unless the caller holds
 * `product:view_cost_price`. Kept here so every product payload uses one rule.
 */
export function omitVariantCostFields<
  T extends { costPrice?: unknown; wholesalePrice?: unknown },
>(variant: T): Omit<T, 'costPrice' | 'wholesalePrice'> {
  const rest: Record<string, unknown> = { ...variant };
  delete rest.costPrice;
  delete rest.wholesalePrice;
  return rest as Omit<T, 'costPrice' | 'wholesalePrice'>;
}

export async function getProductById(tenantId: string, productId: string) {
  const product = await prisma.product.findUnique({
    where: { id: productId, deletedAt: null },
    include: {
      category: true,
      brand: true,
      variants: { where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      ...PRODUCT_CONCERN_INCLUDE,
    },
  });

  if (!product || product.tenantId !== tenantId) {
    throw new Error('Product not found');
  }

  const enriched = {
    ...withHealthConcerns(product),
    variants: await attachVariantUnits(tenantId, product.variants),
  };
  return enriched as unknown as ReturnType<typeof withHealthConcerns<typeof product>>;
}

export async function createProduct(tenantId: string, actorId: string, data: CreateProductInput) {
  const concernIds = await resolveHealthConcernIds(tenantId, data.healthConcerns ?? []);
  const product = await prisma.product.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description ?? null,
      categoryId: data.categoryId,
      brandId: data.brandId ?? null,
      tags: data.tags ?? [],
      taxRule: data.taxRule ?? 'STANDARD_VAT',
      mainImageUrl: data.mainImageUrl ?? null,
      mainImageThumbnailUrl: data.mainImageThumbnailUrl ?? null,
      activeIngredients: data.activeIngredients ?? null,
      usageInstructions: data.usageInstructions ?? null,
      healthBenefits: data.healthBenefits ?? null,
      safetyPrecautions: data.safetyPrecautions ?? null,
      productSource: data.productSource ?? 'MANUFACTURED',
      showOnPos: data.showOnPos ?? true,
      showOnWebsite: data.showOnWebsite ?? true,
      lowStockAlertsEnabled: data.lowStockAlertsEnabled ?? true,
      ...(concernIds.length > 0 && {
        healthConcernLinks: {
          create: concernIds.map((concernId) => ({ concernId })),
        },
      }),
    },
    include: {
      category: { select: { id: true, name: true } },
      brand: { select: { id: true, name: true } },
      ...PRODUCT_CONCERN_INCLUDE,
    },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Product',
    entityId: product.id,
    action: 'PRODUCT_CREATED',
    after: { name: product.name, categoryId: product.categoryId, brandId: product.brandId } as unknown as Prisma.InputJsonValue,
  });

  return withHealthConcerns(product);
}

export async function createProductVariants(
  tenantId: string,
  actorId: string,
  productId: string,
  variants: CreateVariantInput[],
) {
  const product = await prisma.product.findUnique({
    where: { id: productId, deletedAt: null },
    include: { brand: { select: { name: true } } },
  });

  if (!product || product.tenantId !== tenantId) {
    throw new Error('Product not found');
  }

  const brandName = product.brand?.name ?? null;
  const catalog = await getTenantVariantUnitCatalog(tenantId);

  // Resolve SKUs + validate the unit / decimal precision before any writes.
  const resolvedVariants = variants.map((v) => {
    const unitKey = v.unit?.trim() || 'UNITS';
    const catalogEntry = catalog.get(unitKey);
    if (!catalogEntry || catalogEntry.isDeleted || !catalogEntry.isActive) {
      throw ApiError.validation('Select an active unit from Settings → Units.', {
        path: ['unit'],
      });
    }
    const allowDecimal = catalogEntry.allowDecimal;
    const openingStock = resolveOpeningStockQuantity(v);
    if (!isValidQuantityForUnit(openingStock, allowDecimal, { positive: false })) {
      throw ApiError.validation(
        `Opening stock: ${quantityValidationMessage(allowDecimal, 'Opening stock')}`,
        { path: ['initialStock'] },
      );
    }
    const threshold = v.lowStockThreshold ?? 5;
    if (!isValidQuantityForUnit(threshold, allowDecimal, { positive: false })) {
      throw ApiError.validation(
        quantityValidationMessage(allowDecimal, 'Low stock threshold'),
        { path: ['lowStockThreshold'] },
      );
    }
    return {
      ...v,
      unit: unitKey,
      sku: v.sku || generateSku(brandName, v.form, v.packSize),
    };
  });

  // Check for duplicate SKUs within the batch
  const skuSet = new Set<string>();
  for (const v of resolvedVariants) {
    if (skuSet.has(v.sku)) {
      throw new Error(`Duplicate SKU in batch: ${v.sku}`);
    }
    skuSet.add(v.sku);
  }

  // Duplicate barcodes supplied explicitly in one batch are a caller bug, not
  // something to paper over with generation: surface it before the DB does.
  const barcodeSet = new Set<string>();
  for (const v of resolvedVariants) {
    if (!v.barcode) continue;
    if (barcodeSet.has(v.barcode)) {
      throw new Error(`Duplicate barcode in batch: ${v.barcode}`);
    }
    barcodeSet.add(v.barcode);
  }

  // Check for existing SKUs in the same tenant
  const existingSkus = await prisma.productVariant.findMany({
    where: {
      tenantId,
      sku: { in: resolvedVariants.map((v) => v.sku) },
      deletedAt: null,
    },
    select: { sku: true },
  });

  if (existingSkus.length > 0) {
    const conflicting = existingSkus.map((e) => e.sku).join(', ');
    throw new Error(`SKU already exists: ${conflicting}`);
  }

  const created = await prisma.$transaction(async (tx) => {
    // Barcode guarantee (client requirement 03): every variant leaves creation
    // with a saved barcode. An explicit value is respected; otherwise one is
    // allocated inside the same transaction, so a rolled-back product never
    // leaves a barcode "reserved" in the browser only.
    const withBarcodes: Array<(typeof resolvedVariants)[number] & { barcode: string }> = [];
    for (const v of resolvedVariants) {
      const barcode = v.barcode ?? (await allocateBarcode(tx, tenantId, barcodeSet));
      withBarcodes.push({ ...v, barcode });
    }

    await tx.productVariant.createMany({
      data: withBarcodes.map((v) => ({
        productId,
        tenantId,
        sku: v.sku,
        barcode: v.barcode,
        form: v.form ?? null,
        packSize: v.packSize ?? null,
        unit: v.unit,
        costPrice: v.costPrice,
        retailPrice: v.retailPrice,
        wholesalePrice: v.wholesalePrice ?? null,
        // Opening stock is applied below as an INITIAL_STOCK movement so the
        // stock ledger explains the balance (ARGUS #139).
        stockQuantity: 0,
        lowStockThreshold: roundQuantity(v.lowStockThreshold ?? 5),
        imageUrls: v.imageUrls ?? [],
        thumbnailImageUrls: v.thumbnailImageUrls ?? [],
      })),
    });

    const createdVariants = await tx.productVariant.findMany({
      where: {
        productId,
        tenantId,
        sku: { in: resolvedVariants.map((v) => v.sku) },
      },
    });

    for (const variant of createdVariants) {
      const input = withBarcodes.find((v) => v.sku === variant.sku);
      const openingStock = resolveOpeningStockQuantity(input ?? {});
      if (openingStock <= 0) continue;

      await adjustStockInTx(tx, tenantId, variant.id, actorId, {
        quantityDelta: openingStock,
        reason: 'INITIAL_STOCK',
        note: 'Opening stock recorded on product creation',
      });
    }

    return tx.productVariant.findMany({
      where: {
        productId,
        tenantId,
        sku: { in: resolvedVariants.map((v) => v.sku) },
      },
    });
  });

  return attachVariantUnits(tenantId, created);
}

export async function updateProduct(
  tenantId: string,
  productId: string,
  actorId: string,
  data: UpdateProductInput,
) {
  const existing = await prisma.product.findUnique({
    where: { id: productId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Product not found');
  }

  // If categoryId is changing, verify the new category belongs to the same tenant
  if (data.categoryId && data.categoryId !== existing.categoryId) {
    const category = await prisma.category.findUnique({
      where: { id: data.categoryId, deletedAt: null },
    });
    if (!category || category.tenantId !== tenantId) {
      throw new Error('Category not found');
    }
  }

  const updateData: Prisma.ProductUncheckedUpdateInput = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.categoryId !== undefined) updateData.categoryId = data.categoryId;
  if (data.brandId !== undefined) updateData.brandId = data.brandId;
  if (data.tags !== undefined) updateData.tags = data.tags;
  if (data.taxRule !== undefined) updateData.taxRule = data.taxRule;
  if (data.isArchived !== undefined) updateData.isArchived = data.isArchived;
  if (data.mainImageUrl !== undefined) updateData.mainImageUrl = data.mainImageUrl;
  if (data.mainImageThumbnailUrl !== undefined) updateData.mainImageThumbnailUrl = data.mainImageThumbnailUrl;
  if (data.activeIngredients !== undefined) updateData.activeIngredients = data.activeIngredients;
  if (data.usageInstructions !== undefined) updateData.usageInstructions = data.usageInstructions;
  if (data.healthBenefits !== undefined) updateData.healthBenefits = data.healthBenefits;
  if (data.safetyPrecautions !== undefined) updateData.safetyPrecautions = data.safetyPrecautions;
  if (data.productSource !== undefined) updateData.productSource = data.productSource;
  if (data.showOnPos !== undefined) updateData.showOnPos = data.showOnPos;
  if (data.showOnWebsite !== undefined) updateData.showOnWebsite = data.showOnWebsite;
  if (data.lowStockAlertsEnabled !== undefined) {
    updateData.lowStockAlertsEnabled = data.lowStockAlertsEnabled;
  }
  const concernIds =
    data.healthConcerns !== undefined
      ? await resolveHealthConcernIds(tenantId, data.healthConcerns)
      : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    if (concernIds !== undefined) {
      await tx.productHealthConcern.deleteMany({ where: { productId } });
      if (concernIds.length > 0) {
        await tx.productHealthConcern.createMany({
          data: concernIds.map((concernId) => ({ productId, concernId })),
          skipDuplicates: true,
        });
      }
    }
    return tx.product.update({
      where: { id: productId },
      // Explicitly-typed unchecked input so scalar FK fields (categoryId,
      // brandId, mainImageUrl) are accepted at runtime rather than Prisma
      // resolving to the checked relation input.
      data: updateData,
      include: {
        category: { select: { id: true, name: true } },
        brand: { select: { id: true, name: true } },
        ...PRODUCT_CONCERN_INCLUDE,
      },
    });
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Product',
    entityId: productId,
    action: 'PRODUCT_UPDATED',
    before: {
      name: existing.name,
      categoryId: existing.categoryId,
      brandId: existing.brandId,
      isArchived: existing.isArchived,
      showOnPos: existing.showOnPos,
      showOnWebsite: existing.showOnWebsite,
      lowStockAlertsEnabled: existing.lowStockAlertsEnabled,
    } as unknown as Prisma.InputJsonValue,
    after: data as unknown as Prisma.InputJsonValue,
  });

  return withHealthConcerns(updated);
}

export async function updateProductVariant(
  tenantId: string,
  variantId: string,
  actorId: string,
  data: UpdateVariantInput,
) {
  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Variant not found');
  }

  // Price change audit
  const priceFields = ['costPrice', 'retailPrice', 'wholesalePrice'] as const;
  const priceChanged = priceFields.some(
    (f) => data[f] !== undefined && String(data[f]) !== String(existing[f]),
  );

  if (priceChanged) {
    const beforePrices: Record<string, unknown> = {};
    const afterPrices: Record<string, unknown> = {};
    for (const f of priceFields) {
      if (data[f] !== undefined) {
        beforePrices[f] = existing[f]?.toString() ?? null;
        afterPrices[f] = data[f]?.toString() ?? null;
      }
    }

    await createAuditLog({
      tenantId,
      actorId,
      actorRole: 'SYSTEM',
      entityType: 'ProductVariant',
      entityId: variantId,
      action: 'VARIANT_PRICE_CHANGED',
      before: beforePrices as unknown as Prisma.InputJsonValue,
      after: afterPrices as unknown as Prisma.InputJsonValue,
    });
  }

  const updateData: Prisma.ProductVariantUncheckedUpdateInput = {};
  if (data.sku !== undefined) updateData.sku = data.sku;
  if (data.barcode !== undefined) updateData.barcode = data.barcode;
  if (data.form !== undefined) updateData.form = data.form;
  if (data.packSize !== undefined) updateData.packSize = data.packSize;

  let effectiveUnit = existing.unit;
  let allowDecimal = false;
  if (data.unit !== undefined || data.lowStockThreshold !== undefined) {
    const catalog = await getTenantVariantUnitCatalog(tenantId);
    effectiveUnit = data.unit?.trim() || existing.unit || 'UNITS';
    const unitEntry = catalog.get(effectiveUnit);
    if (!unitEntry || unitEntry.isDeleted || !unitEntry.isActive) {
      throw ApiError.validation('Select an active unit from Settings → Units.', {
        path: ['unit'],
      });
    }
    allowDecimal = unitEntry.allowDecimal;
    if (!allowDecimal && !Number.isInteger(existing.stockQuantity) && data.unit !== undefined) {
      throw ApiError.validation(
        'Adjust the stock to a whole number before switching to a whole-number unit.',
        { path: ['unit'] },
      );
    }
    if (data.lowStockThreshold !== undefined) {
      if (!isValidQuantityForUnit(data.lowStockThreshold, allowDecimal, { positive: false })) {
        throw ApiError.validation(
          quantityValidationMessage(allowDecimal, 'Low stock threshold'),
          { path: ['lowStockThreshold'] },
        );
      }
      updateData.lowStockThreshold = roundQuantity(data.lowStockThreshold);
    }
  }

  if (data.unit !== undefined) updateData.unit = effectiveUnit;
  if (data.costPrice !== undefined) updateData.costPrice = data.costPrice;
  if (data.retailPrice !== undefined) updateData.retailPrice = data.retailPrice;
  if (data.wholesalePrice !== undefined) updateData.wholesalePrice = data.wholesalePrice;
  if (data.stockQuantity !== undefined) {
    if (!isValidQuantityForUnit(data.stockQuantity, allowDecimal, { positive: false })) {
      throw ApiError.validation(
        quantityValidationMessage(allowDecimal, 'Stock quantity'),
        { path: ['stockQuantity'] },
      );
    }
    updateData.stockQuantity = roundQuantity(data.stockQuantity);
  }
  if (data.imageUrls !== undefined) updateData.imageUrls = data.imageUrls;
  if (data.thumbnailImageUrls !== undefined) updateData.thumbnailImageUrls = data.thumbnailImageUrls;

  const updated = await prisma.productVariant.update({
    where: { id: variantId },
    // Explicitly-typed unchecked input so scalar variant fields are
    // accepted at runtime (matches the updateProduct pattern).
    data: updateData,
  });

  return attachVariantUnits(tenantId, [updated]).then(([variant]) => variant);
}

export async function softDeleteProduct(tenantId: string, productId: string, actorId: string) {
  const existing = await prisma.product.findUnique({
    where: { id: productId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Product not found');
  }

  // Deleting a product with stock on hand would silently remove those units
  // from inventory/valuation without any stock movement (ARGUS #137). Refuse
  // until the stock is explicitly adjusted to zero or the product is archived.
  const stock = await prisma.productVariant.aggregate({
    where: { productId, deletedAt: null },
    _sum: { stockQuantity: true },
  });
  const unitsOnHand = stock._sum.stockQuantity ?? 0;
  assertProductHasNoStock(unitsOnHand);

  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    const product = await tx.product.update({
      where: { id: productId },
      data: { deletedAt: now },
    });

    await tx.productVariant.updateMany({
      where: { productId, deletedAt: null },
      data: { deletedAt: now },
    });

    return product;
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Product',
    entityId: productId,
    action: 'PRODUCT_DELETED',
    before: { name: existing.name } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}

export async function archiveProduct(tenantId: string, productId: string, actorId: string) {
  const existing = await prisma.product.findUnique({
    where: { id: productId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Product not found');
  }

  const newValue = !existing.isArchived;

  const updated = await prisma.product.update({
    where: { id: productId },
    data: { isArchived: newValue },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Product',
    entityId: productId,
    action: newValue ? 'PRODUCT_ARCHIVED' : 'PRODUCT_UNARCHIVED',
    after: { isArchived: newValue } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}

/**
 * M02-03 (BUG-20 / D4 policy) — undo a soft delete: clear `deletedAt` on the
 * product AND its variants (exactly the scope `softDeleteProduct` sets), so
 * stock/prices come back untouched.
 *
 * Idempotency: restoring a live product is a 409, not a silent 200 no-op —
 * the caller almost certainly has stale UI state and deserves an honest
 * "already restored" signal.
 *
 * SKU guard: names/SKUs are RESERVED after soft-delete (D4), so a duplicate
 * create is rejected while the product is deleted. As a belt-and-braces
 * check, if some OTHER live product somehow holds a variant SKU of this
 * product (e.g. data written before the pre-check shipped), refuse the
 * restore with 409 rather than letting the @@unique([tenantId, sku])
 * constraint throw a raw 500.
 */
export async function restoreProduct(
  tenantId: string,
  productId: string,
  actor: { id: string; role: string },
) {
  const existing = await prisma.product.findFirst({
    where: { id: productId, tenantId },
    include: {
      variants: {
        where: { deletedAt: { not: null } },
        select: { id: true, sku: true },
      },
    },
  });

  if (!existing) {
    throw ApiError.notFound('Product not found');
  }

  if (!existing.deletedAt) {
    throw ApiError.conflict('Product is not deleted');
  }

  // SKU collision guard: any of this product's (deleted) variant SKUs already
  // owned by a LIVE variant of another product blocks the restore.
  const skus = existing.variants.map((v) => v.sku);
  if (skus.length > 0) {
    const collision = await prisma.productVariant.findFirst({
      where: {
        tenantId,
        sku: { in: skus },
        deletedAt: null,
        productId: { not: productId },
      },
      select: { sku: true },
    });
    if (collision) {
      throw ApiError.conflict(
        `Restore blocked: SKU ${collision.sku} now belongs to another product`,
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const product = await tx.product.update({
      where: { id: productId },
      data: { deletedAt: null },
    });

    // Mirror softDeleteProduct's scope exactly: it set deletedAt on every
    // variant of this product; restore clears the same set.
    await tx.productVariant.updateMany({
      where: { productId, deletedAt: { not: null } },
      data: { deletedAt: null },
    });

    return product;
  });

  await writeAuditLog({
    tenantId,
    actorId: actor.id,
    actorRole: actor.role,
    entityType: 'Product',
    entityId: productId,
    action: AUDIT_ACTIONS.PRODUCT_RESTORED,
    before: { deletedAt: existing.deletedAt } as unknown as Prisma.InputJsonValue,
    after: { deletedAt: null } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}

// ── Variant Lookup Functions ─────────────────────────────────────────────────

export async function getVariantById(tenantId: string, variantId: string) {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId, deletedAt: null },
    include: {
      product: { select: { id: true, name: true, categoryId: true, taxRule: true, isArchived: true } },
    },
  });

  if (!variant || variant.tenantId !== tenantId) {
    throw new Error('Variant not found');
  }

  const [enriched] = await attachVariantUnits(tenantId, [variant]);
  return enriched as typeof variant & {
    unitName: string;
    unitShortLabel: string;
    unitAllowDecimal: boolean;
  };
}

export async function getVariantByBarcode(tenantId: string, barcode: string) {
  const variant = await prisma.productVariant.findFirst({
    where: {
      tenantId,
      barcode,
      deletedAt: null,
    },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          taxRule: true,
          categoryId: true,
          showOnPos: true,
          isArchived: true,
          deletedAt: true,
        },
      },
    },
  });

  if (!variant || variant.tenantId !== tenantId) {
    throw new Error('Variant not found');
  }
  const [enriched] = await attachVariantUnits(tenantId, [variant]);
  return enriched as typeof variant & {
    unitName: string;
    unitShortLabel: string;
    unitAllowDecimal: boolean;
  };
}

export async function softDeleteVariant(tenantId: string, variantId: string, actorId: string) {
  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Variant not found');
  }

  // ARGUS #1147: soft-deleting a variant used to strand its on-hand stock with
  // no ledger trace (the row simply disappeared from the catalogue and the
  // valuation). Refuse while units remain so the operator must adjust them to
  // zero (or record an explicit write-off) first.
  if (existing.stockQuantity > 0) {
    throw new ApiError(
      409,
      'VARIANT_HAS_STOCK',
      `Cannot delete ${existing.sku} while ${formatQuantity(existing.stockQuantity)} ${
        existing.unit === 'UNITS' ? 'unit' : existing.unit
      }${existing.stockQuantity === 1 ? ' is' : 's are'} in stock. Adjust the stock to zero first or record a write-off.`,
      { variantId, stockQuantity: existing.stockQuantity },
    );
  }

  const updated = await prisma.productVariant.update({
    where: { id: variantId },
    data: { deletedAt: new Date() },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'ProductVariant',
    entityId: variantId,
    action: 'VARIANT_DELETED',
    before: { sku: existing.sku } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}

// ── Category Functions ───────────────────────────────────────────────────────

export async function getCategoryById(tenantId: string, categoryId: string) {
  const category = await prisma.category.findUnique({
    where: { id: categoryId, deletedAt: null },
    include: {
      _count: {
        select: {
          products: { where: { deletedAt: null } },
        },
      },
    },
  });

  if (!category || category.tenantId !== tenantId) {
    throw new Error('Category not found');
  }

  return category;
}

export async function getAllCategories(
  tenantId: string,
  view: 'active' | 'deleted' = 'active',
) {
  return prisma.category.findMany({
    // ARGUS #172: the Deleted view lists exactly the soft-deleted rows so a
    // category can be restored instead of staying unreachable.
    where: { tenantId, deletedAt: view === 'deleted' ? { not: null } : null },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: {
      _count: {
        select: {
          products: { where: { deletedAt: null } },
        },
      },
    },
  });
}

export async function createCategory(tenantId: string, actorId: string, data: CreateCategoryInput) {
  // M04-01 (D4 policy): the name is reserved while ANY row carries it — live
  // or soft-deleted — because @@unique([tenantId, name]) keeps archived rows
  // holding the name. ARGUS #173: uniqueness is normalised (trimmed,
  // whitespace-collapsed, case-insensitive) so a direct API caller cannot add
  // "ayurvedic oils" next to "Ayurvedic Oils". mapPrismaError in
  // toErrorResponse stays the belt-and-braces safety net for exact races.
  const existingRows = await prisma.category.findMany({
    where: { tenantId },
    select: { id: true, name: true, deletedAt: true },
  });
  const duplicate = findNearDuplicateCategoryName(data.name, existingRows);

  if (duplicate) {
    const archived = existingRows.find((row) => row.id === duplicate.id)?.deletedAt;
    throw ApiError.conflict(
      archived
        ? 'A category with this name already exists (an archived record uses this name)'
        : 'A category with this name already exists',
    );
  }

  const created = await prisma.category.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description ?? null,
      sortOrder: data.sortOrder ?? 0,
      imageUrl: data.imageUrl ?? null,
    },
  });

  // Non-blocking: an audit hiccup must never fail the create (ARGUS #167).
  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Category',
    entityId: created.id,
    action: 'CATEGORY_CREATED',
    after: categoryAuditSnapshot(created) as unknown as Prisma.InputJsonValue,
  });

  return created;
}

export async function updateCategory(
  tenantId: string,
  categoryId: string,
  actorId: string,
  data: UpdateCategoryInput,
) {
  const existing = await prisma.category.findUnique({
    where: { id: categoryId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Category not found');
  }

  // Check name conflict on rename — M04-01 (D4): archived rows still reserve
  // the name at the DB, so the pre-check is deletedAt-agnostic. ARGUS #173 adds
  // the same normalised (case/whitespace-insensitive) comparison as create.
  if (
    data.name !== undefined &&
    normalizeCategoryName(data.name) !== normalizeCategoryName(existing.name)
  ) {
    const candidates = await prisma.category.findMany({
      where: { tenantId },
      select: { id: true, name: true, deletedAt: true },
    });
    const conflict = findNearDuplicateCategoryName(data.name, candidates, categoryId);
    if (conflict) {
      const archived = candidates.find((row) => row.id === conflict.id)?.deletedAt;
      throw ApiError.conflict(
        archived
          ? 'A category with this name already exists (an archived record uses this name)'
          : 'A category with this name already exists',
      );
    }
  }

  // Build the unchecked input explicitly so scalar fields (imageUrl) are
  // accepted at runtime rather than Prisma resolving to the checked relation
  // input (which rejects scalar FK / image fields).
  const updateData: Prisma.CategoryUncheckedUpdateInput = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
  if (data.imageUrl !== undefined) updateData.imageUrl = data.imageUrl;

  const updated = await prisma.category.update({
    where: { id: categoryId },
    data: updateData,
  });

  // Non-blocking write with a before/after snapshot (ARGUS #167). A PATCH that
  // repeats the stored values has nothing to audit, so it is skipped.
  const before = categoryAuditSnapshot(existing);
  const after = categoryAuditSnapshot(updated);
  if (changedAuditFields(before, after).length > 0) {
    await createAuditLog({
      tenantId,
      actorId,
      actorRole: 'SYSTEM',
      entityType: 'Category',
      entityId: categoryId,
      action: 'CATEGORY_UPDATED',
      before: before as unknown as Prisma.InputJsonValue,
      after: after as unknown as Prisma.InputJsonValue,
    });
  }

  return updated;
}

export async function softDeleteCategory(tenantId: string, categoryId: string, actorId: string) {
  const existing = await prisma.category.findUnique({
    where: { id: categoryId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Category not found');
  }

  // Check for dependent products
  const productCount = await prisma.product.count({
    where: { categoryId, deletedAt: null },
  });

  if (productCount > 0) {
    throw new Error('Cannot delete category while products are assigned to it');
  }

  const updated = await prisma.category.update({
    where: { id: categoryId },
    data: { deletedAt: new Date() },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Category',
    entityId: categoryId,
    action: 'CATEGORY_DELETED',
    before: { name: existing.name } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}

/**
 * ARGUS #172 - undo a category soft delete.
 *
 * Restoring a live category is a 409 (stale UI should not silently no-op).
 * Archived rows keep the name reserved at the database, so the row itself is
 * always the one restored; its products were already required to be zero at
 * delete time.
 */
export async function restoreCategory(
  tenantId: string,
  categoryId: string,
  actorId: string,
) {
  const existing = await prisma.category.findFirst({
    where: { id: categoryId, tenantId },
  });

  if (!existing) {
    throw new Error('Category not found');
  }

  if (!existing.deletedAt) {
    throw ApiError.conflict('Category is not deleted');
  }

  const restored = await prisma.category.update({
    where: { id: categoryId },
    data: { deletedAt: null },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Category',
    entityId: categoryId,
    action: AUDIT_ACTIONS.CATEGORY_RESTORED,
    before: { deletedAt: existing.deletedAt } as unknown as Prisma.InputJsonValue,
    after: { deletedAt: null } as unknown as Prisma.InputJsonValue,
  });

  return restored;
}

// ── Brand Functions ──────────────────────────────────────────────────────────

export async function getBrandById(tenantId: string, brandId: string) {
  const brand = await prisma.brand.findUnique({
    where: { id: brandId, deletedAt: null },
    include: {
      _count: {
        select: {
          products: { where: { deletedAt: null } },
        },
      },
    },
  });

  if (!brand || brand.tenantId !== tenantId) {
    throw new Error('Brand not found');
  }

  return brand;
}

export async function getAllBrands(tenantId: string) {
  return prisma.brand.findMany({
    where: { tenantId, deletedAt: null },
    include: {
      _count: {
        select: {
          products: { where: { deletedAt: null } },
        },
      },
    },
    orderBy: { name: 'asc' },
  });
}

export async function createBrand(tenantId: string, actorId: string, data: CreateBrandInput) {
  // M04-01 (D4 policy): deletedAt-agnostic name reservation — see
  // createCategory above for the full rationale (BUG-21 belt-and-braces).
  const existing = await prisma.brand.findFirst({
    where: { tenantId, name: data.name },
  });

  if (existing) {
    throw ApiError.conflict(
      existing.deletedAt
        ? 'A brand with this name already exists (an archived record uses this name)'
        : 'A brand with this name already exists',
    );
  }

  const created = await prisma.brand.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description ?? null,
      logoUrl: data.logoUrl ?? null,
    },
  });

  // Non-blocking: an audit hiccup must never fail the create (ARGUS #175).
  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Brand',
    entityId: created.id,
    action: 'BRAND_CREATED',
    after: brandAuditSnapshot(created) as unknown as Prisma.InputJsonValue,
  });

  return created;
}

export async function updateBrand(
  tenantId: string,
  brandId: string,
  actorId: string,
  data: UpdateBrandInput,
) {
  const existing = await prisma.brand.findUnique({
    where: { id: brandId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Brand not found');
  }

  // Check name conflict on rename — M04-01 (D4): deletedAt-agnostic, see the
  // category update above (BUG-21 belt-and-braces).
  if (data.name && data.name !== existing.name) {
    const conflict = await prisma.brand.findFirst({
      where: { tenantId, name: data.name, id: { not: brandId } },
    });
    if (conflict) {
      throw ApiError.conflict(
        conflict.deletedAt
          ? 'A brand with this name already exists (an archived record uses this name)'
          : 'A brand with this name already exists',
      );
    }
  }

  // Build the unchecked input explicitly so scalar fields (logoUrl) are
  // accepted at runtime rather than Prisma resolving to the checked relation
  // input (which rejects scalar fields).
  const updateData: Prisma.BrandUncheckedUpdateInput = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.logoUrl !== undefined) updateData.logoUrl = data.logoUrl;

  const updated = await prisma.brand.update({
    where: { id: brandId },
    data: updateData,
  });

  // Non-blocking write with a before/after snapshot (ARGUS #175). A PATCH that
  // repeats the stored values has nothing to audit, so it is skipped.
  const before = brandAuditSnapshot(existing);
  const after = brandAuditSnapshot(updated);
  if (changedAuditFields(before, after).length > 0) {
    await createAuditLog({
      tenantId,
      actorId,
      actorRole: 'SYSTEM',
      entityType: 'Brand',
      entityId: brandId,
      action: 'BRAND_UPDATED',
      before: before as unknown as Prisma.InputJsonValue,
      after: after as unknown as Prisma.InputJsonValue,
    });
  }

  return updated;
}

export async function softDeleteBrand(tenantId: string, brandId: string, actorId: string) {
  const existing = await prisma.brand.findUnique({
    where: { id: brandId, deletedAt: null },
  });

  if (!existing || existing.tenantId !== tenantId) {
    throw new Error('Brand not found');
  }

  // Check for dependent products
  const productCount = await prisma.product.count({
    where: { brandId, deletedAt: null },
  });

  if (productCount > 0) {
    throw new Error('Cannot delete brand while products are assigned to it');
  }

  const updated = await prisma.brand.update({
    where: { id: brandId },
    data: { deletedAt: new Date() },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'SYSTEM',
    entityType: 'Brand',
    entityId: brandId,
    action: 'BRAND_DELETED',
    before: { name: existing.name } as unknown as Prisma.InputJsonValue,
  });

  return updated;
}
