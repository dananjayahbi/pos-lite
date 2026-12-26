import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { ReturnRefundMethod, ReturnStatus, PaymentEntrySource } from '@/generated/prisma/client';
import { adjustStockInTx, type TxClient } from '@/lib/services/inventory.service';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { kickCashDrawer } from '@/lib/hardware/cashDrawer';
import type { PrinterConfig } from '@/lib/hardware/printer';
import Decimal from 'decimal.js';
import { setSentryTenantContext } from '@/lib/sentry/context';
import { dispatchWebhooks } from '@/lib/webhooks/dispatch';
import { computeReturnRefund } from '@/lib/services/returnRefund.core';
import {
  collectedTenderMethods,
  isRefundableAccountType,
  refundMethodTenderMismatchReason,
} from '@/lib/services/returnTender.core';
import {
  buildReturnAccountLegs,
  postReturnRefundToAccounts,
} from '@/lib/services/saleAccounts';
import { resolveReturnIdByReference, resolveSaleIdByReference } from '@/lib/services/returnReference';
import {
  assertExchangeCreditUsable,
  toOpenExchangeCredit,
  type ExchangeCreditSource,
} from '@/lib/services/exchangeCredit.core';
import { cancelSaleDeliveryInTx } from '@/lib/services/sale-delivery.service';
import { issueCredit } from '@/lib/services/customer.service';
import { postLedgerEntries } from '@/lib/services/paymentAccount.service';
import { reconcileCommissionForSale } from '@/lib/services/commission.service';
import { validateReturnCancellation } from '@/lib/services/returnCancellation.core';
import {
  saleReturnWindowEnd,
  saleReturnWindowStart,
} from '@/lib/sales/return-window';
import {
  isValidQuantityForUnit,
  quantityValidationMessage,
  roundQuantity,
} from '@/lib/units/quantity.core';
import { getTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';

// ── Helpers ──────────────────────────────────────────────────────────────────

async function getRemainingReturnableQty(
  saleLineId: string,
  tx: TxClient,
): Promise<number> {
  const result = await tx.returnLine.aggregate({
    where: {
      originalSaleLineId: saleLineId,
      return: { status: ReturnStatus.COMPLETED },
    },
    _sum: { quantity: true },
  });
  return result._sum.quantity ?? 0;
}

interface PriorReturnTotals {
  quantity: number;
  refundAmount: Decimal;
  taxAmount: Decimal;
}

/**
 * Quantities and amounts already refunded per sale line (ARGUS #104).
 *
 * The refund for a repeat partial return is computed from this remaining
 * balance, so a final unit return takes the rounding residual instead of
 * leaving one paisa on every rounded line.
 */
async function getPriorReturnTotals(
  tx: TxClient,
  saleLineIds: readonly string[],
): Promise<Map<string, PriorReturnTotals>> {
  if (saleLineIds.length === 0) return new Map();

  const rows = await tx.returnLine.groupBy({
    by: ['originalSaleLineId'],
    where: {
      originalSaleLineId: { in: [...saleLineIds] },
      return: { status: ReturnStatus.COMPLETED },
    },
    _sum: { quantity: true, lineRefundAmount: true, lineTaxAmount: true },
  });

  return new Map(
    rows.map((row) => [
      row.originalSaleLineId,
      {
        quantity: roundQuantity(row._sum.quantity ?? 0),
        refundAmount: new Decimal(row._sum.lineRefundAmount?.toString() ?? '0'),
        taxAmount: new Decimal(row._sum.lineTaxAmount?.toString() ?? '0'),
      },
    ]),
  );
}

// ── Validation ───────────────────────────────────────────────────────────────

interface ReturnLineInput {
  saleLineId: string;
  variantId: string;
  quantity: number;
}

export async function validateReturnEligibility(
  tenantId: string,
  originalSaleId: string,
  lines: ReturnLineInput[],
  tx: TxClient,
) {
  const sale = await tx.sale.findUnique({
    where: { id: originalSaleId },
    include: {
      lines: { include: { variant: { select: { unit: true } } } },
      payments: true,
    },
  });

  if (!sale) {
    // M17-01: typed sentinels (INF-02 registry) — the returns route no longer
    // substring-matches prose, and an unexpected throw can never fall through
    // to a generic 500 for a routine client error.
    throw new Error(`SALE_NOT_FOUND: ${originalSaleId}`);
  }

  if (sale.tenantId !== tenantId) {
    // Cross-tenant reference fails closed as 404 (indistinguishable from a
    // missing sale) instead of the previous unhandled 500 — M17-01/BUG-50.
    throw new Error(`FOREIGN_TENANT_RESOURCE: sale ${originalSaleId} belongs to another tenant`);
  }

  if (sale.status !== 'COMPLETED') {
    throw new Error(
      `RETURN_SALE_NOT_COMPLETED: current status ${sale.status}`,
    );
  }

  // Check return window. ARGUS #87: measured from the recorded selling date
  // (the accounting date), not from the row's createdAt, so a backdated sale
  // is not returnable for longer than the 30-day policy.
  const saleDate = saleReturnWindowStart(sale);
  const expiryDate = saleReturnWindowEnd(sale);
  const now = new Date();

  if (now > expiryDate) {
    throw new Error(
      `RETURN_WINDOW_EXPIRED: sale date ${saleDate.toISOString().slice(0, 10)}, ` +
        `expiry ${expiryDate.toISOString().slice(0, 10)}`,
    );
  }

  const unitCatalog = await getTenantVariantUnitCatalog(tenantId);

  // Validate each line
  for (const line of lines) {
    const saleLine = sale.lines.find((sl) => sl.id === line.saleLineId);
    if (!saleLine) {
      throw new Error(
        `RETURN_LINE_FOREIGN: line ${line.saleLineId} does not belong to sale ${originalSaleId}`,
      );
    }

    // Service/appointment lines have no product variant and no stock to
    // restock; they cannot go through the product return flow.
    if (!saleLine.variantId) {
      throw new Error(
        `RETURN_SERVICE_LINE_NOT_RETURNABLE: line ${line.saleLineId} is a service`,
      );
    }

    if (line.quantity <= 0) {
      throw new Error(`RETURN_QTY_INVALID: line ${line.saleLineId}`);
    }

    const unitAllowDecimal = resolveRawMaterialUnitLabels(
      unitCatalog,
      saleLine.variant?.unit ?? 'UNITS',
    ).allowDecimal;
    if (!isValidQuantityForUnit(line.quantity, unitAllowDecimal, { positive: true })) {
      throw new Error(
        `RETURN_QTY_INVALID: line ${line.saleLineId}: ${quantityValidationMessage(unitAllowDecimal)}`,
      );
    }

    const alreadyReturned = roundQuantity(await getRemainingReturnableQty(line.saleLineId, tx));
    const remaining = roundQuantity(saleLine.quantity - alreadyReturned);

    if (new Decimal(line.quantity).greaterThan(remaining)) {
      throw new Error(
        `RETURN_QTY_EXCEEDS_RETURNABLE: line ${line.saleLineId} ` +
          `(requested ${roundQuantity(line.quantity)}, remaining ${remaining}, ` +
          `original ${roundQuantity(saleLine.quantity)}, already returned ${alreadyReturned})`,
      );
    }
  }

  return sale;
}

// ── Refund Computation ───────────────────────────────────────────────────────

interface ComputedReturnLine {
  saleLineId: string;
  variantId: string;
  quantity: number;
  unitPrice: Decimal;
  lineRefundAmount: Decimal;
  lineTaxAmount: Decimal;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
}

/**
 * Refund per returned line, including the tax actually collected (ARGUS #90).
 *
 * The goods part comes from `lineTotalAfterDiscount`; the tax part comes from
 * the line's snapshotted `lineTax` (legacy rows fall back to apportioning the
 * sale-level tax). Delivery charges are not refunded.
 */
export function computeLineRefundAmounts(
  sale: {
    taxAmount?: Decimal | { toString(): string } | number | null;
    discountAmount?: Decimal | { toString(): string } | number | null;
    lines: Array<{
      id: string;
      variantId: string | null;
      quantity: number;
      unitPrice: Decimal | { toString(): string };
      lineTotalAfterDiscount: Decimal | { toString(): string };
      lineTax?: Decimal | { toString(): string } | null;
      productNameSnapshot: string;
      variantDescriptionSnapshot: string;
    }>;
  },
  requestLines: ReturnLineInput[],
  priorByLine: ReadonlyMap<
    string,
    { quantity: number; refundAmount: Decimal; taxAmount: Decimal }
  > = new Map(),
): { lines: ComputedReturnLine[]; totalRefund: Decimal; totalTaxRefund: Decimal } {
  const refund = computeReturnRefund(
    {
      lines: sale.lines.map((line) => {
        const prior = priorByLine.get(line.id);
        return prior
          ? {
              ...line,
              returnedQuantity: prior.quantity,
              returnedRefundAmount: prior.refundAmount,
              returnedTaxAmount: prior.taxAmount,
            }
          : line;
      }),
      taxAmount: sale.taxAmount ?? 0,
      discountAmount: sale.discountAmount ?? 0,
    },
    requestLines,
  );

  const computed: ComputedReturnLine[] = refund.lines.map((line) => {
    const saleLine = sale.lines.find((sl) => sl.id === line.saleLineId)!;
    return {
      saleLineId: line.saleLineId,
      variantId: saleLine.variantId ?? '',
      quantity: roundQuantity(line.quantity),
      unitPrice: new Decimal(saleLine.unitPrice.toString()),
      lineRefundAmount: line.lineRefundAmount,
      lineTaxAmount: line.taxRefund,
      productNameSnapshot: saleLine.productNameSnapshot,
      variantDescriptionSnapshot: saleLine.variantDescriptionSnapshot,
    };
  });

  return {
    lines: computed,
    totalRefund: refund.totalRefund,
    totalTaxRefund: refund.totalTaxRefund,
  };
}

// ── Initiate Return ──────────────────────────────────────────────────────────

interface InitiateReturnInput {
  initiatedById: string;
  authorizedById: string | null;
  originalSaleId: string;
  lines: ReturnLineInput[];
  refundMethod: ReturnRefundMethod;
  refundPaymentMethodId?: string | undefined;
  refundAccountId?: string | undefined;
  restockItems: boolean;
  reason: string;
}

export async function initiateReturn(tenantId: string, input: InitiateReturnInput) {
  setSentryTenantContext({
    tenantId,
    tenantSlug: tenantId,
    userId: input.initiatedById,
    userEmail: '',
  });

  const result = await prisma.$transaction(async (tx) => {
    // 1. Validate
    const sale = await validateReturnEligibility(
      tenantId,
      input.originalSaleId,
      input.lines,
      tx,
    );

    // Account refund: the operator may send the full refund to any active
    // cash / bank / gateway / card account, regardless of how the original sale
    // was paid (including split sales). This always credits one account only.
    const explicitRefundAccountId =
      input.refundAccountId !== undefined &&
      input.refundMethod !== ReturnRefundMethod.STORE_CREDIT &&
      input.refundMethod !== ReturnRefundMethod.EXCHANGE
        ? input.refundAccountId
        : undefined;
    let explicitRefundAccount: { id: string; name: string; type: string } | null = null;
    if (explicitRefundAccountId) {
      const account = await tx.paymentAccount.findFirst({
        where: { id: explicitRefundAccountId, tenantId },
        select: {
          id: true,
          name: true,
          type: true,
          status: true,
          pettyCashFund: { select: { id: true } },
        },
      });
      if (!account) {
        throw new ApiError(
          422,
          'REFUND_ACCOUNT_NOT_FOUND',
          'The selected refund account was not found.',
          { path: ['refundAccountId'] },
        );
      }
      if (account.status !== 'ACTIVE') {
        throw new ApiError(
          422,
          'REFUND_ACCOUNT_CLOSED',
          `The selected refund account "${account.name}" is closed.`,
          { path: ['refundAccountId'] },
        );
      }
      if (account.pettyCashFund) {
        throw new ApiError(
          422,
          'REFUND_ACCOUNT_PETTY_CASH',
          `"${account.name}" is managed by Petty Cash and cannot be used for sale refunds.`,
          { path: ['refundAccountId'] },
        );
      }
      if (!isRefundableAccountType(account.type)) {
        throw new ApiError(
          422,
          'REFUND_ACCOUNT_TYPE_INVALID',
          `"${account.name}" cannot be used for customer refunds. Pick a cash, bank or payment gateway account.`,
          { path: ['refundAccountId'] },
        );
      }
      explicitRefundAccount = { id: account.id, name: account.name, type: account.type };
    }

    const effectiveRefundMethod: ReturnRefundMethod = explicitRefundAccount
      ? explicitRefundAccount.type === 'CASH'
        ? ReturnRefundMethod.CASH
        : ReturnRefundMethod.CARD_REVERSAL
      : input.refundMethod;

    // Legacy method-only refunds still follow the original tender. Explicit
    // account refunds are allowed from any cash / bank / gateway account so a
    // split sale can still be refunded from one chosen account.
    if (!explicitRefundAccount) {
      const tenderMismatch = refundMethodTenderMismatchReason(
        input.refundMethod,
        sale,
      );
      if (tenderMismatch) {
        const collected = [...collectedTenderMethods(sale)];
        throw new ApiError(
          422,
          'REFUND_METHOD_MISMATCH',
          `${tenderMismatch} Original tender: ${collected.length > 0 ? collected.join(', ') : 'none recorded'}.`,
        );
      }
    }

    // Custom / exact tender refund: when the caller names a payment method
    // used on the original sale, refund through that method and post the
    // ledger credit to the exact account the sale settled into.
    const selectedPayment =
      input.refundPaymentMethodId !== undefined
        ? sale.payments.find(
            (payment) => payment.paymentMethodOptionId === input.refundPaymentMethodId,
          )
        : undefined;
    if (input.refundPaymentMethodId !== undefined && !selectedPayment) {
      throw new ApiError(
        422,
        'REFUND_METHOD_MISMATCH',
        'The selected refund method was not used on the original sale.',
      );
    }
    if (
      selectedPayment &&
      !explicitRefundAccount &&
      input.refundMethod !== ReturnRefundMethod.STORE_CREDIT &&
      input.refundMethod !== ReturnRefundMethod.EXCHANGE
    ) {
      const expectedRefundMethod =
        selectedPayment.method === 'CASH'
          ? ReturnRefundMethod.CASH
          : ReturnRefundMethod.CARD_REVERSAL;
      if (input.refundMethod !== expectedRefundMethod) {
        throw new ApiError(
          422,
          'REFUND_METHOD_MISMATCH',
          'The selected refund method does not match the original payment method.',
        );
      }
    }
    const fallbackTargetPayment =
      input.refundMethod === ReturnRefundMethod.CASH
        ? sale.payments.find((payment) => payment.method === 'CASH')
        : input.refundMethod === ReturnRefundMethod.CARD_REVERSAL
          ? sale.payments.find(
              (payment) =>
                payment.method !== 'CASH' &&
                payment.method !== 'COD' &&
                payment.method !== 'STORE_CREDIT' &&
                payment.method !== 'EXCHANGE_CREDIT',
            )
          : undefined;
    const targetPayment =
      selectedPayment ?? (explicitRefundAccount ? undefined : fallbackTargetPayment);
    if (
      input.refundAccountId !== undefined &&
      !explicitRefundAccount &&
      targetPayment?.accountId &&
      targetPayment.accountId !== input.refundAccountId
    ) {
      throw new ApiError(
        422,
        'REFUND_ACCOUNT_MISMATCH',
        'The selected refund account does not match the account the original sale used.',
      );
    }

    // 2. Compute refunds (goods + the tax actually collected)
    const priorReturns = await getPriorReturnTotals(
      tx,
      input.lines.map((line) => line.saleLineId),
    );
    const {
      lines: computedLines,
      totalRefund,
      totalTaxRefund,
    } = computeLineRefundAmounts(sale, input.lines, priorReturns);

    // 3. Create Return record
    // Store credit is held against a customer balance (the POS reads
    // Customer.creditBalance). A guest sale has nobody to issue it to, so the
    // refund method is rejected rather than creating an unusable credit row.
    if (effectiveRefundMethod === ReturnRefundMethod.STORE_CREDIT && !sale.customerId) {
      throw new Error(
        `RETURN_STORE_CREDIT_REQUIRES_CUSTOMER: sale ${input.originalSaleId} has no linked customer`,
      );
    }
    const returnRecord = await tx.return.create({
      data: {
        tenantId,
        originalSaleId: input.originalSaleId,
        initiatedById: input.initiatedById,
        authorizedById: input.authorizedById,
        refundMethod: effectiveRefundMethod,
        refundMethodOptionId: explicitRefundAccount
          ? null
          : (targetPayment?.paymentMethodOptionId ?? null),
        refundMethodNameSnapshot:
          input.refundPaymentMethodId !== undefined && !explicitRefundAccount
            ? (targetPayment?.paymentMethodNameSnapshot ?? null)
            : null,
        refundAccountId:
          explicitRefundAccount?.id ??
          targetPayment?.accountId ??
          input.refundAccountId ??
          null,
        refundAmount: totalRefund.toFixed(2),
        taxAmount: totalTaxRefund.toFixed(2),
        restockItems: input.restockItems,
        reason: input.reason,
        status: ReturnStatus.COMPLETED,
      },
    });

    // 4. Create ReturnLine records
    await tx.returnLine.createMany({
      data: computedLines.map((cl) => ({
        returnId: returnRecord.id,
        originalSaleLineId: cl.saleLineId,
        variantId: cl.variantId,
        productNameSnapshot: cl.productNameSnapshot,
        variantDescriptionSnapshot: cl.variantDescriptionSnapshot,
        quantity: cl.quantity,
        unitPrice: cl.unitPrice.toFixed(2),
        lineRefundAmount: cl.lineRefundAmount.toFixed(2),
        lineTaxAmount: cl.lineTaxAmount.toFixed(2),
        isRestocked: false,
      })),
    });

    // 4b. Claw back the returned share of the sale's commission (ARGUS #361).
    // Runs in the same transaction as the return so the refund and the negative
    // commission record either both commit or both roll back. The original
    // (possibly paid) commission row is never mutated.
    await reconcileCommissionForSale({
      tenantId,
      saleId: input.originalSaleId,
      actorId: input.initiatedById,
      tx,
    });

    // 5. Restock if enabled
    if (input.restockItems) {
      for (const cl of computedLines) {
        await adjustStockInTx(tx, tenantId, cl.variantId, input.initiatedById, {
          quantityDelta: cl.quantity,
          reason: 'SALE_RETURN',
          note: `Return ref ${returnRecord.id}`,
        });

        // Mark line as restocked — find by returnId + saleLineId
        await tx.returnLine.updateMany({
          where: {
            returnId: returnRecord.id,
            originalSaleLineId: cl.saleLineId,
          },
          data: { isRestocked: true },
        });
      }
    }

    // 6. Issue store credit to the original sale's customer
    if (input.refundMethod === ReturnRefundMethod.STORE_CREDIT) {
      await issueCredit(
        tenantId,
        sale.customerId!,
        totalRefund,
        `Return ref ${returnRecord.id}`,
        tx,
      );
    }

    // 7. Post the refund leg so account balances and cash flow reconcile
    // (ARGUS #97). Cash leaves the cash account, a card reversal credits the
    // card/gateway account the sale landed in, and store credit/exchange move
    // no account money. Skipped when the tenant has no eligible account.
    const returnReference = returnRecord.id.slice(0, 8).toUpperCase();
    let refundAccountLegs = buildReturnAccountLegs({
      refundMethod: effectiveRefundMethod,
      refundAmount: totalRefund,
      originalTenders: collectedTenderMethods(sale),
    });
    if (
      explicitRefundAccount &&
      effectiveRefundMethod !== ReturnRefundMethod.STORE_CREDIT &&
      effectiveRefundMethod !== ReturnRefundMethod.EXCHANGE
    ) {
      refundAccountLegs = [
        {
          method: explicitRefundAccount.type === 'CASH' ? 'CASH' : 'CARD',
          amount: totalRefund,
          accountId: explicitRefundAccount.id,
          paymentMethodName: explicitRefundAccount.name,
        },
      ];
    } else if (
      targetPayment &&
      effectiveRefundMethod !== ReturnRefundMethod.STORE_CREDIT &&
      effectiveRefundMethod !== ReturnRefundMethod.EXCHANGE
    ) {
      const legMethod =
        targetPayment.method === 'CASH'
          ? 'CASH'
          : targetPayment.method === 'BANK_TRANSFER'
            ? 'BANK_TRANSFER'
            : targetPayment.method === 'LANKAQR'
              ? 'LANKAQR'
              : targetPayment.method === 'COD'
                ? 'COD'
                : 'CARD';
      refundAccountLegs = [
        {
          method: legMethod,
          amount: totalRefund,
          ...(targetPayment.accountId ? { accountId: targetPayment.accountId } : {}),
          ...(targetPayment.paymentMethodOptionId
            ? { paymentMethodOptionId: targetPayment.paymentMethodOptionId }
            : {}),
          ...(targetPayment.paymentMethodNameSnapshot
            ? { paymentMethodName: targetPayment.paymentMethodNameSnapshot }
            : {}),
        },
      ];
    }
    if (refundAccountLegs.length > 0) {
      await postReturnRefundToAccounts(
        tx,
        tenantId,
        input.initiatedById,
        returnRecord.id,
        returnReference,
        refundAccountLegs,
      );
    }

    // 8. Return fully loaded record
    // A delivery created with this sale must not stay in Dispatch Orders when
    // the customer has returned every unit. Partial returns keep the delivery
    // (the remaining goods still ship); the sale/return path already owns the
    // stock movements, so the helper only cancels the dispatch record.
    const returnedRows = await tx.returnLine.findMany({
      where: {
        originalSaleLineId: { in: sale.lines.map((line) => line.id) },
        return: { tenantId, originalSaleId: sale.id, status: 'COMPLETED' },
      },
      select: { originalSaleLineId: true, quantity: true },
    });
    const returnedByLine = new Map<string, number>();
    for (const row of returnedRows) {
      returnedByLine.set(
        row.originalSaleLineId,
        (returnedByLine.get(row.originalSaleLineId) ?? 0) + row.quantity,
      );
    }
    const fullyReturned = sale.lines.every(
      (line) => new Decimal(returnedByLine.get(line.id) ?? 0).greaterThanOrEqualTo(line.quantity),
    );
    if (fullyReturned) {
      await cancelSaleDeliveryInTx(
        tx,
        tenantId,
        sale.id,
        input.initiatedById,
        'Sale fully returned - delivery cancelled',
      );
    }

    return tx.return.findUniqueOrThrow({
      where: { id: returnRecord.id },
      include: {
        lines: true,
        originalSale: true,
        initiatedBy: true,
        authorizedBy: true,
        refundAccount: { select: { id: true, name: true, type: true } },
      },
    });
  }, { maxWait: 10_000, timeout: 30_000 });

  void createAuditLog({
    tenantId,
    actorId: input.initiatedById,
    actorRole: 'USER',
    entityType: 'Return',
    entityId: result.id,
    action: AUDIT_ACTIONS.RETURN_COMPLETED,
    after: {
      originalSaleId: input.originalSaleId,
      refundAmount: result.refundAmount,
      refundMethod: result.refundMethod,
      refundAccountId: result.refundAccountId,
      lineCount: result.lines.length,
    },
  }).catch(() => {});

  void dispatchWebhooks(tenantId, 'return.initiated', {
    returnId: result.id,
    originalSaleId: input.originalSaleId,
    refundAmount: result.refundAmount.toString(),
    refundMethod: result.refundMethod,
    refundAccountId: result.refundAccountId,
    lineCount: result.lines.length,
  });

  // Kick cash drawer for cash refunds (fire-and-forget)
  if (result.refundMethod === ReturnRefundMethod.CASH) {
    void prisma.tenant
      .findUnique({ where: { id: tenantId }, select: { settings: true } })
      .then((tenant) => {
        if (!tenant) return;
        const settings =
          typeof tenant.settings === 'object' && tenant.settings !== null
            ? (tenant.settings as Record<string, unknown>)
            : {};
        const hardware = settings.hardware;
        const hw =
          typeof hardware === 'object' && hardware !== null
            ? (hardware as Record<string, unknown>).printer
            : undefined;
        const printer =
          typeof hw === 'object' && hw !== null
            ? (hw as Record<string, unknown>)
            : undefined;
        const host = typeof printer?.host === 'string' ? printer.host : '';
        if (!host) return;
        const rawPort = printer?.port;
        const port =
          typeof rawPort === 'number'
            ? rawPort
            : typeof rawPort === 'string' && rawPort.trim() !== ''
              ? Number(rawPort)
              : undefined;
        const paperWidth =
          printer?.paperWidth === '80mm' ? ('80mm' as const) : ('58mm' as const);
        const type = printer?.type === 'USB' ? ('USB' as const) : ('NETWORK' as const);
        // exactOptionalPropertyTypes — only include optional fields when set.
        const printerConfig: PrinterConfig = {
          type,
          host,
          paperWidth,
          ...(port !== undefined && Number.isFinite(port) ? { port } : {}),
        };
        void kickCashDrawer(printerConfig);
      })
      .catch(() => {});
  }

  return result;
}

// ── Get Return By ID ─────────────────────────────────────────────────────────

async function attachReturnLineUnits<T extends { lines: Array<{ variantId: string }> }>(
  tenantId: string,
  record: T,
): Promise<{
  record: T & {
    lines: Array<T['lines'][number] & { unitShortLabel: string; unitAllowDecimal: boolean }>;
  };
  lineUnits: Map<string, string>;
}> {
  const variantIds = [...new Set(record.lines.map((line) => line.variantId).filter(Boolean))];
  const [variants, unitCatalog] = await Promise.all([
    variantIds.length > 0
      ? prisma.productVariant.findMany({
          where: { id: { in: variantIds } },
          select: { id: true, unit: true },
        })
      : Promise.resolve([]),
    getTenantVariantUnitCatalog(tenantId),
  ]);
  const unitByVariant = new Map(variants.map((variant) => [variant.id, variant.unit]));
  const lineUnits = new Map<string, string>();
  const lines = record.lines.map((line) => {
    const labels = resolveRawMaterialUnitLabels(
      unitCatalog,
      unitByVariant.get(line.variantId) ?? 'UNITS',
    );
    lineUnits.set(line.variantId, labels.shortLabel);
    return {
      ...line,
      unitShortLabel: labels.shortLabel,
      unitAllowDecimal: labels.allowDecimal,
    };
  });
  return {
    record: { ...record, lines } as T & {
      lines: Array<T['lines'][number] & { unitShortLabel: string; unitAllowDecimal: boolean }>;
    },
    lineUnits,
  };
}

export async function getReturnById(tenantId: string, returnId: string) {
  const record = await prisma.return.findUnique({
    where: { id: returnId },
    include: {
      lines: true,
      originalSale: true,
      initiatedBy: true,
      authorizedBy: true,
      refundAccount: { select: { id: true, name: true, type: true } },
    },
  });

  if (!record || record.tenantId !== tenantId) {
    throw new Error(`Return not found: ${returnId}`);
  }

  const { record: enriched } = await attachReturnLineUnits(tenantId, record);
  return enriched;
}

// ── Get Returns (Paginated) ──────────────────────────────────────────────────

// ── Cancel / reverse a completed return (ARGUS #102) ─────────────────────────

/**
 * Reverse a completed return that was entered in error.
 *
 * Controlled path (owner/manager, reason required): removes the restocked
 * units, recovers the refund from the customer's store-credit balance or the
 * payment account it was paid from, and marks the return CANCELLED. The
 * original rows are never deleted; reports and the original sale's returnable
 * quantity exclude CANCELLED returns. The commission clawback is reversed in
 * the same transaction, so the seller's ledger follows the cancelled refund.
 */
export async function cancelReturn(
  tenantId: string,
  returnId: string,
  actorId: string,
  reason: string,
) {
  if (!reason.trim()) {
    throw new ApiError(400, 'RETURN_CANCEL_REASON_REQUIRED', 'A reason is required to reverse a return');
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.return.findFirst({
      where: { id: returnId, tenantId },
      include: {
        lines: true,
        originalSale: { select: { customerId: true } },
        linkedSales: { select: { id: true } },
      },
    });

    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Return not found');
    }

    const refundAmount = new Decimal(existing.refundAmount.toString());
    const customerId = existing.originalSale.customerId;
    let customerCreditBalance: number | undefined;
    if (existing.refundMethod === ReturnRefundMethod.STORE_CREDIT && customerId) {
      const customer = await tx.customer.findFirst({
        where: { id: customerId, tenantId },
        select: { creditBalance: true },
      });
      customerCreditBalance = customer ? new Decimal(customer.creditBalance.toString()).toNumber() : 0;
    }

    const cancellationProblem = validateReturnCancellation({
      status: existing.status,
      reason,
      linkedSaleCount: existing.linkedSales.length,
      refundMethod: existing.refundMethod,
      refundAmount: refundAmount.toNumber(),
      customerId,
      customerCreditBalance,
    });
    if (cancellationProblem) {
      throw new ApiError(
        cancellationProblem.code === 'RETURN_CANCEL_REASON_REQUIRED' ? 400 : 409,
        cancellationProblem.code,
        cancellationProblem.message,
      );
    }

    // 1. Remove the units that were restocked by the return.
    for (const line of existing.lines) {
      if (!line.isRestocked) continue;
      await adjustStockInTx(tx, tenantId, line.variantId, actorId, {
        quantityDelta: -line.quantity,
        reason: 'SALE_RETURN',
        note: `Reversal of cancelled return ${returnId.slice(0, 8).toUpperCase()}`,
      });
    }

    // 2. Recover store credit from the customer's balance. The credit-note
    //    ledger row written by `issueCredit` is reversed too (negative note),
    //    so the POS/credit-report trail no longer shows an outstanding credit
    //    for a return that was cancelled (ARGUS #1132).
    if (existing.refundMethod === ReturnRefundMethod.STORE_CREDIT) {
      await tx.customer.update({
        where: { id: customerId as string },
        data: { creditBalance: { decrement: refundAmount.toNumber() } },
      });
      await tx.storeCredit.create({
        data: {
          tenantId,
          customerId: customerId as string,
          amount: refundAmount.negated().toFixed(2),
          note: `Reversal of cancelled return ${returnId.slice(0, 8).toUpperCase()}`,
        },
      });
    }

    // 3. Reverse the ledger leg the refund posted so account balances and
    //    cash flow no longer include the cancelled refund. The refund leg is
    //    looked up by document id rather than by refund method, so a legacy
    //    or re-classified refund is still reversed (ARGUS #1132).
    const entries = await tx.paymentAccountEntry.findMany({
      where: { tenantId, source: 'SALE_REFUND', sourceId: returnId },
      select: { accountId: true, debit: true, credit: true },
    });
    if (entries.length > 0) {
      await postLedgerEntries(
        tx,
        tenantId,
        actorId,
        entries.map((entry) => ({
          accountId: entry.accountId,
          source: PaymentEntrySource.SALE_REFUND,
          sourceId: `return-cancel:${returnId}`,
          description: `Reversal of cancelled return ${returnId.slice(0, 8).toUpperCase()}`,
          debit: new Decimal(entry.credit.toString()),
          credit: new Decimal(entry.debit.toString()),
          entryDate: new Date(),
        })),
      );
    }

    const updated = await tx.return.update({
      where: { id: returnId },
      data: { status: ReturnStatus.CANCELLED },
      include: { lines: true, originalSale: true },
    });

    // 4. Restore the commission the refund clawed back. The reconciliation
    //    only sums COMPLETED returns, so once this row is CANCELLED it writes
    //    the offsetting positive adjustment instead of leaving the seller
    //    short (ARGUS #1132). Runs in the same transaction as the reversal.
    await reconcileCommissionForSale({
      tenantId,
      saleId: existing.originalSaleId,
      actorId,
      tx,
    });

    void createAuditLog({
      tenantId,
      actorId,
      actorRole: 'USER',
      entityType: 'Return',
      entityId: returnId,
      action: AUDIT_ACTIONS.RETURN_CANCELLED,
      before: { status: 'COMPLETED', refundAmount: refundAmount.toFixed(2) },
      after: { status: 'CANCELLED', reason: reason.trim() },
    }).catch(() => {});

    return updated;
  });
}

interface GetReturnsFilters {
  originalSaleId?: string | undefined;
  initiatedById?: string | undefined;
  refundMethod?: ReturnRefundMethod | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

/**
 * Completed EXCHANGE returns that have not funded a replacement sale yet, for
 * one linked customer. Used by the New Sale form so exchange credit is no
 * longer trapped only in the POS cart.
 */
export async function listOpenExchangeCredits(tenantId: string, customerId: string) {
  const rows = await prisma.return.findMany({
    where: {
      tenantId,
      refundMethod: ReturnRefundMethod.EXCHANGE,
      status: ReturnStatus.COMPLETED,
      originalSale: { customerId },
      linkedSales: { none: {} },
    },
    select: {
      id: true,
      status: true,
      refundMethod: true,
      refundAmount: true,
      createdAt: true,
      originalSaleId: true,
      originalSale: {
        select: {
          customerId: true,
          customer: { select: { name: true } },
        },
      },
      linkedSales: { select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });

  return {
    credits: rows.map((row) =>
      toOpenExchangeCredit({
        id: row.id,
        status: row.status,
        refundMethod: row.refundMethod,
        refundAmount: row.refundAmount,
        createdAt: row.createdAt,
        originalSaleId: row.originalSaleId,
        originalCustomerId: row.originalSale.customerId,
        originalCustomerName: row.originalSale.customer?.name ?? null,
        linkedSaleCount: row.linkedSales.length,
      }),
    ),
  };
}

/**
 * Resolve one printed return reference (or full id) to an open exchange
 * credit. Used by both the POS cart and New Sale so walk-in exchange credit
 * can be recovered from the receipt without a customer record.
 */
export async function findOpenExchangeCreditByReference(
  tenantId: string,
  reference: string,
  customerId?: string,
) {
  const returnId = await resolveReturnIdByReference(tenantId, reference);
  const row = await prisma.return.findFirst({
    where: { id: returnId, tenantId },
    select: {
      id: true,
      status: true,
      refundMethod: true,
      refundAmount: true,
      createdAt: true,
      originalSaleId: true,
      originalSale: {
        select: {
          customerId: true,
          customer: { select: { name: true } },
        },
      },
      linkedSales: { select: { id: true }, take: 1 },
    },
  });

  if (!row) {
    throw new ApiError(
      404,
      'RETURN_NOT_FOUND',
      `No return matches reference ${reference.trim().toUpperCase()}.`,
    );
  }

  const source: ExchangeCreditSource = {
    id: row.id,
    status: row.status,
    refundMethod: row.refundMethod,
    refundAmount: row.refundAmount,
    createdAt: row.createdAt,
    originalSaleId: row.originalSaleId,
    originalCustomerId: row.originalSale.customerId,
    originalCustomerName: row.originalSale.customer?.name ?? null,
    linkedSaleCount: row.linkedSales.length,
  };
  assertExchangeCreditUsable(source, { customerId });
  return toOpenExchangeCredit(source);
}

export async function getReturns(tenantId: string, filters: GetReturnsFilters = {}) {
  const page = filters.page ?? 1;
  const limit = Math.min(filters.limit ?? 25, 100);
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = { tenantId };

  if (filters.originalSaleId !== undefined && filters.originalSaleId.trim() !== '') {
    // ARGUS #98: the filter accepts the printed 8-char reference, not only the
    // full cuid. Ambiguous prefixes fail with a typed 409 (tenant-scoped).
    where.originalSaleId = await resolveSaleIdByReference(
      tenantId,
      filters.originalSaleId,
    );
  }
  if (filters.initiatedById !== undefined) {
    where.initiatedById = filters.initiatedById;
  }
  if (filters.refundMethod !== undefined) {
    where.refundMethod = filters.refundMethod;
  }
  if (filters.from !== undefined || filters.to !== undefined) {
    const createdAt: Record<string, Date> = {};
    if (filters.from !== undefined) createdAt.gte = filters.from;
    if (filters.to !== undefined) createdAt.lte = filters.to;
    where.createdAt = createdAt;
  }

  const [data, total] = await Promise.all([
    prisma.return.findMany({
      where,
      include: {
        lines: true,
        originalSale: true,
        initiatedBy: true,
        authorizedBy: true,
        refundMethodOption: { select: { id: true, name: true, isSystem: true } },
        refundAccount: { select: { id: true, name: true, type: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.return.count({ where }),
  ]);

  const enriched = await Promise.all(
    data.map(async (record) => (await attachReturnLineUnits(tenantId, record)).record),
  );

  return { data: enriched, total };
}
