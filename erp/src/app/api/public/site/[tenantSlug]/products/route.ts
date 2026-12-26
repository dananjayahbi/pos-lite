/**
 * GET /api/public/site/[tenantSlug]/products
 *
 * List active products for a tenant. Supports filtering by category/brand
 * and sorting by latest / best-selling / price. Caches for 60s on the edge.
 *
 * Returns products with all non-deleted variants so the storefront can
 * pick a primary variant (typically the lowest-priced in-stock one) for
 * display.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import {
  errorWithCors,
  handleCorsPreflight,
  jsonWithCors,
} from '@/lib/api/cors';
import { readTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';

interface RouteContext {
  params: Promise<{ tenantSlug: string }>;
}

type SortKey = 'latest' | 'best-selling' | 'price-asc' | 'price-desc';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const ALLOWED_SORTS: ReadonlyArray<SortKey> = [
  'latest',
  'best-selling',
  'price-asc',
  'price-desc',
];

function asNumber(value: Prisma.Decimal | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  return value.toNumber();
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  return handleCorsPreflight(request);
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { tenantSlug } = await context.params;

  if (!tenantSlug || tenantSlug.length > 64) {
    return errorWithCors(request, 400, 'Invalid tenant slug');
  }

  const tenant = await prisma.tenant.findFirst({
    where: { slug: tenantSlug, deletedAt: null },
    select: { id: true, status: true },
  });

  if (!tenant) {
    return errorWithCors(request, 404, 'Tenant not found');
  }

  if (tenant.status === 'SUSPENDED' || tenant.status === 'CANCELLED') {
    return errorWithCors(request, 403, 'Storefront unavailable');
  }

  // Parse query params
  const url = new URL(request.url);
  const sortParam = url.searchParams.get('sort') ?? 'latest';
  const sort: SortKey = (ALLOWED_SORTS as ReadonlyArray<string>).includes(sortParam)
    ? (sortParam as SortKey)
    : 'latest';

  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
  const limit =
    Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(limitRaw, MAX_LIMIT)
      : DEFAULT_LIMIT;

  // M28-03/BUG-95: `page` was silently ignored (catalogs >50 unreachable).
  const pageRaw = Number.parseInt(url.searchParams.get('page') ?? '', 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  const categoryId = url.searchParams.get('categoryId') ?? undefined;
  const brandId = url.searchParams.get('brandId') ?? undefined;
  const form = url.searchParams.get('form') ?? undefined;
  const q = url.searchParams.get('q')?.trim() || undefined;
  const concernRaw = url.searchParams.get('concern') ?? undefined;

  // Optional price range — applied in memory against the min retail price.
  const priceMinRaw = url.searchParams.get('priceMin') ?? undefined;
  const priceMaxRaw = url.searchParams.get('priceMax') ?? undefined;
  const priceMin = priceMinRaw !== undefined ? Number(priceMinRaw) : undefined;
  const priceMax = priceMaxRaw !== undefined ? Number(priceMaxRaw) : undefined;

  const concern = concernRaw?.trim() || undefined;

  // Keyword search across name, description, tags and the structured health
  // content fields (case-insensitive substring on PostgreSQL).
  const searchOr: Prisma.ProductWhereInput[] = q
    ? [
        { name: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { tags: { has: q } },
        { activeIngredients: { contains: q, mode: 'insensitive' } },
        { usageInstructions: { contains: q, mode: 'insensitive' } },
        { healthBenefits: { contains: q, mode: 'insensitive' } },
        { safetyPrecautions: { contains: q, mode: 'insensitive' } },
        { variants: { some: { sku: { contains: q, mode: 'insensitive' } } } },
      ]
    : [];

// Build the orderBy clause. M28-04/BUG-96: `best-selling` has no sales
// aggregation wired yet, so it falls back to `latest` deterministically — the
// response now flags `meta.sortFallback: 'latest'` so the storefront does not
// misrepresent a latest-sorted list as top sellers.
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = (() => {
      switch (sort) {
        case 'price-asc':
        case 'price-desc':
        default:
          // price sorts are applied in memory against min retail price
          return [{ createdAt: 'desc' }];
        case 'best-selling':
      case 'latest':
        return [{ createdAt: 'desc' }];
    }
  })();

  // Note: no `take` here — price filtering is done in memory against the min
  // retail price, so we must fetch all matching products and slice afterwards.
  const [products, unitCatalog] = await Promise.all([
    prisma.product.findMany({
    where: {
      tenantId: tenant.id,
      isArchived: false,
      deletedAt: null,
      showOnWebsite: true,
      ...(categoryId ? { categoryId } : {}),
      ...(brandId ? { brandId } : {}),
      ...(concern
        ? {
            healthConcernLinks: {
              some: { concern: { name: { equals: concern, mode: 'insensitive' as const } } },
            },
          }
        : {}),
      ...(q ? { OR: searchOr } : {}),
      variants: {
        some: { deletedAt: null, ...(form ? { form } : {}) },
      },
    },
    orderBy,
    include: {
      variants: {
        where: { deletedAt: null },
        orderBy: { retailPrice: 'asc' },
      },
      healthConcernLinks: {
        include: { concern: { select: { name: true, sortOrder: true } } },
        orderBy: { concern: { sortOrder: 'asc' } },
      },
    },
    }),
    readTenantVariantUnitCatalog(tenant.id),
  ]);

  const items = products.map((product) => {
    const variants = product.variants.map((v) => {
      const unitLabels = resolveRawMaterialUnitLabels(unitCatalog, v.unit);
      return {
        id: v.id,
        sku: v.sku,
        form: v.form,
        retailPrice: asNumber(v.retailPrice),
        imageUrls: v.imageUrls,
        stockQuantity: v.stockQuantity,
        productId: v.productId,
        unit: v.unit,
        unitName: unitLabels.name,
        unitShortLabel: unitLabels.shortLabel,
        unitAllowDecimal: unitLabels.allowDecimal,
      };
    });
    const primary = variants[0] ?? null;

    // For price filter/sort, use the min retail price (deterministic compare).
    const minPrice = variants.reduce(
      (acc, v) => (v.retailPrice < acc ? v.retailPrice : acc),
      Number.POSITIVE_INFINITY,
    );

    return {
      id: product.id,
      name: product.name,
      description: product.description,
      categoryId: product.categoryId,
      brandId: product.brandId,
      tags: product.tags,
      healthConcerns: product.healthConcernLinks.map((link) => link.concern.name),
      mainImageUrl: product.mainImageUrl,
      primaryVariant: primary,
      variants,
      _minPrice: Number.isFinite(minPrice) ? minPrice : 0,
    };
  });

  // Apply the price-range filter in memory.
  const inPriceRange =
    priceMin === undefined && priceMax === undefined
      ? true
      : (item: { _minPrice: number }) => {
          if (priceMin !== undefined && item._minPrice < priceMin) return false;
          if (priceMax !== undefined && item._minPrice > priceMax) return false;
          return true;
        };

  const priceFiltered =
    inPriceRange === true ? items : items.filter(inPriceRange);

  // Final sort if price-based.
  if (sort === 'price-asc') {
    priceFiltered.sort((a, b) => a._minPrice - b._minPrice);
  } else if (sort === 'price-desc') {
    priceFiltered.sort((a, b) => b._minPrice - a._minPrice);
  }

  const paginated = priceFiltered.slice((page - 1) * limit, (page - 1) * limit + limit);

  const cleaned = paginated.map((item) => {
    // Drop the internal _minPrice helper used only for filtering/sorting above.
    const { _minPrice: _drop, ...rest } = item;
    void _drop;
    return rest;
  });

  return jsonWithCors(
    request,
    {
      products: cleaned,
      total: priceFiltered.length,
      // M28-03: envelope parity with the ERP list routes so the storefront can
      // build paging; a 60s s-maxage cache keeps the re-slicing cheap.
      meta: {
        page,
        limit,
        total: priceFiltered.length,
        totalPages: Math.max(1, Math.ceil(priceFiltered.length / limit)),
        hasMore: page * limit < priceFiltered.length,
        // M28-04: `best-selling` has no sales counter yet — flagged honestly so
        // the storefront does not present a latest-sorted list as top sellers.
        ...(sort === 'best-selling' ? { sortFallback: 'latest' } : {}),
      },
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    },
  );
}