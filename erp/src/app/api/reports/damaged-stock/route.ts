import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/constants/permissions";
import { requirePermissionResponse } from "@/lib/api/permission-guard";
import { buildDamagedStockReport } from "@/lib/reports/damagedStock.core";

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

function defaultFrom(): Date {
  const d = new Date();
  d.setDate(d.getDate() - 29);
  d.setHours(0, 0, 0, 0);
  return d;
}

function defaultTo(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * GET /api/reports/damaged-stock?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Returned items marked "not restocked" (damaged/unsellable), valued at the
 * original sale cost snapshot (fallback: current variant cost).
 */
export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return errorJson("UNAUTHORIZED", "Not authenticated", 401);
    }
    const tenantId = session.user.tenantId;
    if (!tenantId) {
      return errorJson("UNAUTHORIZED", "No tenant", 401);
    }

    const forbidden = requirePermissionResponse(session.user, PERMISSIONS.REPORT.viewStockReport);
    if (forbidden) return forbidden;

    const url = request.nextUrl;
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const from = fromParam ? new Date(`${fromParam}T00:00:00`) : defaultFrom();
    const to = toParam ? new Date(`${toParam}T23:59:59.999`) : defaultTo();
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return errorJson("BAD_REQUEST", "Invalid date parameters", 400);
    }

    const lines = await prisma.returnLine.findMany({
      where: {
        isRestocked: false,
        return: {
          tenantId,
          status: "COMPLETED",
          createdAt: { gte: from, lte: to },
        },
      },
      select: {
        id: true,
        quantity: true,
        variantId: true,
        productNameSnapshot: true,
        variantDescriptionSnapshot: true,
        originalSaleLine: {
          select: {
            costPriceSnapshot: true,
            sku: true,
            variant: {
              select: {
                sku: true,
                form: true,
                packSize: true,
                costPrice: true,
                product: { select: { name: true } },
              },
            },
          },
        },
        return: {
          select: {
            id: true,
            originalSaleId: true,
            reason: true,
            refundMethod: true,
            createdAt: true,
          },
        },
      },
    });

    const report = buildDamagedStockReport(
      lines.map((line) => {
        const variant = line.originalSaleLine.variant;
        return {
          id: line.id,
          quantity: line.quantity,
          variantId: line.variantId,
          originalSaleLine: {
            costPriceSnapshot: line.originalSaleLine.costPriceSnapshot,
          },
          variant: {
            sku: variant?.sku ?? line.originalSaleLine.sku ?? line.variantId,
            form: variant?.form ?? line.variantDescriptionSnapshot,
            packSize: variant?.packSize ?? null,
            costPrice: variant?.costPrice ?? '0',
            product: { name: variant?.product.name ?? line.productNameSnapshot },
          },
          return: line.return,
        };
      }),
    );
    return NextResponse.json({
      success: true,
      data: {
        ...report,
        period: { from: from.toISOString(), to: to.toISOString() },
      },
    });
  } catch (error) {
    console.error("GET /api/reports/damaged-stock error:", error);
    return errorJson("INTERNAL_ERROR", "Failed to generate report", 500);
  }
}
