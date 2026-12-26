/**
 * Inventory Service Layer — sole entry point for all stock mutations.
 *
 * All changes to ProductVariant.stockQuantity must go through adjustStock or
 * bulkAdjustStock. Direct calls to prisma.productVariant.update or
 * prisma.productVariant.updateMany for the stockQuantity field are forbidden
 * outside this module. This is a convention enforced by code review.
 */

import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import type { StockMovementReason } from '@/generated/prisma/client';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { computeStockTakeApprovalPlan } from '@/lib/services/stockTakeApproval.core';
import { dispatchWebhooks } from '@/lib/webhooks/dispatch';
import { lockForUpdate } from '@/lib/api/race-guard';
import { manualAdjustmentSideEffectSummary } from '@/lib/services/manualAdjustment.core';
import { invalidCountedQuantityRows } from '@/lib/services/stockTakePolicy.core';
import { applyQuantityDelta, formatQuantity, roundQuantity } from '@/lib/units/quantity.core';

// ── Transaction Client Type ──────────────────────────────────────────────────

export type TxClient = Omit<
  typeof prisma,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

// ── Input Types ──────────────────────────────────────────────────────────────

export interface AdjustStockOptions {
  quantityDelta: number;
  reason: StockMovementReason;
  note?: string | undefined;
  saleId?: string | undefined;
  purchaseOrderId?: string | undefined;
  stockTakeSessionId?: string | undefined;
  /** Optional originating batch (doc 29) for traceability of the movement. */
  batchId?: string | undefined;
}

export interface AdjustStockInput {
  tenantId: string;
  variantId: string;
  actorId: string;
  options: AdjustStockOptions;
}

export interface BulkAdjustStockInput {
  tenantId: string;
  actorId: string;
  adjustments: (AdjustStockOptions & { variantId: string })[];
}

export interface GetStockMovementsFilters {
  variantId?: string;
  reason?: StockMovementReason;
  from?: Date;
  to?: Date;
  actorId?: string;
  page?: number;
  limit?: number;
}

export interface CreateStockTakeSessionInput {
  categoryId?: string;
  notes?: string;
}

export interface PaginationInput {
  page?: number;
  limit?: number;
}

// ── Private Helper: Core Adjust Logic ────────────────────────────────────────

export async function adjustStockInTx(
  tx: TxClient,
  tenantId: string,
  variantId: string,
  /**
   * Nullable: `StockMovement.actorId` is optional, so a SYSTEM repair (audit /
   * data-reconciliation CLI) can write a movement with no human actor. Every
   * UI/service caller still passes the acting user.
   */
  actorId: string | null,
  options: AdjustStockOptions,
) {
  // ARGUS #192: serialize every stock mutation on the variant row. Without
  // this, two concurrent adjustments both read the same `stockQuantity`, both
  // pass the negative-stock check, and their movement rows record the same
  // false before→after chain. SELECT … FOR UPDATE makes the second writer
  // wait, then re-read the committed value, so the ledger records the true
  // before/after and stock can never cross zero.
  await lockForUpdate(tx, 'product_variants', '"id" = $1 AND "tenantId" = $2', [
    variantId,
    tenantId,
  ]);

  const variant = await tx.productVariant.findUnique({
    where: { id: variantId },
    select: { stockQuantity: true, tenantId: true },
  });

  if (!variant) {
    throw new Error(`Variant not found: ${variantId}`);
  }

  if (variant.tenantId !== tenantId) {
    throw new Error('Authorization error: variant does not belong to this tenant');
  }

  const currentQty = roundQuantity(variant.stockQuantity);
  let newQuantity: number;
  try {
    newQuantity = applyQuantityDelta(currentQty, options.quantityDelta);
  } catch {
    throw new Error(
      `Insufficient stock: attempting to reduce by ${formatQuantity(Math.abs(options.quantityDelta))} but only ${formatQuantity(currentQty)} available`,
    );
  }

  const roundedDelta = roundQuantity(options.quantityDelta);
  const updated = await tx.productVariant.update({
    where: { id: variantId },
    data: { stockQuantity: newQuantity },
  });

  await tx.stockMovement.create({
    data: {
      tenantId,
      variantId,
      reason: options.reason,
      quantityDelta: roundedDelta,
      quantityBefore: currentQty,
      quantityAfter: newQuantity,
      actorId,
      note: options.note ?? null,
      saleId: options.saleId ?? null,
      purchaseOrderId: options.purchaseOrderId ?? null,
      stockTakeSessionId: options.stockTakeSessionId ?? null,
      batchId: options.batchId ?? null,
    },
  });

  return updated;
}

// ── Step 2: adjustStock ──────────────────────────────────────────────────────

export async function adjustStock(input: AdjustStockInput) {
  const result = await prisma.$transaction(async (tx) => {
    return adjustStockInTx(tx, input.tenantId, input.variantId, input.actorId, input.options);
  });

  await recordManualAdjustmentSideEffects(input);

  return result;
}

/**
 * ARGUS #181 / #186 - audit + webhook for a manual adjustment.
 *
 * Extracted so the adjust API routes (which own their low-stock notification
 * transactions) record the same audit trail as `adjustStock` instead of
 * silently bypassing it. System-only reasons are ignored: their originating
 * flows own the audit story.
 *
 * ARGUS #186: this is awaited by every caller. The previous fire-and-forget
 * version could be frozen when a serverless request returned, dropping the
 * STOCK_ADJUSTED row and the `stock.adjusted` delivery without any trace.
 * Both writes stay best-effort (audit swallows its own errors; the webhook
 * dispatch failure is logged) so a committed stock movement is never turned
 * into a 500 by a side-effect outage.
 */
export async function recordManualAdjustmentSideEffects(input: AdjustStockInput): Promise<void> {
  const summary = manualAdjustmentSideEffectSummary(input.options);
  if (!summary) return;

  await createAuditLog({
    tenantId: input.tenantId,
    actorId: input.actorId,
    actorRole: 'USER',
    entityType: 'Stock',
    entityId: input.variantId,
    action: AUDIT_ACTIONS.STOCK_ADJUSTED,
    after: {
      quantityDelta: summary.quantityDelta,
      reason: summary.reason,
      note: summary.note,
    },
  });

  try {
    await dispatchWebhooks(input.tenantId, 'stock.adjusted', {
      variantId: input.variantId,
      ...summary,
    });
  } catch (error) {
    console.error('stock.adjusted webhook dispatch failed:', error);
  }
}

// ── Step 3: bulkAdjustStock ──────────────────────────────────────────────────

export async function bulkAdjustStock(input: BulkAdjustStockInput) {
  const results = await prisma.$transaction(async (tx) => {
    // ARGUS #192: same stable lock order as the bulk route so overlapping
    // batches cannot deadlock; adjustStockInTx then serializes per row.
    const variantIds = [...new Set(input.adjustments.map((a) => a.variantId))].sort();
    for (const variantId of variantIds) {
      await lockForUpdate(tx, 'product_variants', '"id" = $1 AND "tenantId" = $2', [
        variantId,
        input.tenantId,
      ]);
    }

    const results = [];
    for (const adj of input.adjustments) {
      const result = await adjustStockInTx(tx, input.tenantId, adj.variantId, input.actorId, {
        quantityDelta: adj.quantityDelta,
        reason: adj.reason,
        note: adj.note,
        saleId: adj.saleId,
        purchaseOrderId: adj.purchaseOrderId,
        stockTakeSessionId: adj.stockTakeSessionId,
        batchId: adj.batchId,
      });
      results.push(result);
    }
    return results;
  });

  // ARGUS #186: the service path emits the same per-row audit/webhook side
  // effects as the bulk API route, so a future caller cannot bypass them.
  await Promise.all(
    input.adjustments.map((adj) =>
      recordManualAdjustmentSideEffects({
        tenantId: input.tenantId,
        variantId: adj.variantId,
        actorId: input.actorId,
        options: adj,
      }),
    ),
  );

  return results;
}

// ── Step 4: getStockMovements ────────────────────────────────────────────────

export async function getStockMovements(
  tenantId: string,
  filters: GetStockMovementsFilters = {},
) {
  const { variantId, reason, from, to, actorId, page = 1, limit = 30 } = filters;

  const where: Prisma.StockMovementWhereInput = { tenantId };

  if (variantId) where.variantId = variantId;
  if (reason) where.reason = reason;
  if (actorId) where.actorId = actorId;
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    };
  }

  const skip = (page - 1) * limit;

  const [movements, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        actor: { select: { id: true, email: true } },
        variant: {
          select: {
            sku: true,
            product: { select: { name: true } },
          },
        },
      },
      skip,
      take: limit,
    }),
    prisma.stockMovement.count({ where }),
  ]);

  return { movements, total };
}

// ── Step 5: createStockTakeSession ───────────────────────────────────────────

export async function createStockTakeSession(
  tenantId: string,
  actorId: string,
  options: CreateStockTakeSessionInput = {},
) {
  const { categoryId, notes } = options;

  return prisma.$transaction(async (tx) => {
    if (categoryId) {
      const category = await tx.category.findUnique({
        where: { id: categoryId },
        select: { tenantId: true },
      });
      if (!category || category.tenantId !== tenantId) {
        throw new Error('Category not found or does not belong to this tenant');
      }
    }

    const session = await tx.stockTakeSession.create({
      data: {
        tenantId,
        status: 'IN_PROGRESS',
        initiatedById: actorId,
        startedAt: new Date(),
        categoryId: categoryId ?? null,
        notes: notes ?? null,
      },
    });

    let itemCount = 0;

    if (categoryId) {
      const variants = await tx.productVariant.findMany({
        where: {
          tenantId,
          deletedAt: null,
          product: { categoryId, deletedAt: null },
        },
        select: { id: true, stockQuantity: true },
      });

      if (variants.length > 0) {
        await tx.stockTakeItem.createMany({
          data: variants.map((v) => ({
            sessionId: session.id,
            variantId: v.id,
            systemQuantity: v.stockQuantity,
          })),
        });
        itemCount = variants.length;
      }
    }

    return { session, itemCount };
  });
}

// ── Step 6: addStockTakeItem ─────────────────────────────────────────────────

export async function addStockTakeItem(
  sessionId: string,
  tenantId: string,
  variantId: string,
) {
  const session = await prisma.stockTakeSession.findUnique({
    where: { id: sessionId },
    select: { tenantId: true, status: true },
  });

  if (!session || session.tenantId !== tenantId) {
    throw new Error('Stock take session not found or does not belong to this tenant');
  }
  if (session.status !== 'IN_PROGRESS') {
    throw new Error('Stock take session is not in progress');
  }

  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: { tenantId: true, stockQuantity: true },
  });

  if (!variant || variant.tenantId !== tenantId) {
    throw new Error('Variant not found or does not belong to this tenant');
  }

  const existing = await prisma.stockTakeItem.findUnique({
    where: { sessionId_variantId: { sessionId, variantId } },
  });

  if (existing) return existing;

  return prisma.stockTakeItem.create({
    data: {
      sessionId,
      variantId,
      systemQuantity: variant.stockQuantity,
    },
  });
}

// ── Step 7: updateStockTakeItem ──────────────────────────────────────────────

export async function updateStockTakeItem(
  sessionId: string,
  itemId: string,
  countedQuantity: number | null,
) {
  // ARGUS #208: null clears the count (`not counted`); only a real number can
  // be negative.
  if (countedQuantity !== null && countedQuantity < 0) {
    throw new Error('Counted quantity cannot be negative');
  }

  const item = await prisma.stockTakeItem.findUnique({
    where: { id: itemId },
    select: { sessionId: true, systemQuantity: true },
  });

  if (!item || item.sessionId !== sessionId) {
    throw new Error('Stock take item not found or does not belong to this session');
  }

  const session = await prisma.stockTakeSession.findUnique({
    where: { id: sessionId },
    select: { status: true },
  });

  if (!session || session.status !== 'IN_PROGRESS') {
    throw new Error('Stock take session is not in progress');
  }

  const discrepancy =
    countedQuantity === null
      ? null
      : roundQuantity(countedQuantity) - roundQuantity(item.systemQuantity);

  return prisma.stockTakeItem.update({
    where: { id: itemId },
    data: {
      countedQuantity: countedQuantity === null ? null : roundQuantity(countedQuantity),
      discrepancy,
      updatedAt: new Date(),
    },
  });
}

// ── Step 8: completeStockTakeSession ─────────────────────────────────────────

export async function completeStockTakeSession(
  sessionId: string,
  tenantId: string,
  actorId: string,
) {
  const session = await prisma.stockTakeSession.findUnique({
    where: { id: sessionId },
    select: { tenantId: true, status: true, initiatedById: true },
  });

  if (!session || session.tenantId !== tenantId) {
    throw new Error('Stock take session not found or does not belong to this tenant');
  }
  if (session.status !== 'IN_PROGRESS') {
    throw new Error('Stock take session is not in progress');
  }
  if (session.initiatedById !== actorId) {
    throw new Error('Only the initiator can complete the stock take session');
  }

  const items = await prisma.stockTakeItem.findMany({
    where: { sessionId },
    include: { variant: { select: { sku: true } } },
  });

  // ARGUS #187 (BUG-42): a legacy or direct-database row with a negative count
  // must not reach approval. Reject it before the status transition.
  const invalidCounts = invalidCountedQuantityRows(items);
  if (invalidCounts.length > 0) {
    throw new Error(
      `Invalid counted quantity for ${invalidCounts.map((row) => row.label).join(', ')}`,
    );
  }

  const uncounted = items.filter((i) => i.countedQuantity === null);
  if (uncounted.length > 0) {
    const skus = uncounted.map((i) => i.variant.sku).join(', ');
    throw new Error(`Cannot complete: uncounted items remain - ${skus}`);
  }

  const updated = await prisma.stockTakeSession.update({
    where: { id: sessionId },
    data: { status: 'PENDING_APPROVAL', completedAt: new Date() },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'STAFF',
    entityType: 'StockTakeSession',
    entityId: sessionId,
    action: 'STOCK_TAKE_COMPLETED',
  });

  return updated;
}

// ── Step 9: approveStockTake ─────────────────────────────────────────────────

export async function approveStockTake(
  sessionId: string,
  tenantId: string,
  actorId: string,
) {
  const session = await prisma.stockTakeSession.findUnique({
    where: { id: sessionId },
    select: { tenantId: true, status: true, initiatedById: true },
  });

  if (!session || session.tenantId !== tenantId) {
    throw new Error('Stock take session not found or does not belong to this tenant');
  }
  if (session.status !== 'PENDING_APPROVAL') {
    throw new Error('Stock take session is not pending approval');
  }
  // ARGUS #187 (BUG-43): the route checks this for a typed 403; the service
  // repeats it so any direct caller cannot bypass maker-checker.
  if (session.initiatedById === actorId) {
    throw new Error('You cannot approve a stock take you initiated');
  }

  const items = await prisma.stockTakeItem.findMany({
    where: { sessionId },
    select: {
      variantId: true,
      countedQuantity: true,
      systemQuantity: true,
      discrepancy: true,
    },
  });

  // ARGUS #187 (BUG-42): defend the approval path against a legacy/manual row
  // that still holds a negative or fractional count.
  const invalidCounts = invalidCountedQuantityRows(items);
  if (invalidCounts.length > 0) {
    throw new Error(
      `Invalid counted quantity for ${invalidCounts.map((row) => row.label).join(', ')}`,
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    // Stock can move between the count and approval (sales, receipts,
    // adjustments). Applying the session-start discrepancy would then leave the
    // variant at the wrong quantity, so the delta is recomputed against the
    // current stock and the variants end at exactly what was counted
    // (ARGUS #138).
    const variantIds = items
      .filter((item) => item.countedQuantity !== null)
      .map((item) => item.variantId);
    const currentVariants =
      variantIds.length > 0
        ? await tx.productVariant.findMany({
            where: { id: { in: variantIds }, tenantId },
            select: { id: true, stockQuantity: true },
          })
        : [];
    const currentById = new Map(currentVariants.map((variant) => [variant.id, variant.stockQuantity]));

    const plan = computeStockTakeApprovalPlan(items, (variantId) => currentById.get(variantId));

    if (plan.missingVariantIds.length > 0) {
      throw new Error(
        `Cannot approve: variant(s) no longer exist - ${plan.missingVariantIds.join(', ')}`,
      );
    }

    for (const adjustment of plan.adjustments) {
      if (adjustment.quantityDelta !== 0) {
        await adjustStockInTx(tx, tenantId, adjustment.variantId, actorId, {
          quantityDelta: adjustment.quantityDelta,
          reason: 'STOCK_TAKE_ADJUSTMENT',
          stockTakeSessionId: sessionId,
        });
      }

      // Keep the stored line truthful for the session detail: its discrepancy
      // now explains the adjustment that was actually applied.
      await tx.stockTakeItem.updateMany({
        where: { sessionId, variantId: adjustment.variantId },
        data: { discrepancy: adjustment.quantityDelta },
      });
    }

    const session = await tx.stockTakeSession.update({
      where: { id: sessionId },
      data: {
        status: 'APPROVED',
        approvedById: actorId,
        approvedAt: new Date(),
      },
    });

    return {
      session,
      adjustmentCount: plan.adjustments.filter((adjustment) => adjustment.quantityDelta !== 0).length,
      adjustments: plan.adjustments,
    };
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'STAFF',
    entityType: 'StockTakeSession',
    entityId: sessionId,
    action: 'STOCK_TAKE_APPROVED',
    after: { adjustmentCount: result.adjustmentCount },
  });

  return {
    session: result.session,
    adjustmentCount: result.adjustmentCount,
    adjustments: result.adjustments,
  };
}

// ── Step 10: rejectStockTake ─────────────────────────────────────────────────

export async function rejectStockTake(
  sessionId: string,
  tenantId: string,
  actorId: string,
  reason: string,
) {
  const session = await prisma.stockTakeSession.findUnique({
    where: { id: sessionId },
    select: { tenantId: true, status: true, notes: true },
  });

  if (!session || session.tenantId !== tenantId) {
    throw new Error('Stock take session not found or does not belong to this tenant');
  }
  if (session.status !== 'PENDING_APPROVAL') {
    throw new Error('Stock take session is not pending approval');
  }

  const updatedNotes = session.notes ? `${session.notes}\nRejection reason: ${reason}` : `Rejection reason: ${reason}`;

  const updated = await prisma.stockTakeSession.update({
    where: { id: sessionId },
    data: {
      status: 'REJECTED',
      approvedById: actorId,
      approvedAt: new Date(),
      notes: updatedNotes,
    },
  });

  await createAuditLog({
    tenantId,
    actorId,
    actorRole: 'STAFF',
    entityType: 'StockTakeSession',
    entityId: sessionId,
    action: 'STOCK_TAKE_REJECTED',
    after: { reason },
  });

  return updated;
}

// ── Step 11: getLowStockVariants ──────────────────────────────────────────────

export async function getLowStockVariants(
  tenantId: string,
  pagination: PaginationInput = {},
) {
  const { page = 1, limit = 30 } = pagination;
  const offset = (page - 1) * limit;

  const variants = await prisma.$queryRaw<
    {
      id: string;
      sku: string;
      stockQuantity: number;
      lowStockThreshold: number;
      productName: string;
      categoryName: string;
    }[]
  >(
    Prisma.sql`
      SELECT
        pv."id",
        pv."sku",
        pv."stockQuantity",
        pv."lowStockThreshold",
        p."name" AS "productName",
        c."name" AS "categoryName"
      FROM "product_variants" pv
      JOIN "products" p ON p."id" = pv."productId"
      JOIN "categories" c ON c."id" = p."categoryId"
      WHERE pv."tenantId" = ${tenantId}
        AND pv."deletedAt" IS NULL
        AND p."deletedAt" IS NULL
        AND p."isArchived" = false
        AND p."lowStockAlertsEnabled" = true
        AND pv."lowStockThreshold" > 0
        AND pv."stockQuantity" <= pv."lowStockThreshold"
      ORDER BY
        CASE WHEN pv."lowStockThreshold" = 0 THEN 0
             ELSE pv."stockQuantity"::float / pv."lowStockThreshold"::float
        END ASC
      LIMIT ${limit}
      OFFSET ${offset}
    `,
  );

  const totalResult = await prisma.$queryRaw<{ count: bigint }[]>(
    Prisma.sql`
      SELECT COUNT(*)::bigint AS "count"
      FROM "product_variants" pv
      JOIN "products" p ON p."id" = pv."productId"
      WHERE pv."tenantId" = ${tenantId}
        AND pv."deletedAt" IS NULL
        AND p."deletedAt" IS NULL
        AND p."isArchived" = false
        AND p."lowStockAlertsEnabled" = true
        AND pv."lowStockThreshold" > 0
        AND pv."stockQuantity" <= pv."lowStockThreshold"
    `,
  );

  const total = Number(totalResult[0]?.count ?? 0);

  return { variants, total };
}

// ── Step 12: getStockValuation ───────────────────────────────────────────────

export async function getStockValuation(tenantId: string) {
  const result = await prisma.$queryRaw<
    { totalCostValue: Prisma.Decimal; totalRetailValue: Prisma.Decimal }[]
  >(
    Prisma.sql`
      SELECT
        COALESCE(SUM("costPrice" * "stockQuantity"), 0) AS "totalCostValue",
        COALESCE(SUM("retailPrice" * "stockQuantity"), 0) AS "totalRetailValue"
      FROM "product_variants"
      WHERE "tenantId" = ${tenantId}
        AND "deletedAt" IS NULL
        AND "stockQuantity" > 0
    `,
  );

  return {
    totalCostValue: result[0]?.totalCostValue ?? new Prisma.Decimal(0),
    totalRetailValue: result[0]?.totalRetailValue ?? new Prisma.Decimal(0),
  };
}
