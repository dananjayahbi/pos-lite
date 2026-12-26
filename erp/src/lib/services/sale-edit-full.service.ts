import 'server-only';

import Decimal from 'decimal.js';

import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { PaymentLegMethod, PaymentMethod, TaxRule } from '@/generated/prisma/client';
import { adjustStockInTx, type TxClient } from '@/lib/services/inventory.service';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { createPayment } from '@/lib/services/payment.service';
import {
  buildSaleAccountLegs,
  postSaleToAccounts,
  reverseSaleAccounts,
} from '@/lib/services/saleAccounts';
import {
  cancelSaleDeliveryInTx,
  createSaleDeliveryInTx,
  updateSaleDeliveryInTx,
} from '@/lib/services/sale-delivery.service';
import {
  addToSpendTotal,
  reverseSpendOnVoid,
  syncCustomerDeliveryProfile,
} from '@/lib/services/customer.service';
import type { CreateSaleInput } from '@/lib/validators/sale.validators';
import { setSentryTenantContext } from '@/lib/sentry/context';
import { allocateCartDiscountShares } from '@/lib/services/saleDiscount.core';
import { buildSaleTenderLegs } from '@/lib/services/saleTender.core';
import { resolveCashTender } from '@/lib/services/saleCashTender.core';
import { assertCompletedSaleShape } from '@/lib/services/saleCompleteness.core';
import { preserveSellingTimestamp } from '@/lib/sales/sale-edit';
import { resolveActiveTaxRates } from '@/lib/settings/taxSettingsChange.core';
import {
  assertDiscountsAuthorized,
  cartDiscountPercent,
  clampPromotionDiscounts,
  reconcileSaleDiscount,
  sumClientPromotionDiscount,
} from '@/lib/services/saleDiscountValidation.core';
import { evaluatePromotions } from '@/lib/services/promotion.service';
import { reconcileCommissionForSale } from '@/lib/services/commission.service';
import { resolveTaxRate } from '@/lib/pricing/taxRules.core';
import {
  isQuantitySufficient,
  isValidQuantityForUnit,
  quantityValidationMessage,
  roundQuantity,
} from '@/lib/units/quantity.core';
import { getTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';
import {
  resolveSaleMethodAccount,
  resolveSalePaymentMethod,
  type ResolvedSaleMethodAccount,
  type ResolvedSalePaymentMethod,
} from '@/lib/services/paymentMethod.service';

const PRE_DISPATCH_STATUSES = ['PLACED', 'PENDING_DISPATCH', 'HOLD'];

function buildVariantDescription(form: string | null, packSize: string | null): string {
  if (form && packSize) return `${form} / ${packSize}`;
  if (form) return form;
  if (packSize) return packSize;
  return 'Default';
}

function extractRates(settings: unknown): { vatRate: number; ssclRate: number } {
  return resolveActiveTaxRates(settings);
}

/**
 * Full-edit of a completed sale using the same computation as `createSale`.
 *
 * Accounting safety:
 * - restores the old stock lines then deducts the new ones (SALE_EDIT_REVERSAL / SALE_EDIT);
 * - reverses the sale's current net payment-account entries before posting the new legs;
 * - deletes/rebuilds payment legs and updates customer spend/commission by reversing old
 *   values and applying the new ones;
 * - updates or creates/cancels the linked pre-dispatch delivery in the same transaction.
 *
 * Blocked for sales with completed returns, dispatched deliveries, or store/exchange credit
 * (those must be corrected through return/void flows).
 */
export async function updateSaleFull(
  tenantId: string,
  saleId: string,
  actorId: string,
  input: Omit<CreateSaleInput, 'customerId'> & {
    customerId?: string | null | undefined;
  },
) {
  setSentryTenantContext({
    tenantId,
    tenantSlug: tenantId,
    userId: actorId,
    userEmail: '',
  });

  const existing = await prisma.sale.findFirst({
    where: { id: saleId, tenantId },
    include: {
      lines: true,
      payments: true,
      deliveries: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 1,
        include: { address: true },
      },
    },
  });
  if (!existing) {
    throw new ApiError(404, 'NOT_FOUND', 'Sale not found');
  }
  if (existing.status !== 'COMPLETED') {
    throw new ApiError(
      400,
      'SALE_NOT_EDITABLE',
      'Only completed sales can be edited - held and voided sales cannot be amended',
    );
  }

  const completedReturns = await prisma.return.count({
    where: { tenantId, originalSaleId: saleId, status: 'COMPLETED' },
  });
  if (completedReturns > 0) {
    throw new ApiError(
      409,
      'SALE_HAS_RETURNS',
      'This sale has completed returns and cannot be edited - use the return flow instead',
    );
  }

  const hasCreditHistory =
    Boolean(existing.linkedReturnId) ||
    existing.payments.some(
      (payment) =>
        payment.method === 'STORE_CREDIT' || payment.method === 'EXCHANGE_CREDIT',
    );
  const requestsCredit =
    Boolean(input.linkedReturnId) ||
    input.paymentMethod === 'STORE_CREDIT' ||
    input.paymentMethod === 'EXCHANGE_CREDIT' ||
    Number.parseFloat(input.appliedStoreCredit ?? '0') > 0;
  if (hasCreditHistory || requestsCredit) {
    throw new ApiError(
      409,
      'SALE_CREDIT_EDIT_NOT_SUPPORTED',
      'Sales paid with store/exchange credit cannot be edited here - use a return or void instead',
    );
  }

  const delivery = existing.deliveries[0] ?? null;
  if (delivery && !PRE_DISPATCH_STATUSES.includes(delivery.status)) {
    throw new ApiError(
      409,
      'SALE_DELIVERY_LOCKED',
      delivery.status === 'CANCELED'
        ? input.deliverToCustomer
          ? 'The cancelled delivery for this sale cannot be re-linked'
          : 'Only the customer, date and delivery charge of this sale can be edited'
        : 'This sale delivery has already been dispatched - only customer, date and delivery charge can be edited',
    );
  }

  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, tenantId, deletedAt: null },
      select: { id: true, name: true, phone: true },
    });
    if (!customer) {
      throw new ApiError(400, 'CUSTOMER_NOT_FOUND', 'Linked customer not found');
    }
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', 'Tenant not found');
  const { vatRate, ssclRate } = extractRates(tenant.settings);

  const unitCatalog = await getTenantVariantUnitCatalog(tenantId);
  const oldQtyByVariant = new Map<string, number>();
  for (const line of existing.lines) {
    if (!line.variantId) continue;
    oldQtyByVariant.set(
      line.variantId,
      (oldQtyByVariant.get(line.variantId) ?? 0) + line.quantity,
    );
  }

  const lineData: Array<{
    variantId: string;
    productNameSnapshot: string;
    variantDescriptionSnapshot: string;
    sku: string;
    unitPrice: Decimal;
    costPriceSnapshot: Decimal;
    quantity: number;
    discountPercent: Decimal;
    discountAmount: Decimal;
    lineTotalBeforeDiscount: Decimal;
    lineTotalAfterDiscount: Decimal;
    lineTax: Decimal;
    taxRule: TaxRule;
  }> = [];

  for (const line of input.lines) {
    const variant = await prisma.productVariant.findFirst({
      where: { id: line.variantId, tenantId, deletedAt: null },
      include: { product: true },
    });
    if (!variant) {
      throw new ApiError(400, 'VARIANT_NOT_FOUND', `Variant ${line.variantId} not found`, {
        path: ['lines'],
      });
    }
    const allowDecimal = resolveRawMaterialUnitLabels(unitCatalog, variant.unit).allowDecimal;
    if (!isValidQuantityForUnit(line.quantity, allowDecimal, { positive: true })) {
      throw new ApiError(
        422,
        'INVALID_QUANTITY',
        `${variant.product.name} (${variant.sku}): ${quantityValidationMessage(allowDecimal)}`,
        { path: ['lines'] },
      );
    }
    const available = roundQuantity(
      variant.stockQuantity + (oldQtyByVariant.get(variant.id) ?? 0),
    );
    if (!isQuantitySufficient(available, line.quantity)) {
      throw new ApiError(
        409,
        'INSUFFICIENT_STOCK',
        `Insufficient stock for ${variant.product.name} (${variant.sku}): available ${available}, requested ${roundQuantity(line.quantity)}`,
      );
    }
    const normalizedQuantity = roundQuantity(line.quantity);
    const unitPrice = new Decimal(variant.retailPrice.toString());
    const quantity = new Decimal(normalizedQuantity);
    const discountPercent = new Decimal(line.discountPercent);
    const lineTotalBeforeDiscount = unitPrice
      .mul(quantity)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const discountAmount = lineTotalBeforeDiscount
      .mul(discountPercent)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const lineTotalAfterDiscount = lineTotalBeforeDiscount
      .minus(discountAmount)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    lineData.push({
      variantId: variant.id,
      productNameSnapshot: variant.product.name,
      variantDescriptionSnapshot: buildVariantDescription(variant.form, variant.packSize),
      sku: variant.sku,
      unitPrice,
      costPriceSnapshot: new Decimal(variant.costPrice.toString()),
      quantity: normalizedQuantity,
      discountPercent,
      discountAmount,
      lineTotalBeforeDiscount,
      lineTotalAfterDiscount,
      lineTax: new Decimal(0),
      taxRule: variant.product.taxRule,
    });
  }

  const subtotal = lineData
    .reduce((sum, line) => sum.plus(line.lineTotalAfterDiscount), new Decimal(0))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { role: true },
  });
  const hasManagerRole =
    actor?.role === 'MANAGER' || actor?.role === 'OWNER' || actor?.role === 'SUPER_ADMIN';
  let hasValidOverride = false;
  if (input.authorizingManagerId) {
    const manager = await prisma.user.findFirst({
      where: {
        id: input.authorizingManagerId,
        tenantId,
        isActive: true,
        role: { in: ['MANAGER', 'OWNER', 'SUPER_ADMIN'] },
      },
      select: { id: true },
    });
    if (!manager) {
      throw new ApiError(
        400,
        'INVALID_AUTHORIZING_MANAGER',
        'The authorizing manager is not an active manager/owner in this store',
        { path: ['authorizingManagerId'] },
      );
    }
    hasValidOverride = true;
  }
  const canOverrideDiscounts = hasManagerRole || hasValidOverride;

  const clientSentPromotionSnapshot =
    input.appliedPromotions !== undefined || input.promoCode !== undefined;
  const cartLines = lineData.map((line) => ({
    variantId: line.variantId,
    quantity: line.quantity,
    unitPrice: line.unitPrice.toString(),
    ...(line.discountPercent.greaterThan(0)
      ? {
          manualDiscountAmount: line.lineTotalBeforeDiscount
            .mul(line.discountPercent)
            .div(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toString(),
        }
      : {}),
  }));
  const evaluation = await evaluatePromotions(
    tenantId,
    cartLines,
    input.customerId ?? undefined,
    input.promoCode,
  );
  const reconciled = reconcileSaleDiscount({
    subtotal,
    submittedDiscount: input.cartDiscountAmount,
    clientPromoTotal: clientSentPromotionSnapshot
      ? sumClientPromotionDiscount(input.appliedPromotions)
      : evaluation.totalDiscountAmount,
    serverPromoTotal: evaluation.totalDiscountAmount,
    ...(input.manualCartDiscountAmount !== undefined
      ? { manualDiscount: input.manualCartDiscountAmount }
      : !clientSentPromotionSnapshot
        ? { manualDiscount: input.cartDiscountAmount }
        : {}),
  });
  const cartDiscount = reconciled.cartDiscount;
  const serverPromotions: unknown = clampPromotionDiscounts(
    evaluation.appliedDiscounts,
    reconciled.appliedPromotionTotal,
  );
  assertDiscountsAuthorized({
    canOverride: canOverrideDiscounts,
    lineDiscountPercents: lineData.map((line) => line.discountPercent.toNumber()),
    cartDiscountPercent: cartDiscountPercent(reconciled.manualDiscount, subtotal),
  });
  if (cartDiscount.greaterThan(subtotal)) {
    throw new ApiError(400, 'INVALID_DISCOUNT', 'Cart discount cannot exceed subtotal');
  }

  const discountShares = allocateCartDiscountShares(
    lineData.map((line) => line.lineTotalAfterDiscount),
    cartDiscount,
  );
  lineData.forEach((line, index) => {
    const taxableLine = Decimal.max(
      line.lineTotalAfterDiscount.minus(discountShares[index]!),
      0,
    );
    const taxRate = resolveTaxRate(line.taxRule, { vatRate, ssclRate });
    line.lineTax = taxableLine.mul(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  });
  const totalTax = lineData
    .reduce((sum, line) => sum.plus(line.lineTax), new Decimal(0))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const deliveryCharge = new Decimal(input.deliveryCharge ?? 0).toDecimalPlaces(
    2,
    Decimal.ROUND_HALF_UP,
  );
  if (deliveryCharge.isNegative()) {
    throw new ApiError(400, 'INVALID_DELIVERY_CHARGE', 'Delivery charge cannot be negative', {
      path: ['deliveryCharge'],
    });
  }
  const totalAmount = Decimal.max(
    subtotal
      .minus(cartDiscount)
      .plus(totalTax)
      .plus(deliveryCharge),
    0,
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (totalAmount.lte(0)) {
    throw new ApiError(
      400,
      'SALE_EDIT_ZERO_TOTAL',
      'A zero-value sale cannot be edited here - use void and record a new sale',
    );
  }
  if (input.expectedTotalAmount !== undefined) {
    const quotedTotal = new Decimal(input.expectedTotalAmount).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    );
    if (quotedTotal.minus(totalAmount).abs().greaterThan(0.01)) {
      throw new ApiError(
        409,
        'SALE_TOTAL_MISMATCH',
        `The sale total changed to ${totalAmount.toFixed(2)} (the form quoted ${quotedTotal.toFixed(2)}). Review the cart and save again.`,
        { path: ['expectedTotalAmount'] },
      );
    }
  }
  if (input.paymentMethod === 'NONE') {
    throw new ApiError(
      422,
      'NONE_PAYMENT_REQUIRES_ZERO_VALUE',
      'Pick a payment method - NONE is reserved for zero-value sales',
    );
  }

  const splitLegs = input.splitLegs;
  const splitUsesCod = Boolean(
    input.paymentMethod === 'SPLIT' && splitLegs?.some((leg) => leg.method === 'COD'),
  );
  const hasCodTender = input.paymentMethod === 'COD' || splitUsesCod;
  if (hasCodTender && (!input.deliverToCustomer || !input.deliveryAddress)) {
    throw new ApiError(
      422,
      'COD_DELIVERY_REQUIRED',
      'Cash on Delivery sales must be delivered to the customer. Tick Deliver to customer and enter a valid delivery address.',
      { path: ['deliverToCustomer'] },
    );
  }
  if (input.deliverToCustomer && !input.deliveryAddress) {
    throw new ApiError(
      400,
      'DELIVERY_ADDRESS_REQUIRED',
      'Enter the delivery address when delivering to the customer',
      { path: ['deliveryAddress'] },
    );
  }

  type DynamicMethodPair = {
    method: ResolvedSalePaymentMethod;
    account: ResolvedSaleMethodAccount;
  };
  let dynamicSingle: DynamicMethodPair | null = null;
  const dynamicSplit: Array<DynamicMethodPair | null> = splitLegs
    ? splitLegs.map(() => null)
    : [];

  if (input.paymentMethodId && input.paymentMethod !== 'SPLIT') {
    const method = await resolveSalePaymentMethod(
      prisma,
      tenantId,
      input.paymentMethodId,
      input.paymentMethod as 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'COD',
    );
    if (method.requiresReference && !input.cardReferenceNumber?.trim()) {
      throw new ApiError(
        422,
        'PAYMENT_REFERENCE_REQUIRED',
        `Enter a payment reference for ${method.name}`,
        { path: ['cardReferenceNumber'] },
      );
    }
    const account = await resolveSaleMethodAccount(
      prisma,
      tenantId,
      method,
      input.paymentAccountId,
    );
    dynamicSingle = { method, account };
  }

  if (splitLegs) {
    for (let index = 0; index < splitLegs.length; index += 1) {
      const leg = splitLegs[index]!;
      if (!leg.paymentMethodId) continue;
      const method = await resolveSalePaymentMethod(
        prisma,
        tenantId,
        leg.paymentMethodId,
        leg.method,
      );
      if (!method.allowSplit) {
        throw new ApiError(
          422,
          'PAYMENT_METHOD_NOT_SPLITTABLE',
          `"${method.name}" cannot be used in a split payment.`,
          { path: ['splitLegs', index, 'paymentMethodId'] },
        );
      }
      if (method.requiresReference && !input.cardReferenceNumber?.trim()) {
        throw new ApiError(
          422,
          'PAYMENT_REFERENCE_REQUIRED',
          `Enter a payment reference for ${method.name}`,
          { path: ['cardReferenceNumber'] },
        );
      }
      const account = await resolveSaleMethodAccount(
        prisma,
        tenantId,
        method,
        leg.accountId,
      );
      dynamicSplit[index] = { method, account };
    }
  }

  if (input.paymentMethod === 'SPLIT' && splitLegs) {
    const splitLegTotal = splitLegs.reduce(
      (sum, leg) => sum.plus(new Decimal(leg.amount)),
      new Decimal(0),
    );
    if (splitLegTotal.minus(totalAmount).abs().greaterThan(new Decimal('0.01'))) {
      throw new ApiError(
        400,
        'SPLIT_AMOUNTS_MISMATCH',
        'The two split amounts must add up to the total payable',
        { path: ['splitLegs'] },
      );
    }
  }

  type EnrichedTenderLeg = {
    method: PaymentLegMethod;
    amount: Decimal;
    paymentMethodOptionId?: string;
    paymentMethodNameSnapshot?: string;
    accountId?: string;
  };
  const tenderLegs: EnrichedTenderLeg[] = splitLegs
    ? splitLegs.map((leg, index): EnrichedTenderLeg => {
        const resolved = dynamicSplit[index] ?? null;
        return {
          method: leg.method,
          amount: new Decimal(leg.amount),
          ...(resolved
            ? {
                paymentMethodOptionId: resolved.method.id,
                paymentMethodNameSnapshot: resolved.method.name,
                accountId: resolved.account.id,
              }
            : {}),
        };
      })
    : buildSaleTenderLegs({
        paymentMethod: input.paymentMethod,
        payableAmount: totalAmount,
        creditAmount: new Decimal(0),
        ...(input.cardAmount !== undefined ? { cardAmount: new Decimal(input.cardAmount) } : {}),
        ...(input.splitLegMethod !== undefined
          ? { splitLegMethod: input.splitLegMethod }
          : {}),
      }).map((leg): EnrichedTenderLeg => {
        if (!dynamicSingle) return leg;
        return {
          ...leg,
          paymentMethodOptionId: dynamicSingle.method.id,
          paymentMethodNameSnapshot: dynamicSingle.method.name,
          accountId: dynamicSingle.account.id,
        };
      });
  assertCompletedSaleShape({
    status: 'COMPLETED',
    lineCount: lineData.length,
    paymentCount: tenderLegs.length,
    totalAmount,
  });

  const effectiveCardAmount = splitLegs
    ? splitLegs
        .filter((leg) => leg.method !== 'CASH')
        .reduce((sum, leg) => sum.plus(new Decimal(leg.amount)), new Decimal(0))
    : input.cardAmount;
  const splitCashAmount = splitLegs
    ? splitLegs
        .filter((leg) => leg.method === 'CASH')
        .reduce((sum, leg) => sum.plus(new Decimal(leg.amount)), new Decimal(0))
    : null;
  const effectiveCashReceived =
    splitLegs !== undefined
      ? splitCashAmount !== null && splitCashAmount.greaterThan(0)
        ? splitCashAmount
        : undefined
      : input.cashReceived;
  const cashTender = resolveCashTender({
    paymentMethod: input.paymentMethod,
    payableAmount: totalAmount,
    cardAmount: effectiveCardAmount,
    cashReceived: effectiveCashReceived,
  });
  if (cashTender.status === 'SHORT') {
    throw new ApiError(
      400,
      'INSUFFICIENT_CASH',
      `Cash received (${cashTender.cashReceived.toFixed(2)}) is less than the cash due (${cashTender.cashDue.toFixed(2)}) after discounts`,
      { path: ['cashReceived'] },
    );
  }

  const saleReference = saleId.slice(0, 8).toUpperCase();
  const preferredAccounts: Partial<
    Record<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'COD', string>
  > = {};
  if (input.paymentMethod === 'SPLIT') {
    if (input.paymentAccountId) preferredAccounts.CASH = input.paymentAccountId;
    if (input.splitAccountId && input.splitLegMethod) {
      preferredAccounts[input.splitLegMethod] = input.splitAccountId;
    }
  } else if (input.paymentAccountId) {
    const methodKey =
      input.paymentMethod === 'CARD' ||
      input.paymentMethod === 'BANK_TRANSFER' ||
      input.paymentMethod === 'LANKAQR' ||
      input.paymentMethod === 'COD'
        ? input.paymentMethod
        : 'CASH';
    preferredAccounts[methodKey] = input.paymentAccountId;
  }

  const saleAccountLegs = (
    splitLegs
      ? splitLegs.map((leg, index) => {
          const resolved = dynamicSplit[index] ?? null;
          return {
            method: leg.method,
            amount: leg.amount,
            accountId: resolved?.account.id ?? leg.accountId,
            ...(resolved
              ? {
                  paymentMethodOptionId: resolved.method.id,
                  paymentMethodName: resolved.method.name,
                }
              : {}),
          };
        })
      : buildSaleAccountLegs({
          paymentMethod: input.paymentMethod,
          totalAmount,
          ...(input.cardAmount !== undefined ? { cardAmount: input.cardAmount } : {}),
          ...(input.splitLegMethod !== undefined
            ? { splitLegMethod: input.splitLegMethod }
            : {}),
        }).map((leg) =>
          dynamicSingle
            ? {
                ...leg,
                accountId: dynamicSingle.account.id,
                paymentMethodOptionId: dynamicSingle.method.id,
                paymentMethodName: dynamicSingle.method.name,
              }
            : leg,
        )
  ).filter((leg) => leg.method !== 'COD');

  const updated = await prisma.$transaction(
    async (tx: TxClient) => {
      for (const line of existing.lines) {
        if (!line.variantId) continue;
        await adjustStockInTx(tx, tenantId, line.variantId, actorId, {
          quantityDelta: line.quantity,
          reason: 'SALE_RETURN',
          saleId,
        });
      }

      await reverseSaleAccounts(tx, tenantId, actorId, saleId, saleReference);
      await tx.payment.deleteMany({ where: { saleId } });

      for (const line of lineData) {
        await adjustStockInTx(tx, tenantId, line.variantId, actorId, {
          quantityDelta: -line.quantity,
          reason: 'SALE',
          saleId,
        });
      }

      await tx.saleLine.deleteMany({ where: { saleId } });
      const updatedSale = await tx.sale.update({
        where: { id: saleId },
        data: {
          ...(input.customerId !== undefined
            ? input.customerId
              ? { customer: { connect: { id: input.customerId } } }
              : { customer: { disconnect: true } }
            : {}),
          subtotal: subtotal.toNumber(),
          discountAmount: cartDiscount.toNumber(),
          taxAmount: totalTax.toNumber(),
          totalAmount: totalAmount.toNumber(),
          deliveryCharge: deliveryCharge.toNumber(),
          ...(input.saleDate
            ? {
                saleDate: preserveSellingTimestamp(
                  existing.saleDate ?? existing.createdAt,
                  input.saleDate,
                ),
              }
            : {}),
          paymentMethod: input.paymentMethod as PaymentMethod,
          ...(dynamicSingle
            ? {
                paymentMethodOption: { connect: { id: dynamicSingle.method.id } },
                paymentMethodNameSnapshot: dynamicSingle.method.name,
              }
            : {
                paymentMethodOption: { disconnect: true },
                paymentMethodNameSnapshot: null,
              }),
          appliedPromotions:
            serverPromotions === undefined
              ? Prisma.JsonNull
              : (serverPromotions as Prisma.InputJsonValue),
          changeGiven:
            cashTender.status === 'SETTLED' && cashTender.changeGiven.greaterThan(0)
              ? cashTender.changeGiven.toNumber()
              : null,
          lines: {
            create: lineData.map((line) => ({
              variantId: line.variantId,
              productNameSnapshot: line.productNameSnapshot,
              variantDescriptionSnapshot: line.variantDescriptionSnapshot,
              sku: line.sku,
              unitPrice: line.unitPrice.toNumber(),
              costPriceSnapshot: line.costPriceSnapshot.toNumber(),
              quantity: line.quantity,
              discountPercent: line.discountPercent.toNumber(),
              discountAmount: line.discountAmount.toNumber(),
              lineTotalBeforeDiscount: line.lineTotalBeforeDiscount.toNumber(),
              lineTotalAfterDiscount: line.lineTotalAfterDiscount.toNumber(),
              lineTax: line.lineTax.toNumber(),
            })),
          },
        },
        include: { lines: true, payments: true, customer: { select: { name: true } } },
      });

      for (const leg of tenderLegs) {
        await createPayment(
          {
            saleId,
            method: leg.method,
            amount: leg.amount,
            ...(leg.paymentMethodOptionId !== undefined
              ? { paymentMethodOptionId: leg.paymentMethodOptionId }
              : {}),
            ...(leg.paymentMethodNameSnapshot !== undefined
              ? { paymentMethodNameSnapshot: leg.paymentMethodNameSnapshot }
              : {}),
            ...(leg.accountId !== undefined ? { accountId: leg.accountId } : {}),
            ...(input.cardReferenceNumber !== undefined &&
            leg.method !== 'CASH' &&
            leg.method !== 'STORE_CREDIT'
              ? { cardReferenceNumber: input.cardReferenceNumber }
              : {}),
          },
          tx,
        );
      }

      if (saleAccountLegs.length > 0) {
        await postSaleToAccounts(
          tx,
          tenantId,
          actorId,
          saleId,
          saleReference,
          saleAccountLegs,
          preferredAccounts,
        );
      }

      if (existing.customerId) {
        await reverseSpendOnVoid(
          tenantId,
          existing.customerId,
          new Decimal(existing.totalAmount.toString()),
          saleId,
          tx,
        );
      }
      if (input.customerId) {
        await addToSpendTotal(tenantId, input.customerId, totalAmount, tx);
      }

      if (input.deliverToCustomer && input.deliveryAddress) {
        const codCollectableAmount = !hasCodTender
          ? undefined
          : splitUsesCod && splitLegs
            ? splitLegs
                .filter((leg) => leg.method === 'COD')
                .reduce((sum, leg) => sum.plus(new Decimal(leg.amount)), new Decimal(0))
            : totalAmount;
        const deliveryPayload = {
          saleId,
          customerId: input.customerId ?? null,
          address: input.deliveryAddress,
          goodsAmount: totalAmount.minus(deliveryCharge),
          shippingFee: deliveryCharge,
          paymentPending: hasCodTender,
          ...(codCollectableAmount !== undefined ? { codCollectableAmount } : {}),
          ...(input.deliveryWeightKg !== undefined
            ? { totalWeightKg: input.deliveryWeightKg }
            : {}),
          itemCount: roundQuantity(lineData.reduce((sum, line) => sum + line.quantity, 0)),
          lines: lineData.map((line, index) => ({
            variantId: line.variantId,
            productNameSnapshot: line.productNameSnapshot,
            sku: line.sku,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            lineTotal: Decimal.max(
              line.lineTotalAfterDiscount.minus(discountShares[index]!),
              0,
            ),
          })),
          notes: `Edited with sale ${saleReference}`,
        };
        if (delivery && delivery.status !== 'CANCELED') {
          await updateSaleDeliveryInTx(tx, tenantId, actorId, {
            ...deliveryPayload,
            deliveryId: delivery.id,
            addressId: delivery.addressId,
          });
        } else {
          await createSaleDeliveryInTx(tx, tenantId, actorId, deliveryPayload);
        }
      } else if (delivery && delivery.status !== 'CANCELED') {
        await cancelSaleDeliveryInTx(
          tx,
          tenantId,
          saleId,
          actorId,
          'Sale edited - delivery cancelled',
        );
      }

      if (input.customerId && input.deliverToCustomer && input.deliveryAddress) {
        await syncCustomerDeliveryProfile(
          tenantId,
          input.customerId,
          input.deliveryAddress,
          tx,
        );
      }

      await reconcileCommissionForSale({
        tenantId,
        saleId,
        voided: false,
        actorId,
        tx,
      });

      return updatedSale;
    },
    { maxWait: 10_000, timeout: 30_000 },
  );

  void createAuditLog({
    tenantId,
    actorId,
    actorRole: 'USER',
    entityType: 'Sale',
    entityId: saleId,
    action: AUDIT_ACTIONS.SALE_DETAILS_UPDATED,
    before: {
      customerId: existing.customerId,
      subtotal: existing.subtotal.toString(),
      discountAmount: existing.discountAmount.toString(),
      taxAmount: existing.taxAmount.toString(),
      deliveryCharge: existing.deliveryCharge.toString(),
      totalAmount: existing.totalAmount.toString(),
      paymentMethod: existing.paymentMethod,
    },
    after: {
      customerId: input.customerId ?? null,
      subtotal: subtotal.toString(),
      discountAmount: cartDiscount.toString(),
      taxAmount: totalTax.toString(),
      deliveryCharge: deliveryCharge.toString(),
      totalAmount: totalAmount.toString(),
      paymentMethod: input.paymentMethod,
      fullEdit: true,
    },
  }).catch(() => {});

  return updated;
}
