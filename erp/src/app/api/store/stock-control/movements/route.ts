import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import type { Prisma } from '@/generated/prisma/client';
import { StockMovementReason } from '@/generated/prisma/client';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { parseQueryInt, parseQueryDate } from '@/lib/api/query-params';
import { resolveInclusiveDateRange } from '@/lib/api/inclusive-date-range';
import { neutralizeCsvFormula, toCsvLines } from '@/lib/export';
import { stockMovementReasonLabel } from '@/lib/constants/stock-movement';
import { resolveStockMovementSource } from '@/lib/stock/movement-source';
import { QA_FIXTURE_NAME_PREFIX } from '@/lib/products/qaFixtureHygiene.core';
import { getTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';
import {
  formatStockMovementDisplayTimestamp,
  stockMovementDisplayTimeZone,
  stockMovementUtcIso,
} from '@/lib/stock/movement-timestamp';

const VALID_REASONS = new Set(Object.values(StockMovementReason));

/**
 * ARGUS #1157: Prisma `contains` compiles to LIKE/ILIKE, so a literal `%` or
 * `_` typed into the search box acted as a wildcard (`%` matched everything).
 * Escape them (and the escape char itself) so search stays literal.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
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

    if (!hasPermission(session.user, PERMISSIONS.STOCK.viewStock)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { searchParams } = request.nextUrl;
    // XC-01: malformed page/limit → 400 (was NaN past the clamp); from/to are
    // now validated ISO dates — garbage no longer reaches Prisma (BUG-40).
    const page = parseQueryInt(searchParams, 'page', { default: 1, min: 1 }) ?? 1;
    const limit = parseQueryInt(searchParams, 'limit', { default: 25, min: 1, max: 100 }) ?? 25;
    // ARGUS #184: validate with the shared parser (garbage still 400s) but
    // build the filter as inclusive local calendar days. `to` used to be UTC
    // midnight, which excluded everything written later that day.
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    parseQueryDate(searchParams, 'from');
    parseQueryDate(searchParams, 'to');
    const { from: fromDate, to: toDate } = resolveInclusiveDateRange(fromParam, toParam);
    // ARGUS #204: an inverted range is invalid input, not a valid empty
    // result. The UI shows the same message before it queries.
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'From must be on or before To',
            details: [{ path: 'from', message: 'From must be on or before To' }],
          },
        },
        { status: 400 },
      );
    }
    const reasonsParam = searchParams.get('reasons');
    const search = searchParams.get('search');
    const actorId = searchParams.get('actorId');
    const sortOrder = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc';
    const format = searchParams.get('format');

    // Build where clause. The live stock-control screen only shows movements
    // for live catalogue rows: soft-deleted/archived products and variants
    // (often QA fixtures, e.g. "QA Replacement Fixture …") must not reappear
    // in the operational ledger. The audit CLI applies the same live-row rule.
    const liveVariantFilter: Prisma.ProductVariantWhereInput = {
      deletedAt: null,
      product: {
        deletedAt: null,
        isArchived: false,
        // A fixture that is still live must not leak into the operational
        // ledger either; the prefix is the same one the purge CLI uses.
        NOT: {
          name: { startsWith: QA_FIXTURE_NAME_PREFIX, mode: 'insensitive' },
        },
      },
    };
    const where: Prisma.StockMovementWhereInput = {
      tenantId,
      variant: liveVariantFilter,
    };

    if (fromDate || toDate) {
      where.createdAt = {};
      if (fromDate) where.createdAt.gte = fromDate;
      if (toDate) where.createdAt.lte = toDate;
    }

    if (reasonsParam) {
      const reasons = reasonsParam
        .split(',')
        .filter((r): r is StockMovementReason => VALID_REASONS.has(r as StockMovementReason));
      if (reasons.length > 0) {
        where.reason = { in: reasons };
      }
    }

    if (search) {
      const literalSearch = escapeLikePattern(search);
      where.variant = {
        AND: [
          liveVariantFilter,
          {
            OR: [
              { sku: { contains: literalSearch, mode: 'insensitive' } },
              { product: { name: { contains: literalSearch, mode: 'insensitive' } } },
            ],
          },
        ],
      };
    }

    if (actorId) {
      where.actorId = actorId;
    }

    const include = {
      variant: {
        select: {
          sku: true,
          unit: true,
          form: true,
          packSize: true,
          lowStockThreshold: true,
          product: {
            select: {
              id: true,
              name: true,
              category: { select: { name: true } },
            },
          },
        },
      },
      actor: { select: { id: true, email: true } },
    };

    // CSV export
    if (format === 'csv') {
      const [movements, tenant] = await Promise.all([
        prisma.stockMovement.findMany({
          where,
          orderBy: { createdAt: sortOrder },
          include,
        }),
        prisma.tenant.findUnique({
          where: { id: tenantId },
          select: { settings: true },
        }),
      ]);

      // ARGUS #200/#1154: render the store clock in the human column and keep
      // a true UTC ISO instant (…Z) in `Timestamp (UTC)`. The UTC column must
      // never carry the local wall clock.
      const settings = (tenant?.settings ?? {}) as { timezone?: string };
      const displayTimeZone = stockMovementDisplayTimeZone(settings.timezone);

      // M35-01 (BUG-79): shared writer + unquoted header. The local `escapeCSV`
      // helper is gone so this route cannot drift from the other exports.
      const unitCatalog = await getTenantVariantUnitCatalog(tenantId);
      const csv = toCsvLines(
        [
          'Date',
          'Product',
          'SKU',
          'Form',
          'Pack Size',
          'Unit',
          'Reason',
          'Reason Label',
          'Change',
          'Before',
          'After',
          'Actor',
          'Note',
          // ARGUS #199: tie each row back to the document that produced it.
          'Source Type',
          'Source ID',
          'Sale ID',
          'Purchase Order ID',
          'Stock Take Session ID',
          'Batch ID',
          'Timestamp (UTC)',
        ],
        movements.map((m) => {
          const source = resolveStockMovementSource(m);
          return [
            formatStockMovementDisplayTimestamp(m.createdAt, displayTimeZone),
            // ARGUS #201: product name, SKU, variant text, actor and note are
            // user-entered. A leading = + - @ must not become a formula.
            neutralizeCsvFormula(m.variant.product.name),
            neutralizeCsvFormula(m.variant.sku),
            neutralizeCsvFormula(m.variant.form ?? ''),
            neutralizeCsvFormula(m.variant.packSize ?? ''),
            neutralizeCsvFormula(
              resolveRawMaterialUnitLabels(unitCatalog, m.variant.unit).shortLabel,
            ),
            m.reason,
            stockMovementReasonLabel(m.reason),
            m.quantityDelta > 0 ? `+${m.quantityDelta}` : String(m.quantityDelta),
            String(m.quantityBefore),
            String(m.quantityAfter),
            neutralizeCsvFormula(m.actor?.email ?? 'system'),
            neutralizeCsvFormula(m.note ?? ''),
            source?.label ?? '',
            source?.id ?? '',
            m.saleId ?? '',
            m.purchaseOrderId ?? '',
            m.stockTakeSessionId ?? '',
            m.batchId ?? '',
            stockMovementUtcIso(m.createdAt),
          ];
        }),
      );

      // Use the caller's calendar labels, not `toISOString()` - a local
      // end-of-day can fall on the previous UTC date.
      const fromStr = fromParam ? fromParam.trim().slice(0, 10) : '';
      const toStr = toParam ? toParam.trim().slice(0, 10) : '';
      // ARGUS #1158: an open-ended range used to produce "…-to-.csv". Name the
      // missing edge explicitly instead of leaving an empty segment.
      const todayStr = new Date().toISOString().slice(0, 10);
      const filename = fromDate || toDate
        ? `stock-movements-${fromStr || 'start'}-to-${toStr || todayStr}.csv`
        : 'stock-movements-all.csv';

      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    // Paginated JSON response
    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
        include,
      }),
      prisma.stockMovement.count({ where }),
    ]);

    const unitCatalog = await getTenantVariantUnitCatalog(tenantId);
    const enrichedMovements = movements.map((movement) => {
      const labels = resolveRawMaterialUnitLabels(unitCatalog, movement.variant.unit);
      return {
        ...movement,
        variant: {
          ...movement.variant,
          unitShortLabel: labels.shortLabel,
          unitAllowDecimal: labels.allowDecimal,
        },
      };
    });

    return NextResponse.json({
      success: true,
      data: enrichedMovements,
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
    return toErrorResponse(error, 'Stock movements');
  }
}
