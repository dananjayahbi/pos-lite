import Decimal from 'decimal.js';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { lockForUpdate } from '@/lib/api/race-guard';
import { AUDIT_ACTIONS, createAuditLog } from '@/lib/services/audit.service';
import { PaymentEntrySource, POStatus } from '@/generated/prisma/client';
import type { PayPurchaseOrderInput } from '@/lib/validators/purchaseOrder.validators';
import {
  assertSufficientFunds,
  postLedgerEntries,
} from '@/lib/services/paymentAccount.service';
import { computePurchaseOrderPayable } from '@/lib/services/purchaseOrderPayable.core';
import { evaluatePurchaseOrderPayment } from '@/lib/services/purchaseOrderPaymentGuard.core';
import { isAccountTypeAllowedForBehavior } from '@/lib/payments/payment-method-rules';

/**
 * Settling a purchase order from a payment account.
 *
 * A PO can be paid in instalments and from different accounts, so this creates
 * a `PurchaseOrderPayment` row per payment and posts a matching ledger entry.
 * `PurchaseOrder.paidAt` is stamped once the accumulated payments cover the
 * payable total, which is what the list uses to show "Paid".
 */

function money(value: Decimal): number {
  return value.toDecimalPlaces(2).toNumber();
}

/** How much has already been paid against this PO. */
export async function getPurchaseOrderPaidAmount(
  tenantId: string,
  purchaseOrderId: string,
): Promise<number> {
  const aggregate = await prisma.purchaseOrderPayment.aggregate({
    where: { tenantId, purchaseOrderId },
    _sum: { amount: true },
  });

  return money(new Decimal(aggregate._sum.amount ?? 0));
}

export async function payPurchaseOrder(
  tenantId: string,
  actorId: string,
  actorRole: string,
  purchaseOrderId: string,
  input: PayPurchaseOrderInput,
) {
  return prisma.$transaction(
    async (tx) => {
    // ARGUS #231: serialise instalments on the PO row BEFORE reading the paid
    // total. Two concurrent payments used to read the same "already paid" sum
    // through the global client, both pass the outstanding check and each post
    // a ledger credit. The second caller now waits here, re-reads the committed
    // payments and fails its own check instead of overpaying.
    await lockForUpdate(tx, 'purchase_orders', '"id" = $1 AND "tenantId" = $2', [
      purchaseOrderId,
      tenantId,
    ]);

    const po = await tx.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, tenantId },
      select: {
        id: true,
        referenceNo: true,
        totalAmount: true,
        discountAmount: true,
        status: true,
        supplier: { select: { name: true } },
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
      },
    });

    if (!po) {
      throw new ApiError(404, 'NOT_FOUND', 'Purchase order not found');
    }

    // A cancelled PO owes nothing; paying it would create unbacked money.
    if (po.status === POStatus.CANCELLED) {
      throw new ApiError(409, 'CONFLICT', 'A cancelled purchase order cannot be paid');
    }

    // Pay for goods that were received. Paying a DRAFT/SENT order used to post
    // money with no received value behind it, and then cancellation could
    // orphan that payment (ARGUS #226).
    if (po.status === POStatus.DRAFT || po.status === POStatus.SENT) {
      throw new ApiError(
        409,
        'PO_NOT_RECEIVED',
        'Record the goods receipt before paying this purchase order',
      );
    }

    const account = await tx.paymentAccount.findFirst({
      where: { id: input.paymentAccountId, tenantId },
      select: {
        id: true,
        name: true,
        status: true,
        type: true,
        pettyCashFund: { select: { id: true } },
      },
    });

    if (!account) {
      throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');
    }
    if (account.status !== 'ACTIVE') {
      throw new ApiError(409, 'CONFLICT', `Account "${account.name}" is closed`);
    }

    // Supplier settlements must use an account assigned to an active outgoing
    // (OUTBOUND/BOTH) payment method. Without this a COD clearing / courier
    // account (or a petty-cash float) could settle a purchase order.
    const outboundMappings = account.pettyCashFund
      ? []
      : await tx.paymentMethodAccount.findMany({
          where: {
            tenantId,
            accountId: account.id,
            method: {
              tenantId,
              isActive: true,
              direction: { in: ['OUTBOUND', 'BOTH'] },
            },
          },
          select: { method: { select: { behavior: true } } },
        });
    const eligibleForSupplierPayment = outboundMappings.some((mapping) =>
      isAccountTypeAllowedForBehavior(account.type, mapping.method.behavior),
    );
    if (!eligibleForSupplierPayment) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_NOT_ELIGIBLE',
        'Choose an active account assigned to an outgoing payment method (for example Cash Drawer or Business Bank Account)',
      );
    }

    // Read the paid total through THIS transaction, after the row lock, so the
    // outstanding check sees every payment that committed before it.
    const paidAggregate = await tx.purchaseOrderPayment.aggregate({
      where: { tenantId, purchaseOrderId: po.id },
      _sum: { amount: true },
    });
    const alreadyPaid = money(new Decimal(paidAggregate._sum.amount ?? 0));

    // The payable is the received value once goods arrive; before that it is
    // the expected total (ARGUS #225). Paying the expected total after a
    // cheaper/higher actual invoice used to overpay or become impossible.
    const costing = computePurchaseOrderPayable(
      [
        ...po.lines,
        ...po.rawMaterialLines.map((line) => ({
          orderedQty: line.orderedQty.toNumber(),
          receivedQty: line.receivedQty.toNumber(),
          expectedCostPrice: line.expectedCostPrice,
          actualCostPrice: line.actualCostPrice,
        })),
      ],
      po.discountAmount,
      po.totalAmount,
    );
    const payable = costing.payable;
    const paymentCheck = evaluatePurchaseOrderPayment(payable, alreadyPaid, input.amount);
    const requested = paymentCheck.requested;
    const outstanding = paymentCheck.outstanding;

    if (!paymentCheck.allowed) {
      if (paymentCheck.rejection === 'NOT_POSITIVE') {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Payment amount must be greater than zero');
      }
      if (paymentCheck.rejection === 'ALREADY_SETTLED') {
        throw new ApiError(
          422,
          'VALIDATION_ERROR',
          'This purchase order has nothing outstanding to pay',
        );
      }
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        `This purchase order only has ${outstanding.toFixed(2)} outstanding`,
      );
    }

    await assertSufficientFunds(tx, tenantId, account.id, requested);

    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();

    const payment = await tx.purchaseOrderPayment.create({
      data: {
        tenantId,
        purchaseOrderId: po.id,
        paymentAccountId: account.id,
        amount: requested,
        paidAt,
        ...(input.reference !== undefined ? { reference: input.reference } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        recordedById: actorId,
      },
    });

    await postLedgerEntries(tx, tenantId, actorId, [
      {
        accountId: account.id,
        source: PaymentEntrySource.PURCHASE_ORDER_PAYMENT,
        sourceId: payment.id,
        description: `PO ${po.referenceNo} - ${po.supplier.name}`,
        credit: requested,
        entryDate: paidAt,
      },
    ]);

    // Stamp the PO as fully settled once nothing is outstanding. The guard above
    // proves newPaid <= payable, so an instalment can never overpay the order.
    const newPaid = paymentCheck.newPaidTotal;
    if (newPaid >= payable) {
      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { paidAt },
      });
    }

    await createAuditLog({
      tenantId,
      actorId,
      actorRole,
      entityType: 'PurchaseOrderPayment',
      entityId: payment.id,
      action: AUDIT_ACTIONS.PURCHASE_ORDER_PAID,
      after: {
        purchaseOrder: po.referenceNo,
        account: account.name,
        amount: requested,
        paidTotal: newPaid,
        payable,
      },
    });

    return {
      paymentId: payment.id,
      amount: requested,
      paidTotal: newPaid,
      payable,
      outstanding: money(new Decimal(payable).minus(newPaid)),
      settled: newPaid >= payable,
    };
    },
    // A settlement touches the PO, the payment row, two ledger writes and the
    // audit log; the 5s default elapses on a cold connection.
    { timeout: 20_000 },
  );
}

/** Payment history for one PO, newest first. */
export async function listPurchaseOrderPayments(tenantId: string, purchaseOrderId: string) {
  const payments = await prisma.purchaseOrderPayment.findMany({
    where: { tenantId, purchaseOrderId },
    orderBy: { paidAt: 'desc' },
  });

  const accountIds = Array.from(new Set(payments.map((payment) => payment.paymentAccountId)));
  const accounts =
    accountIds.length > 0
      ? await prisma.paymentAccount.findMany({
          where: { id: { in: accountIds }, tenantId },
          select: { id: true, name: true, type: true },
        })
      : [];

  const accountMap = new Map(accounts.map((account) => [account.id, account]));

  const paidTotal = payments.reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));

  return {
    payments: payments.map((payment) => ({
      ...payment,
      account: accountMap.get(payment.paymentAccountId) ?? null,
    })),
    paidTotal: money(paidTotal),
  };
}
