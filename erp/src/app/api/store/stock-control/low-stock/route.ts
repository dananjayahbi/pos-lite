import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { parseQueryInt } from '@/lib/api/query-params';
import { requirePermissionResponse } from '@/lib/api/permission-guard';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { toCsvLines } from '@/lib/export';
import { Prisma } from '@/generated/prisma/client';
import { LOW_STOCK_SQL_PREDICATE } from '@/lib/inventory/lowStockPredicate';
import { LOW_STOCK_OVERRIDE_MAX } from '@/lib/inventory/lowStockThreshold';
import { getRawMaterialUnitMap } from '@/lib/services/rawMaterialUnit.service';

interface LowStockRow {
  id: string;
  sku: string;
  form: string | null;
  pack_size: string | null;
  stock_quantity: number;
  low_stock_threshold: number;
  /** ARGUS #214: the threshold the list/shortfall actually used. */
  effective_threshold: number;
  retail_price: string;
  product_name: string;
  category_name: string;
  shortfall: number;
  unit?: string | null;
  unit_short_label?: string;
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }

    const tenantId = session.user.tenantId;
    if (!tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    // XC-03: shared guard replaces the hand-rolled permissions.includes check.
    const forbidden = requirePermissionResponse(session.user, PERMISSIONS.STOCK.viewStock);
    if (forbidden) return forbidden;

    const { searchParams } = request.nextUrl;
    const countOnly = searchParams.get('countOnly') === 'true';
    const format = searchParams.get('format');
    // XC-01: threshold=abc used to be parseInt→NaN→silent empty 200 (BUG-81)
    // and >int4 crashed with 500 (BUG-82). ARGUS #216: a huge value is also a
    // nonsense shortfall, so it returns 400 instead of being clamped to int4.
    const thresholdRaw = searchParams.get('threshold');
    let threshold: number | null = null;
    if (thresholdRaw !== null) {
      const trimmed = thresholdRaw.trim();
      const parsed = Number(trimmed);
      if (
        trimmed === '' ||
        !/^\d+(\.\d{1,4})?$/.test(trimmed) ||
        !Number.isFinite(parsed) ||
        parsed > LOW_STOCK_OVERRIDE_MAX
      ) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: `threshold must be a number between 0 and ${LOW_STOCK_OVERRIDE_MAX} with up to 4 decimal places`,
              details: [{ path: 'threshold', message: 'Invalid threshold' }],
            },
          },
          { status: 400 },
        );
      }
      threshold = parsed;
    }
    const page = parseQueryInt(searchParams, 'page', { default: 1, min: 1 }) ?? 1;
    const limit = parseQueryInt(searchParams, 'limit', { default: 25, min: 1, max: 100 }) ?? 25;

    if (countOnly) {
      // M10-01/OBS-78: countOnly used to ignore the threshold override (the list/CSV
      // paths honored it, counts did not). The count now uses the exact same predicate
      // as the list path: the explicit override when supplied, else the per-variant default.
      const result =
        threshold != null
          ? await prisma.$queryRaw<[{ count: bigint }]>`
              SELECT COUNT(*) as count FROM product_variants pv
              JOIN products p ON pv."productId" = p.id
              WHERE pv."tenantId" = ${tenantId}
                AND pv."deletedAt" IS NULL
                AND p."deletedAt" IS NULL
                AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
                AND pv."lowStockThreshold" > 0
                AND pv."stockQuantity" <= ${threshold}::double precision
            `
          : await prisma.$queryRaw<[{ count: bigint }]>`
              SELECT COUNT(*) as count FROM product_variants pv
              JOIN products p ON pv."productId" = p.id
              WHERE pv."tenantId" = ${tenantId}
                AND pv."deletedAt" IS NULL
                AND p."deletedAt" IS NULL
                AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
                AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
            `;

      return NextResponse.json({
        success: true,
        data: { count: Number(result[0].count) },
      });
    }

    // Count total for pagination
    const countResult = threshold != null
      ? await prisma.$queryRaw<[{ count: bigint }]>`
          SELECT COUNT(*) as count FROM product_variants pv
          JOIN products p ON pv."productId" = p.id
          WHERE pv."tenantId" = ${tenantId}
            AND pv."deletedAt" IS NULL
            AND p."deletedAt" IS NULL
            AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
            AND pv."lowStockThreshold" > 0
            AND pv."stockQuantity" <= ${threshold}::double precision
        `
      : await prisma.$queryRaw<[{ count: bigint }]>`
          SELECT COUNT(*) as count FROM product_variants pv
          JOIN products p ON pv."productId" = p.id
          WHERE pv."tenantId" = ${tenantId}
            AND pv."deletedAt" IS NULL
            AND p."deletedAt" IS NULL
            AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
            AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
        `;

    const total = Number(countResult[0].count);

    // For CSV export, fetch all rows without pagination
    const isCsv = format === 'csv';
    const queryLimit = isCsv ? total : limit;
    const queryOffset = isCsv ? 0 : (page - 1) * limit;

    const variants = threshold != null
      ? await prisma.$queryRaw<LowStockRow[]>`
          SELECT pv.id, pv.sku, pv.form, pv."packSize" as pack_size, pv.unit as unit,
            pv."stockQuantity" as stock_quantity, pv."lowStockThreshold" as low_stock_threshold,
            ${threshold}::double precision as effective_threshold,
            pv."retailPrice"::text as retail_price,
            p.name as product_name, c.name as category_name,
            (${threshold}::double precision - pv."stockQuantity") as shortfall
          FROM product_variants pv
          JOIN products p ON pv."productId" = p.id
          JOIN categories c ON p."categoryId" = c.id
          WHERE pv."tenantId" = ${tenantId}
            AND pv."deletedAt" IS NULL
            AND p."deletedAt" IS NULL
            AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
            AND pv."lowStockThreshold" > 0
            AND pv."stockQuantity" <= ${threshold}::double precision
          ORDER BY shortfall DESC
          LIMIT ${queryLimit} OFFSET ${queryOffset}
        `
      : await prisma.$queryRaw<LowStockRow[]>`
          SELECT pv.id, pv.sku, pv.form, pv."packSize" as pack_size, pv.unit as unit,
            pv."stockQuantity" as stock_quantity, pv."lowStockThreshold" as low_stock_threshold,
            pv."lowStockThreshold" as effective_threshold,
            pv."retailPrice"::text as retail_price,
            p.name as product_name, c.name as category_name,
            (pv."lowStockThreshold" - pv."stockQuantity") as shortfall
          FROM product_variants pv
          JOIN products p ON pv."productId" = p.id
          JOIN categories c ON p."categoryId" = c.id
          WHERE pv."tenantId" = ${tenantId}
            AND pv."deletedAt" IS NULL
            AND p."deletedAt" IS NULL
            AND p."isArchived" = false AND p."lowStockAlertsEnabled" = true
            AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
          ORDER BY shortfall DESC
          LIMIT ${queryLimit} OFFSET ${queryOffset}
        `;

    const unitMap = await getRawMaterialUnitMap(tenantId);
    const enrichedVariants = variants.map((row) => ({
      ...row,
      unit_short_label: unitMap.get(row.unit ?? '')?.shortLabel ?? row.unit ?? '',
    }));

    if (isCsv) {
      const today = new Date().toISOString().split('T')[0];
      // M35-01 (BUG-79): shared CSV writer. The previous inline version quoted
      // product/category unconditionally but left SKU, form and pack size RAW,
      // so a comma in any of those broke the row. `csvCell` quotes exactly the
      // cells that need it and leaves the header row unquoted.
      const csv = toCsvLines(
        [
          'Product Name',
          'Category',
          'SKU',
          'Form',
          'Pack Size',
          'Unit',
          'Current Stock',
          // ARGUS #214: the list predicate used the override; label the applied
          // value and keep the variant's own threshold beside it.
          'Threshold Applied',
          'Variant Threshold',
          'Shortfall',
          'Retail Price',
        ],
        enrichedVariants.map((v) => [
          v.product_name,
          v.category_name,
          v.sku,
          v.form ?? '',
          v.pack_size ?? '',
          v.unit_short_label ?? '',
          v.stock_quantity,
          v.effective_threshold,
          v.low_stock_threshold,
          v.shortfall,
          v.retail_price,
        ]),
      );

      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="low-stock-${today}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      data: enrichedVariants,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    // XC-01/INF-02: parser ApiErrors surface as their 400; unknown
    // errors are logged and returned as a generic, leak-free 500.
    return toErrorResponse(error, 'Low stock query');
  }
}
