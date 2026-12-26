import { prisma } from '@/lib/prisma';
import Decimal from 'decimal.js';
import { PaymentMethodDirection, POStatus, StockMovementReason } from '@/generated/prisma/client';
import type { DiscountType, Prisma } from '@/generated/prisma/client';
import { adjustStockInTx } from '@/lib/services/inventory.service';
import { lockForUpdate } from '@/lib/api/race-guard';
import { computePurchaseOrderTotals } from '@/lib/services/purchaseOrderTotals';
import { computePurchaseOrderPayable } from '@/lib/services/purchaseOrderPayable.core';
import { computePurchaseOrderPaymentState } from '@/lib/services/purchaseOrderPaymentState.core';
import { buildPurchaseOrderDateRange } from '@/lib/services/purchaseOrderDateRange.core';
import { purchaseOrderDeliveryDateError } from '@/lib/services/purchaseOrderDelivery.core';
import {
  canCancelPurchaseOrder,
  isPurchaseOrderFinanciallyLocked,
} from '@/lib/services/purchaseOrderPermissions.core';
import {
  generatePurchaseOrderReference,
  isPurchaseOrderReferenceTaken,
} from '@/lib/services/purchaseOrderReference';
import { purchaseOrderAuditSnapshot } from '@/lib/services/purchaseOrderAudit.core';
import { AUDIT_ACTIONS, createAuditLog } from '@/lib/services/audit.service';
import { listRawMaterialUnitCatalog } from '@/lib/services/rawMaterialUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';
import {
  applyQuantityDeltaDecimal,
  roundRawMaterialQuantity,
} from '@/lib/services/rawMaterial.core';
import {
  isValidQuantityForUnit,
  quantityValidationMessage,
  roundQuantity,
} from '@/lib/units/quantity.core';
import {
  attachVariantUnits,
  getTenantVariantUnitCatalog,
} from '@/lib/services/productUnit.service';
// ── Private Helpers ──────────────────────────────────────────────────────────

function buildVariantDescription(variant: {
  form?: string | null;
  packSize?: string | null;
}): string {
  const parts: string[] = [];
  if (variant.form) parts.push(variant.form);
  if (variant.packSize) parts.push(variant.packSize);
  return parts.length > 0 ? parts.join(' / ') : 'Default';
}

const VALID_TRANSITIONS: Record<string, POStatus[]> = {
  [POStatus.DRAFT]: [POStatus.SENT, POStatus.CANCELLED],
  [POStatus.SENT]: [POStatus.CANCELLED],
};

type PurchaseOrderLineType = 'PRODUCT' | 'RAW_MATERIAL';

interface PurchaseOrderLineInput {
  lineType?: PurchaseOrderLineType | undefined;
  variantId?: string | undefined;
  rawMaterialId?: string | undefined;
  orderedQty: number;
  expectedCostPrice: number | string;
}

interface PreparedProductLine {
  variantId: string;
  orderedQty: number;
  expectedCostPrice: number;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
}

interface PreparedRawMaterialLine {
  rawMaterialId: string;
  orderedQty: Decimal;
  expectedCostPrice: number;
  rawMaterialNameSnapshot: string;
  rawMaterialUnitSnapshot: string;
}

interface PreparedPOLines {
  productLines: PreparedProductLine[];
  rawMaterialLines: PreparedRawMaterialLine[];
  costingLines: Array<{ orderedQty: number; expectedCostPrice: number }>;
}

function lineTypeOf(line: { lineType?: PurchaseOrderLineType | undefined }): PurchaseOrderLineType {
  return line.lineType === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT';
}

async function preparePOLines(
  tenantId: string,
  lines: PurchaseOrderLineInput[],
): Promise<PreparedPOLines> {
  const productInputs = lines.filter((line) => lineTypeOf(line) === 'PRODUCT');
  const rawInputs = lines.filter((line) => lineTypeOf(line) === 'RAW_MATERIAL');

  const productLines: PreparedProductLine[] = [];
  const rawMaterialLines: PreparedRawMaterialLine[] = [];
  const costingLines: Array<{ orderedQty: number; expectedCostPrice: number }> = [];

  if (productInputs.length > 0) {
    const variantIds = productInputs.map((line) => line.variantId ?? '');
    const [variants, unitCatalog] = await Promise.all([
      prisma.productVariant.findMany({
        where: { id: { in: variantIds }, tenantId },
        include: { product: { select: { name: true } } },
      }),
      getTenantVariantUnitCatalog(tenantId),
    ]);
    const variantMap = new Map(variants.map((variant) => [variant.id, variant]));

    for (const line of productInputs) {
      const variant = variantMap.get(line.variantId ?? '');
      if (!variant) {
        throw new Error(`Variant not found: ${line.variantId ?? ''}`);
      }
      const allowDecimal = resolveRawMaterialUnitLabels(unitCatalog, variant.unit).allowDecimal;
      if (!isValidQuantityForUnit(line.orderedQty, allowDecimal, { positive: true })) {
        throw new Error(
          `Product quantity invalid for ${variant.product.name}: ${quantityValidationMessage(
            allowDecimal,
          )}`,
        );
      }
      const qty = roundQuantity(line.orderedQty);
      const cost = new Decimal(line.expectedCostPrice);
      productLines.push({
        variantId: variant.id,
        orderedQty: qty,
        expectedCostPrice: cost.toDecimalPlaces(2).toNumber(),
        productNameSnapshot: variant.product.name,
        variantDescriptionSnapshot: buildVariantDescription(variant),
      });
      costingLines.push({
        orderedQty: qty,
        expectedCostPrice: Number(line.expectedCostPrice),
      });
    }
  }

  if (rawInputs.length > 0) {
    const rawMaterialIds = rawInputs.map((line) => line.rawMaterialId ?? '');
    const [materials, unitCatalog] = await Promise.all([
      prisma.rawMaterial.findMany({
        where: { id: { in: rawMaterialIds }, tenantId },
        select: { id: true, name: true, unit: true, isActive: true, deletedAt: true },
      }),
      listRawMaterialUnitCatalog(tenantId),
    ]);
    const materialMap = new Map(materials.map((material) => [material.id, material]));

    for (const line of rawInputs) {
      const material = materialMap.get(line.rawMaterialId ?? '');
      if (!material || material.deletedAt || !material.isActive) {
        throw new Error(`Raw material not found: ${line.rawMaterialId ?? ''}`);
      }
      const qty = roundRawMaterialQuantity(new Decimal(line.orderedQty));
      if (qty.lte(0)) {
        throw new Error('Raw material quantity must be greater than 0');
      }
      const labels = resolveRawMaterialUnitLabels(unitCatalog, material.unit);
      const cost = new Decimal(line.expectedCostPrice);
      rawMaterialLines.push({
        rawMaterialId: material.id,
        orderedQty: qty,
        expectedCostPrice: cost.toDecimalPlaces(2).toNumber(),
        rawMaterialNameSnapshot: material.name,
        rawMaterialUnitSnapshot: labels.shortLabel,
      });
      costingLines.push({
        orderedQty: qty.toNumber(),
        expectedCostPrice: Number(line.expectedCostPrice),
      });
    }
  }

  return { productLines, rawMaterialLines, costingLines };
}

function rawMaterialLineCosting(line: {
  orderedQty: Decimal;
  receivedQty: Decimal;
  expectedCostPrice: Decimal;
  actualCostPrice: Decimal | null;
}) {
  return {
    orderedQty: line.orderedQty.toNumber(),
    receivedQty: line.receivedQty.toNumber(),
    expectedCostPrice: line.expectedCostPrice,
    actualCostPrice: line.actualCostPrice,
  };
}

// ── Create PO ────────────────────────────────────────────────────────────────

type CreatePOLineInput = PurchaseOrderLineInput;

interface CreatePOInput {
  supplierId: string;
  lines: CreatePOLineInput[];
  /** Operator-supplied reference; auto-generated per tenant/month when absent. */
  referenceNo?: string | undefined;
  /** Document date; defaults to now. Lets a manager backdate a PO. */
  orderDate?: string | Date | undefined;
  expectedDeliveryDate?: string | undefined;
  notes?: string | undefined;
  discountType?: DiscountType | null | undefined;
  discountValue?: number | string | null | undefined;
  paymentTermDays?: number | null | undefined;
  paymentMethodOptionId?: string | null | undefined;
  paymentAccountId?: string | null | undefined;
  /** Create as SENT straight away instead of the DRAFT default. */
  status?: POStatus | undefined;
}

const MAX_REFERENCE_ATTEMPTS = 5;

/**
 * Supplier payments can only use OUTBOUND/BOTH methods, and the chosen
 * account must actually be assigned to that method (mirrors New Sale's
 * account/method mapping check). Existing optional account-only POs keep
 * working when no method is supplied.
 */
async function assertSupplierPaymentSelection(
  tenantId: string,
  paymentMethodOptionId: string | null | undefined,
  paymentAccountId: string | null | undefined,
): Promise<void> {
  if (paymentMethodOptionId) {
    const method = await prisma.paymentMethodOption.findFirst({
      where: { id: paymentMethodOptionId, tenantId, isActive: true },
      select: { id: true, direction: true },
    });
    if (!method) {
      throw new Error('Payment method not found or closed');
    }
    if (
      method.direction !== PaymentMethodDirection.OUTBOUND &&
      method.direction !== PaymentMethodDirection.BOTH
    ) {
      throw new Error('Payment method cannot be used for supplier payments');
    }
  }

  if (paymentAccountId) {
    const account = await prisma.paymentAccount.findFirst({
      where: { id: paymentAccountId, tenantId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!account) {
      throw new Error('Payment account not found or closed');
    }
  }

  if (paymentMethodOptionId && paymentAccountId) {
    const mapping = await prisma.paymentMethodAccount.findFirst({
      where: {
        tenantId,
        methodId: paymentMethodOptionId,
        accountId: paymentAccountId,
        account: { status: 'ACTIVE' },
      },
      select: { id: true },
    });
    if (!mapping) {
      throw new Error('Payment account is not assigned to the selected payment method');
    }
  }
}

export async function createPO(
  tenantId: string,
  createdById: string,
  input: CreatePOInput,
  actorRole = 'USER',
) {
  if (input.lines.length === 0) {
    throw new Error('At least one line is required');
  }

  // Verify supplier ownership
  const supplier = await prisma.supplier.findFirst({
    where: { id: input.supplierId, tenantId, isActive: true },
  });
  if (!supplier) {
    throw new Error('Supplier not found');
  }

  await assertSupplierPaymentSelection(
    tenantId,
    input.paymentMethodOptionId,
    input.paymentAccountId,
  );

  const prepared = await preparePOLines(tenantId, input.lines);

  // One shared calculation so the form preview, the API validator and the
  // stored totals can never disagree.
  const totals = computePurchaseOrderTotals(
    prepared.costingLines.map((line) => ({
      orderedQty: line.orderedQty,
      unitCost: line.expectedCostPrice,
    })),
    { discountType: input.discountType ?? null, discountValue: input.discountValue ?? null },
  );

  const orderDate = input.orderDate ? new Date(input.orderDate) : new Date();

  // ARGUS #233: delivery must be on/after the order date.
  const deliveryError = purchaseOrderDeliveryDateError(orderDate, input.expectedDeliveryDate);
  if (deliveryError) throw new Error(deliveryError);

  const customReference = input.referenceNo?.trim();

  // A user-typed reference must be unique; a generated one can lose a race with
  // a concurrent create, so retry instead of surfacing a 409 the user can't fix.
  for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
    const referenceNo = customReference || (await generatePurchaseOrderReference(tenantId, orderDate));

    if (customReference) {
      const taken = await isPurchaseOrderReferenceTaken(tenantId, customReference);
      if (taken) {
        throw new Error(`Reference "${customReference}" is already in use`);
      }
    }

    try {
      const created = await prisma.purchaseOrder.create({
        data: {
          tenantId,
          referenceNo,
          supplierId: input.supplierId,
          createdById,
          orderDate,
          status: input.status ?? POStatus.DRAFT,
          subtotalAmount: totals.subtotal,
          discountType: input.discountType ?? null,
          discountValue: new Decimal(input.discountValue ?? 0).toDecimalPlaces(4).toNumber(),
          discountAmount: totals.discountAmount,
          totalAmount: totals.total,
          ...(input.expectedDeliveryDate !== undefined && {
            expectedDeliveryDate: new Date(input.expectedDeliveryDate),
          }),
          ...(input.paymentTermDays !== undefined && input.paymentTermDays !== null
            ? { paymentTermDays: input.paymentTermDays }
            : {}),
          ...(input.paymentMethodOptionId
            ? { paymentMethodOptionId: input.paymentMethodOptionId }
            : {}),
          ...(input.paymentAccountId ? { paymentAccountId: input.paymentAccountId } : {}),
          ...(input.notes !== undefined && { notes: input.notes }),
          ...(prepared.productLines.length > 0 && {
            lines: { create: prepared.productLines },
          }),
          ...(prepared.rawMaterialLines.length > 0 && {
            rawMaterialLines: { create: prepared.rawMaterialLines },
          }),
        },
        include: {
          lines: true,
          rawMaterialLines: true,
          supplier: true,
        },
      });

      await createAuditLog({
        tenantId,
        actorId: createdById,
        actorRole,
        entityType: 'PurchaseOrder',
        entityId: created.id,
        action: AUDIT_ACTIONS.PURCHASE_ORDER_CREATED,
        after: purchaseOrderAuditSnapshot(created),
      });

      return created;
    } catch (error) {
      const isReferenceCollision =
        !customReference &&
        error instanceof Error &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002';

      if (!isReferenceCollision || attempt === MAX_REFERENCE_ATTEMPTS) {
        throw error;
      }
    }
  }

  throw new Error('Could not allocate a purchase order reference - please retry');
}

// ── Get PO by ID ─────────────────────────────────────────────────────────────

export async function getPOById(tenantId: string, poId: string) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
    include: {
      supplier: true,
      tenant: { select: { name: true } },
      createdBy: { select: { id: true, email: true } },
      paymentMethodOption: { select: { name: true } },
      payments: { select: { amount: true } },
      lines: {
        include: {
          variant: {
            select: {
              sku: true,
              form: true,
              packSize: true,
              unit: true,
              costPrice: true,
              stockQuantity: true,
              imageUrls: true,
              product: { select: { name: true } },
            },
          },
        },
      },
      rawMaterialLines: true,
    },
  });

  if (!po) {
    throw new Error('Purchase order not found');
  }

  const { lines: productLines, rawMaterialLines, paymentMethodOption, ...poRest } = po;
  const paymentAccountName = po.paymentAccountId
    ? (
        await prisma.paymentAccount.findFirst({
          where: { id: po.paymentAccountId, tenantId },
          select: { name: true },
        })
      )?.name ?? null
    : null;
  const variantLines = await Promise.all(
    productLines.map(async (line) => {
      if (!line.variant) return { ...line, lineType: 'PRODUCT' as const };
      const [variant] = await attachVariantUnits(tenantId, [line.variant]);
      return {
        ...line,
        variant: variant ?? line.variant,
        lineType: 'PRODUCT' as const,
      };
    }),
  );
  const lines = [
    ...variantLines,
    ...rawMaterialLines.map((line) => ({
      id: line.id,
      lineType: 'RAW_MATERIAL' as const,
      variantId: null as string | null,
      rawMaterialId: line.rawMaterialId,
      productNameSnapshot: line.rawMaterialNameSnapshot,
      variantDescriptionSnapshot: line.rawMaterialUnitSnapshot,
      orderedQty: line.orderedQty.toNumber(),
      receivedQty: line.receivedQty.toNumber(),
      isFullyReceived: line.isFullyReceived,
      expectedCostPrice: line.expectedCostPrice,
      actualCostPrice: line.actualCostPrice,
      variant: null,
      createdAt: line.createdAt,
    })),
  ];

  const costing = computePurchaseOrderPayable(
    [...productLines, ...rawMaterialLines.map(rawMaterialLineCosting)],
    po.discountAmount,
    po.totalAmount,
  );
  const paidTotal = po.payments
    .reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0))
    .toDecimalPlaces(2)
    .toNumber();

  const paymentSummary = computePurchaseOrderPaymentState(
    costing.payable,
    paidTotal,
    po.status,
  );

  return {
    ...poRest,
    lines,
    paymentMethodName: paymentMethodOption?.name ?? null,
    paymentAccountName,
    /** Money already applied to this order (ARGUS #226). */
    paidTotal,
    hasPayments: paidTotal > 0,
    /** Paid/outstanding/Paid-Partially paid-Unpaid state (ARGUS #228). */
    outstanding: paymentSummary.outstanding,
    paymentState: paymentSummary.state,
    /**
     * What the order owes right now: the received value once goods arrive,
     * otherwise the expected total (ARGUS #225). The payment API and UI use
     * this instead of the expected `totalAmount`. A cancelled order owes
     * nothing (ARGUS #1172).
     */
    payableAmount: paymentSummary.payable,
    receivedValue: po.status === POStatus.CANCELLED ? 0 : costing.receivedSubtotal,
    /** Expected value of the ordered lines (before the discount). */
    expectedSubtotal: costing.expectedSubtotal,
    /**
     * Whether the ordered lines may still be rewritten. Receiving goods creates
     * stock movements and per-line received quantities, so the line set freezes
     * as soon as anything has been received. The UI uses this to disable only
     * the line editor while keeping the header fields editable.
     */
    linesEditable:
      productLines.every((line) => line.receivedQty === 0) &&
      rawMaterialLines.every((line) => line.receivedQty.isZero()),
  };
}

// ── List POs ─────────────────────────────────────────────────────────────────

interface GetPOsOptions {
  supplierId?: string | undefined;
  status?: POStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export async function getPOs(tenantId: string, options: GetPOsOptions) {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(100, Math.max(1, options.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = { tenantId };

  if (options.supplierId !== undefined) {
    where.supplierId = options.supplierId;
  }
  if (options.status !== undefined) {
    where.status = options.status;
  }
  // ARGUS #230: the table shows Order Date, so the filter must compare that
  // column, with both local day edges inclusive. Filtering the UTC createdAt
  // made a 29 Oct order created late on 28 Oct UTC vanish from 29 Oct results.
  const orderDateRange = buildPurchaseOrderDateRange(options.from, options.to);
  if (orderDateRange) {
    where.orderDate = orderDateRange;
  }

  const [purchaseOrders, total] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: { select: { name: true } },
        _count: { select: { lines: true, rawMaterialLines: true } },
        lines: {
          select: {
            orderedQty: true,
            receivedQty: true,
            expectedCostPrice: true,
            actualCostPrice: true,
          },
        },
        rawMaterialLines: {
          select: {
            orderedQty: true,
            receivedQty: true,
            expectedCostPrice: true,
            actualCostPrice: true,
          },
        },
        payments: { select: { amount: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.purchaseOrder.count({ where }),
  ]);

  return {
    purchaseOrders: purchaseOrders.map(({ payments, rawMaterialLines, _count, ...po }) => {
      const costing = computePurchaseOrderPayable(
        [...po.lines, ...rawMaterialLines.map(rawMaterialLineCosting)],
        po.discountAmount,
        po.totalAmount,
      );
      const paidTotal = payments
        .reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0))
        .toDecimalPlaces(2)
        .toNumber();
      const paymentSummary = computePurchaseOrderPaymentState(
        costing.payable,
        paidTotal,
        po.status,
      );

      return {
        ...po,
        _count: { lines: _count.lines + _count.rawMaterialLines },
        payableAmount: paymentSummary.payable,
        receivedValue: po.status === POStatus.CANCELLED ? 0 : costing.receivedSubtotal,
        /** Money applied across instalments (ARGUS #228). */
        paidTotal: paymentSummary.paidTotal,
        outstanding: paymentSummary.outstanding,
        paymentState: paymentSummary.state,
      };
    }),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

// ── Update PO Status ─────────────────────────────────────────────────────────

export async function updatePOStatus(
  tenantId: string,
  poId: string,
  newStatus: POStatus,
  actorId?: string | undefined,
  actorRole = 'USER',
) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
  });

  if (!po) {
    throw new Error('Purchase order not found');
  }

  const allowed = VALID_TRANSITIONS[po.status];
  if (!allowed || !allowed.includes(newStatus)) {
    throw new Error(`Cannot transition from ${po.status} to ${newStatus}`);
  }

  const updated = await prisma.purchaseOrder.update({
    where: { id: poId },
    data: { status: newStatus },
  });

  // Sending (DRAFT -> SENT) and any future transition are one lifecycle event
  // type: PO_STATUS_CHANGED (ARGUS #229).
  await createAuditLog({
    tenantId,
    actorId: actorId ?? null,
    actorRole,
    entityType: 'PurchaseOrder',
    entityId: poId,
    action: AUDIT_ACTIONS.PO_STATUS_CHANGED,
    before: { status: po.status },
    after: { status: updated.status, referenceNo: updated.referenceNo },
  });

  return updated;
}

// ── Update PO (draft / sent only) ────────────────────────────────────────────

/**
 * Edit a purchase order that has not been received.
 *
 * Only financially-inert fields plus the discount are editable. Once goods are
 * received the lines carry stock consequences, so those POs must be cancelled
 * and re-issued instead — `VALID_TRANSITIONS` already funnels that.
 */
export async function updatePO(
  tenantId: string,
  poId: string,
  input: {
    referenceNo?: string | undefined;
    orderDate?: string | undefined;
    expectedDeliveryDate?: string | null | undefined;
    notes?: string | null | undefined;
    discountType?: DiscountType | null | undefined;
    discountValue?: number | undefined;
    paymentTermDays?: number | null | undefined;
    paymentMethodOptionId?: string | null | undefined;
    paymentAccountId?: string | null | undefined;
    lines?: PurchaseOrderLineInput[] | undefined;
  },
  actorId?: string | undefined,
  actorRole = 'USER',
) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
    include: { lines: true, rawMaterialLines: true },
  });

  if (!po) {
    throw new Error('Purchase order not found');
  }

  // Editing is allowed at every status except CANCELLED — a manager must be able
  // to fix a reference, date, terms, discount or payment account after the goods
  // arrive. LINE changes are the one thing that is status-gated (below), because
  // receiving already moved stock.
  if (po.status === POStatus.CANCELLED) {
    throw new Error('A cancelled purchase order cannot be edited');
  }

  // ARGUS #233: validate the effective pair, so editing just one side still
  // cannot leave a delivery before the order date.
  const effectiveOrderDate = input.orderDate ? new Date(input.orderDate) : po.orderDate;
  const effectiveDelivery =
    input.expectedDeliveryDate !== undefined
      ? input.expectedDeliveryDate
        ? new Date(input.expectedDeliveryDate)
        : null
      : po.expectedDeliveryDate;
  const deliveryError = purchaseOrderDeliveryDateError(
    effectiveOrderDate,
    effectiveDelivery,
  );
  if (deliveryError) throw new Error(deliveryError);

  // Once money has been applied, the figures a payment was based on are frozen.
  // Changing the discount/lines/terms afterwards left `paidAt` and the paid
  // amount describing a different order (ARGUS #226).
  const paidAggregate = await prisma.purchaseOrderPayment.aggregate({
    where: { tenantId, purchaseOrderId: poId },
    _sum: { amount: true },
  });
  const paidTotal = new Decimal(paidAggregate._sum.amount ?? 0);
  if (isPurchaseOrderFinanciallyLocked(paidTotal.toNumber())) {
    const financialChanged =
      (input.discountType !== undefined && (input.discountType ?? null) !== po.discountType) ||
      (input.discountValue !== undefined &&
        new Decimal(input.discountValue).toDecimalPlaces(4).toNumber() !==
          Number(po.discountValue)) ||
      (input.paymentTermDays !== undefined && input.paymentTermDays !== po.paymentTermDays) ||
      (input.paymentMethodOptionId !== undefined &&
        (input.paymentMethodOptionId ?? null) !== po.paymentMethodOptionId) ||
      (input.paymentAccountId !== undefined &&
        (input.paymentAccountId ?? null) !== po.paymentAccountId) ||
      input.lines !== undefined;

    if (financialChanged) {
      throw new Error(
        'A paid purchase order cannot change its discount, lines, terms or payment account - record a refund or adjustment instead',
      );
    }
  }

  if (input.lines) {
    // Receiving goods creates stock movements, batches and per-line received
    // quantities. Rewriting the ordered lines afterwards would leave those
    // records describing products/quantities that no longer exist on the PO,
    // so once ANY line has been received the line set is frozen and the
    // corrective path is a return/adjustment, not an edit.
    const received =
      po.lines.some((line) => line.receivedQty > 0) ||
      po.rawMaterialLines.some((line) => !line.receivedQty.isZero());
    if (received) {
      throw new Error(
        'Lines cannot be edited after goods have been received - adjust stock or raise a new purchase order instead',
      );
    }
  }

  if (input.referenceNo && input.referenceNo !== po.referenceNo) {
    const taken = await isPurchaseOrderReferenceTaken(tenantId, input.referenceNo, poId);
    if (taken) {
      throw new Error(`Reference "${input.referenceNo}" is already in use`);
    }
  }

  if (input.paymentMethodOptionId !== undefined || input.paymentAccountId !== undefined) {
    await assertSupplierPaymentSelection(
      tenantId,
      input.paymentMethodOptionId !== undefined
        ? input.paymentMethodOptionId
        : po.paymentMethodOptionId,
      input.paymentAccountId !== undefined ? input.paymentAccountId : po.paymentAccountId,
    );
  }

  // Recompute totals from whichever line set will end up persisted, so editing
  // a line and the discount together cannot drift.
  let prepared: PreparedPOLines | null = null;

  const effectiveCostingLines = input.lines
    ? (prepared = await preparePOLines(tenantId, input.lines)).costingLines
    : [
        ...po.lines.map((line) => ({
          orderedQty: line.orderedQty,
          expectedCostPrice: Number(line.expectedCostPrice),
        })),
        ...po.rawMaterialLines.map((line) => ({
          orderedQty: line.orderedQty.toNumber(),
          expectedCostPrice: Number(line.expectedCostPrice),
        })),
      ];

  const discountType = input.discountType !== undefined ? input.discountType : po.discountType;
  const discountValue =
    input.discountValue !== undefined ? input.discountValue : Number(po.discountValue);

  const totals = computePurchaseOrderTotals(
    effectiveCostingLines.map((line) => ({
      orderedQty: line.orderedQty,
      unitCost: line.expectedCostPrice,
    })),
    { discountType: discountType ?? null, discountValue },
  );

  const updated = await prisma.purchaseOrder.update({
    where: { id: poId },
    data: {
      ...(input.referenceNo !== undefined ? { referenceNo: input.referenceNo } : {}),
      ...(input.orderDate !== undefined ? { orderDate: new Date(input.orderDate) } : {}),
      ...(input.expectedDeliveryDate !== undefined
        ? {
            expectedDeliveryDate: input.expectedDeliveryDate
              ? new Date(input.expectedDeliveryDate)
              : null,
          }
        : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      discountType: discountType ?? null,
      discountValue: new Decimal(discountValue).toDecimalPlaces(4).toNumber(),
      discountAmount: totals.discountAmount,
      subtotalAmount: totals.subtotal,
      totalAmount: totals.total,
      ...(input.paymentTermDays !== undefined ? { paymentTermDays: input.paymentTermDays } : {}),
      ...(input.paymentMethodOptionId !== undefined
        ? { paymentMethodOptionId: input.paymentMethodOptionId }
        : {}),
      ...(input.paymentAccountId !== undefined
        ? { paymentAccountId: input.paymentAccountId }
        : {}),
      ...(prepared
        ? {
            lines: {
              deleteMany: {},
              ...(prepared.productLines.length > 0 ? { create: prepared.productLines } : {}),
            },
            rawMaterialLines: {
              deleteMany: {},
              ...(prepared.rawMaterialLines.length > 0
                ? { create: prepared.rawMaterialLines }
                : {}),
            },
          }
        : {}),
    },
    include: { lines: true, rawMaterialLines: true, supplier: true },
  });

  await createAuditLog({
    tenantId,
    actorId: actorId ?? null,
    actorRole,
    entityType: 'PurchaseOrder',
    entityId: poId,
    action: AUDIT_ACTIONS.PURCHASE_ORDER_UPDATED,
    before: purchaseOrderAuditSnapshot(po),
    after: purchaseOrderAuditSnapshot(updated),
  });

  return updated;
}

// ── Cancel PO ────────────────────────────────────────────────────────────────

export async function cancelPO(
  tenantId: string,
  poId: string,
  actorId?: string | undefined,
  actorRole = 'USER',
) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
  });

  if (!po) {
    throw new Error('Purchase order not found');
  }

  if (!canCancelPurchaseOrder(po.status)) {
    throw new Error(
      `Cannot cancel a purchase order with status ${po.status} - cancel is only available before goods are received`,
    );
  }

  // Cancelling after money has been applied would leave the payment row and its
  // ledger credit orphaned with no refund (ARGUS #226).
  const paidAggregate = await prisma.purchaseOrderPayment.aggregate({
    where: { tenantId, purchaseOrderId: poId },
    _sum: { amount: true },
  });
  if (isPurchaseOrderFinanciallyLocked(Number(paidAggregate._sum.amount ?? 0))) {
    throw new Error(
      'Cannot cancel a purchase order with payments recorded - refund or reverse the payments first',
    );
  }

  const cancelled = await prisma.purchaseOrder.update({
    where: { id: poId },
    data: { status: POStatus.CANCELLED },
  });

  await createAuditLog({
    tenantId,
    actorId: actorId ?? null,
    actorRole,
    entityType: 'PurchaseOrder',
    entityId: poId,
    action: AUDIT_ACTIONS.PURCHASE_ORDER_CANCELLED,
    before: { status: po.status, referenceNo: po.referenceNo },
    after: { status: cancelled.status, referenceNo: cancelled.referenceNo },
  });

  return cancelled;
}

// ── Receive PO Lines ─────────────────────────────────────────────────────────

interface ReceiveLineInput {
  lineId: string;
  receivedQty: number;
  actualCostPrice?: number | string | undefined;
  /** Optional batch number captured at goods receipt (doc 29). */
  batchNumber?: string | undefined;
  /** Optional expiry date captured at goods receipt (doc 29). */
  expiryDate?: string | undefined;
}

interface ReceivePOLinesInput {
  receivedLines: ReceiveLineInput[];
}

/**
 * M16-01 (BUG-48) — receive goods against a PO with an exactly-once contract.
 *
 * The check-then-write over-receipt guard used to read `line.receivedQty` from
 * the transaction's snapshot; two concurrent full receipts could both read `0`
 * and both report success (final quantity was correct, but one caller got a
 * success it could not distinguish from the committed one).
 *
 * Fix shape (XC-06 read-modify-write family): lock every requested
 * `PurchaseOrderLine` row with `SELECT ... FOR UPDATE` (sorted by id — stable
 * order, no deadlock) BEFORE the pre-check, then re-read the committed
 * `receivedQty`. The second receipt blocks, re-reads the committed value and,
 * if it now breaches `orderedQty`, fails with the typed `OVER_RECEIPT`
 * sentinel → 409 (the request in itself was valid, the row simply moved).
 * A static payload that already breaches `orderedQty` keeps its long-standing
 * `would exceed ordered qty` prose → 400.
 */
export async function receivePOLines(
  tenantId: string,
  poId: string,
  input: ReceivePOLinesInput,
  actorId: string,
  actorRole = 'USER',
) {
  const rawStockAudits: Array<{
    rawMaterialId: string;
    delta: string;
    before: string;
    after: string;
  }> = [];

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id: poId, tenantId },
      include: { lines: true, rawMaterialLines: true },
    });

    if (!po) {
      throw new Error('Purchase order not found');
    }

    const productLineMap = new Map(po.lines.map((l) => [l.id, l]));
    const rawLineMap = new Map(po.rawMaterialLines.map((l) => [l.id, l]));
    const costPricesChanged: Array<{
      variantId?: string;
      rawMaterialId?: string;
      itemName: string;
      oldCostPrice: string;
      newCostPrice: string;
    }> = [];

    // ─ M16-01 (BUG-48): serialize concurrent receipts of the same lines.
    // Lock every requested row with SELECT ... FOR UPDATE (sorted by id — a
    // stable order, so two overlapping multi-line receipts can never deadlock)
    // and then re-read the *committed* quantities.
    const requestedIds = Array.from(new Set(input.receivedLines.map((l) => l.lineId)));
    const requestedProductIds = requestedIds
      .filter((lineId) => productLineMap.has(lineId))
      .sort();
    const requestedRawIds = requestedIds
      .filter((lineId) => rawLineMap.has(lineId))
      .sort();

    for (const lineId of requestedProductIds) {
      await lockForUpdate(tx, 'purchase_order_lines', '"id" = $1', [lineId]);
    }
    for (const lineId of requestedRawIds) {
      await lockForUpdate(tx, 'purchase_order_raw_material_lines', '"id" = $1', [lineId]);
    }

    const committedProductReceivedQty = new Map<string, number>();
    if (requestedProductIds.length > 0) {
      const lockedLines = await tx.purchaseOrderLine.findMany({
        where: { id: { in: requestedProductIds } },
        select: { id: true, receivedQty: true },
      });
      for (const locked of lockedLines) {
        committedProductReceivedQty.set(locked.id, locked.receivedQty);
      }
    }

    const committedRawReceivedQty = new Map<string, Decimal>();
    if (requestedRawIds.length > 0) {
      const lockedRawLines = await tx.purchaseOrderRawMaterialLine.findMany({
        where: { id: { in: requestedRawIds } },
        select: { id: true, receivedQty: true },
      });
      for (const locked of lockedRawLines) {
        committedRawReceivedQty.set(locked.id, new Decimal(locked.receivedQty.toString()));
      }
    }

    // Lock the raw-material rows too so a receipt and a manual adjustment (or
    // two receipts for the same material) cannot clobber each other's stock.
    const requestedRawMaterialIds = Array.from(
      new Set(requestedRawIds.map((lineId) => rawLineMap.get(lineId)!.rawMaterialId)),
    ).sort();
    for (const rawMaterialId of requestedRawMaterialIds) {
      await lockForUpdate(tx, 'raw_materials', '"id" = $1 AND "tenantId" = $2', [
        rawMaterialId,
        tenantId,
      ]);
    }
    const rawMaterials =
      requestedRawMaterialIds.length > 0
        ? await tx.rawMaterial.findMany({
            where: { id: { in: requestedRawMaterialIds }, tenantId },
            select: { id: true, name: true, quantity: true, unitCost: true, deletedAt: true },
          })
        : [];
    const rawMaterialMap = new Map(rawMaterials.map((material) => [material.id, material]));

    const alreadyProductReceivedOf = (lineId: string): number =>
      committedProductReceivedQty.get(lineId) ?? productLineMap.get(lineId)?.receivedQty ?? 0;
    const alreadyRawReceivedOf = (lineId: string): Decimal =>
      committedRawReceivedQty.get(lineId) ??
      new Decimal((rawLineMap.get(lineId)?.receivedQty ?? 0).toString());

    if (po.status === POStatus.CANCELLED) {
      throw new Error(`Cannot receive goods for a ${po.status} purchase order`);
    }

    if (po.status === POStatus.RECEIVED) {
      // A concurrent receipt already closed this PO. Duplicate replay of the
      // same payload gets the typed 409 rather than the workflow 400.
      const isDuplicateReplay =
        input.receivedLines.length > 0 &&
        input.receivedLines.every((received) => {
          const productLine = productLineMap.get(received.lineId);
          if (productLine) {
            if (!isValidQuantityForUnit(received.receivedQty, true, { positive: true })) return false;
            return (
              new Decimal(alreadyProductReceivedOf(productLine.id))
                .plus(received.receivedQty)
                .gt(productLine.orderedQty)
            );
          }
          const rawLine = rawLineMap.get(received.lineId);
          if (!rawLine) return false;
          return alreadyRawReceivedOf(rawLine.id)
            .plus(received.receivedQty)
            .gt(new Decimal(rawLine.orderedQty.toString()));
        });
      if (isDuplicateReplay) {
        throw new Error(
          `OVER_RECEIPT: purchase order ${poId} was already fully received by another receipt`,
        );
      }
      throw new Error(`Cannot receive goods for a ${po.status} purchase order`);
    }

    const processProductLine = async (
      line: (typeof po.lines)[number],
      received: ReceiveLineInput,
    ) => {
      if (received.receivedQty <= 0) {
        throw new Error('Received quantity must be greater than 0');
      }
      const productVariant = await tx.productVariant.findUnique({
        where: { id: line.variantId },
        select: { unit: true },
      });
      const allowDecimal = resolveRawMaterialUnitLabels(
        await getTenantVariantUnitCatalog(tenantId),
        productVariant?.unit ?? 'UNITS',
      ).allowDecimal;
      if (!isValidQuantityForUnit(received.receivedQty, allowDecimal, { positive: true })) {
        throw new Error(
          `Cannot receive quantity for product line ${line.id}: ${quantityValidationMessage(
            allowDecimal,
          )}`,
        );
      }
      const receivedQty = roundQuantity(received.receivedQty);

      const alreadyReceived = roundQuantity(alreadyProductReceivedOf(line.id));
      const totalReceived = roundQuantity(alreadyReceived + receivedQty);
      if (totalReceived > roundQuantity(line.orderedQty)) {
        if (alreadyReceived !== line.receivedQty) {
          throw new Error(
            `OVER_RECEIPT: line ${line.id} would exceed ordered qty (${line.orderedQty}, already received ${alreadyReceived})`,
          );
        }
        throw new Error(
          `Cannot receive ${receivedQty} for line ${received.lineId}: would exceed ordered qty (${line.orderedQty}, already received ${alreadyReceived})`,
        );
      }

      let batchId: string | undefined;
      if (received.batchNumber) {
        const existing = await tx.batchTracking.findFirst({
          where: { tenantId, variantId: line.variantId, batchNumber: received.batchNumber },
        });
        if (existing) {
          await tx.batchTracking.update({
            where: { id: existing.id },
            data: { quantity: roundQuantity(existing.quantity + receivedQty) },
          });
          batchId = existing.id;
        } else {
          const created = await tx.batchTracking.create({
            data: {
              tenantId,
              variantId: line.variantId,
              batchNumber: received.batchNumber,
              expiryDate: received.expiryDate ? new Date(received.expiryDate) : null,
              quantity: receivedQty,
              source: 'PURCHASE',
            },
          });
          batchId = created.id;
        }
      }

      await adjustStockInTx(tx, tenantId, line.variantId, actorId, {
        quantityDelta: receivedQty,
        reason: StockMovementReason.PURCHASE_RECEIVED,
        purchaseOrderId: poId,
        batchId,
      });

      const isFullyReceived = totalReceived === roundQuantity(line.orderedQty);
      const updateData: Record<string, unknown> = {
        receivedQty: totalReceived,
        isFullyReceived,
      };
      if (received.actualCostPrice !== undefined) {
        updateData.actualCostPrice = new Decimal(received.actualCostPrice)
          .toDecimalPlaces(2)
          .toNumber();
      }
      if (received.batchNumber !== undefined) {
        updateData.receivedBatchNumber = received.batchNumber;
      }
      if (received.expiryDate !== undefined) {
        updateData.receivedExpiryDate = new Date(received.expiryDate);
      }

      await tx.purchaseOrderLine.update({
        where: { id: received.lineId },
        data: updateData,
      });
      committedProductReceivedQty.set(line.id, totalReceived);

      if (received.actualCostPrice !== undefined) {
        const actualCost = new Decimal(received.actualCostPrice);
        const variant = await tx.productVariant.findUnique({
          where: { id: line.variantId },
          select: { costPrice: true },
        });
        if (variant) {
          const currentCost = new Decimal(variant.costPrice.toString());
          if (!actualCost.equals(currentCost)) {
            await tx.productVariant.update({
              where: { id: line.variantId },
              data: { costPrice: actualCost.toDecimalPlaces(2).toNumber() },
            });
            costPricesChanged.push({
              variantId: line.variantId,
              itemName: line.productNameSnapshot,
              oldCostPrice: currentCost.toFixed(2),
              newCostPrice: actualCost.toFixed(2),
            });
          }
        }
      }
    };

    const processRawMaterialLine = async (
      line: (typeof po.rawMaterialLines)[number],
      received: ReceiveLineInput,
    ) => {
      const receivedDecimal = roundRawMaterialQuantity(new Decimal(received.receivedQty));
      if (receivedDecimal.lte(0)) {
        throw new Error('Received quantity must be greater than 0');
      }
      const ordered = new Decimal(line.orderedQty.toString());
      const alreadyReceived = alreadyRawReceivedOf(line.id);
      const totalReceived = alreadyReceived.plus(receivedDecimal);

      if (totalReceived.gt(ordered)) {
        if (!alreadyReceived.eq(new Decimal(line.receivedQty.toString()))) {
          throw new Error(
            `OVER_RECEIPT: line ${line.id} would exceed ordered qty (${ordered.toFixed(4)}, already received ${alreadyReceived.toFixed(4)})`,
          );
        }
        throw new Error(
          `Cannot receive ${receivedDecimal.toFixed(4)} for line ${received.lineId}: would exceed ordered qty (${ordered.toFixed(4)}, already received ${alreadyReceived.toFixed(4)})`,
        );
      }

      const material = rawMaterialMap.get(line.rawMaterialId);
      if (!material || material.deletedAt) {
        throw new Error(`Cannot receive: raw material ${line.rawMaterialNameSnapshot} was not found`);
      }

      const currentQuantity = roundRawMaterialQuantity(material.quantity);
      const newQuantity = applyQuantityDeltaDecimal(currentQuantity, receivedDecimal);
      const rawUpdate: {
        quantity: Decimal;
        unitCost?: Decimal;
      } = { quantity: newQuantity };

      if (received.actualCostPrice !== undefined) {
        const actualCost = new Decimal(received.actualCostPrice).toDecimalPlaces(4);
        const currentCost = new Decimal(material.unitCost.toString());
        rawUpdate.unitCost = actualCost;
        if (!actualCost.equals(currentCost)) {
          costPricesChanged.push({
            rawMaterialId: line.rawMaterialId,
            itemName: line.rawMaterialNameSnapshot,
            oldCostPrice: currentCost.toFixed(2),
            newCostPrice: actualCost.toFixed(2),
          });
        }
      }

      const updatedMaterial = await tx.rawMaterial.update({
        where: { id: line.rawMaterialId },
        data: rawUpdate,
      });
      rawMaterialMap.set(line.rawMaterialId, updatedMaterial);

      const isFullyReceived = totalReceived.eq(ordered);
      const updateData: Record<string, unknown> = {
        receivedQty: totalReceived,
        isFullyReceived,
      };
      if (received.actualCostPrice !== undefined) {
        updateData.actualCostPrice = new Decimal(received.actualCostPrice)
          .toDecimalPlaces(2)
          .toNumber();
      }

      await tx.purchaseOrderRawMaterialLine.update({
        where: { id: received.lineId },
        data: updateData,
      });
      committedRawReceivedQty.set(line.id, totalReceived);

      rawStockAudits.push({
        rawMaterialId: line.rawMaterialId,
        delta: receivedDecimal.toFixed(4),
        before: currentQuantity.toFixed(4),
        after: newQuantity.toFixed(4),
      });
    };

    for (const received of input.receivedLines) {
      const productLine = productLineMap.get(received.lineId);
      const rawLine = rawLineMap.get(received.lineId);
      if (!productLine && !rawLine) {
        throw new Error(`Line ${received.lineId} not found in this purchase order`);
      }
      if (productLine) {
        await processProductLine(productLine, received);
      } else if (rawLine) {
        await processRawMaterialLine(rawLine, received);
      }
    }

    const [updatedProductLines, updatedRawLines] = await Promise.all([
      tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: poId } }),
      tx.purchaseOrderRawMaterialLine.findMany({ where: { purchaseOrderId: poId } }),
    ]);

    const allFullyReceived =
      updatedProductLines.every((l) => l.isFullyReceived) &&
      updatedRawLines.every((l) => l.isFullyReceived);
    const anyReceived =
      updatedProductLines.some((l) => l.receivedQty > 0) ||
      updatedRawLines.some((l) => !new Decimal(l.receivedQty.toString()).isZero());

    let newStatus: POStatus = po.status;
    if (allFullyReceived) {
      newStatus = POStatus.RECEIVED;
    } else if (anyReceived) {
      newStatus = POStatus.PARTIALLY_RECEIVED;
    }

    const costing = computePurchaseOrderPayable(
      [...updatedProductLines, ...updatedRawLines.map(rawMaterialLineCosting)],
      po.discountAmount,
      po.totalAmount,
    );
    const paidAggregate = await tx.purchaseOrderPayment.aggregate({
      where: { tenantId, purchaseOrderId: poId },
      _sum: { amount: true },
    });
    const paidTotal = new Decimal(paidAggregate._sum.amount ?? 0);
    const settled = costing.payable > 0 && paidTotal.greaterThanOrEqualTo(costing.payable);

    const updatedPO = await tx.purchaseOrder.update({
      where: { id: poId },
      data: {
        status: newStatus,
        paidAt: settled ? (po.paidAt ?? new Date()) : null,
      },
      include: {
        lines: true,
        rawMaterialLines: true,
        supplier: true,
      },
    });

    return {
      updatedPO: {
        ...updatedPO,
        payableAmount: costing.payable,
        receivedValue: costing.receivedSubtotal,
      },
      costPricesChanged,
      costPriceChangedCount: costPricesChanged.length,
      /** Audit-only; stripped before the response is returned. */
      previousStatus: po.status,
    };
  }, { timeout: 30000 });

  const { previousStatus, ...response } = result;

  await createAuditLog({
    tenantId,
    actorId,
    actorRole,
    entityType: 'PurchaseOrder',
    entityId: poId,
    action: AUDIT_ACTIONS.PO_STATUS_CHANGED,
    before: { status: previousStatus },
    after: {
      status: result.updatedPO.status,
      referenceNo: result.updatedPO.referenceNo,
      receivedLines: input.receivedLines.map((line) => ({
        lineId: line.lineId,
        receivedQty: line.receivedQty,
      })),
    },
  });

  for (const audit of rawStockAudits) {
    void createAuditLog({
      tenantId,
      actorId,
      actorRole,
      entityType: 'RawMaterial',
      entityId: audit.rawMaterialId,
      action: AUDIT_ACTIONS.RAW_MATERIAL_STOCK_ADJUSTED,
      before: { quantity: audit.before },
      after: {
        quantityDelta: audit.delta,
        quantityBefore: audit.before,
        quantityAfter: audit.after,
        reason: 'purchase',
        purchaseOrderId: poId,
      },
    }).catch(() => {});
  }

  return response;
}

// ?? Format PO for WhatsApp ???????????????????????????????????????????????????

export function formatPOForWhatsApp(po: Awaited<ReturnType<typeof getPOById>>): string {
  const sep = '──────────────────────';
  const storeName = (po.tenant?.name ?? 'RuhunuWedagedara Store').toUpperCase();
  const poRef = `PO-${po.id.slice(-8).toUpperCase()}`;
  const deliveryDate = po.expectedDeliveryDate
    ? new Date(po.expectedDeliveryDate).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : 'Not specified';

  const lines = po.lines.map((line, i) => {
    const name = line.productNameSnapshot;
    const desc = line.variantDescriptionSnapshot;
    const isRawMaterial = line.lineType === 'RAW_MATERIAL';
    const label = isRawMaterial
      ? `${name} (Raw Material)`
      : desc !== 'Default'
        ? `${name} - ${desc}`
        : name;
    const qty = isRawMaterial && desc ? `${line.orderedQty} ${desc}` : `${line.orderedQty}`;
    const cost = new Decimal(line.expectedCostPrice.toString()).toFixed(2);
    return `${i + 1}. ${label} | Qty: ${qty} | Cost: Rs. ${cost}`;
  });

  const total = new Decimal(po.totalAmount.toString()).toFixed(2);

  return [
    storeName,
    sep,
    `PURCHASE ORDER ${poRef}`,
    `Supplier: ${po.supplier.name}`,
    `Expected Delivery: ${deliveryDate}`,
    sep,
    ...lines,
    sep,
    `TOTAL: Rs. ${total}`,
    '',
    'This order was generated by RuhunuWedagedara.',
    'Please confirm receipt by replying.',
  ].join('\n');
}
