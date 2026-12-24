import 'server-only';

import Decimal from 'decimal.js';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { allocateCartDiscountShares } from '@/lib/services/saleDiscount.core';
import {
  clampPromotionDiscounts,
  reconcileSaleDiscount,
} from '@/lib/services/saleDiscountValidation.core';
import { evaluatePromotions } from '@/lib/services/promotion.service';
import { resolveActiveTaxRates } from '@/lib/settings/taxSettingsChange.core';
import { resolveTaxRate } from '@/lib/pricing/taxRules.core';
import type { TaxRule } from '@/generated/prisma/client';
import type { QuoteSaleInput } from '@/lib/validators/sale.validators';

export interface SaleQuotePromotion {
  promotionId: string;
  label: string;
  discountAmount: string;
  promotionType: string;
}

export interface SaleQuoteResult {
  subtotal: number;
  manualDiscount: number;
  promotionDiscount: number;
  discountAmount: number;
  appliedPromotions: SaleQuotePromotion[];
  taxAmount: number;
  taxRatesApplied: number[];
  deliveryCharge: number;
  total: number;
}

/**
 * Price a cart exactly like `createSale` does for the line totals, automatic
 * promotions, manual cart discount, tax and delivery charge. Writes nothing.
 */
export async function quoteSalePricing(
  tenantId: string,
  input: QuoteSaleInput,
): Promise<SaleQuoteResult> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', 'Tenant not found');

  const { vatRate, ssclRate } = resolveActiveTaxRates(tenant.settings);

  const lineData: Array<{
    variantId: string;
    unitPrice: Decimal;
    quantity: number;
    discountPercent: Decimal;
    lineTotalBeforeDiscount: Decimal;
    lineTotalAfterDiscount: Decimal;
    lineTax: Decimal;
    taxRule: TaxRule;
    manualDiscount: Decimal;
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

    const unitPrice = new Decimal(variant.retailPrice.toString());
    const quantity = new Decimal(line.quantity);
    const discountPercent = new Decimal(line.discountPercent);

    const lineTotalBeforeDiscount = unitPrice
      .mul(quantity)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const manualDiscount = lineTotalBeforeDiscount
      .mul(discountPercent)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const lineTotalAfterDiscount = lineTotalBeforeDiscount
      .minus(manualDiscount)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    lineData.push({
      variantId: variant.id,
      unitPrice,
      quantity: line.quantity,
      discountPercent,
      lineTotalBeforeDiscount,
      lineTotalAfterDiscount,
      lineTax: new Decimal(0),
      taxRule: variant.product.taxRule,
      manualDiscount: discountPercent.greaterThan(0)
        ? lineTotalBeforeDiscount
            .mul(discountPercent)
            .div(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : new Decimal(0),
    });
  }

  const subtotal = lineData
    .reduce((sum, line) => sum.plus(line.lineTotalAfterDiscount), new Decimal(0))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const cartLines = lineData.map((line) => ({
    variantId: line.variantId,
    quantity: line.quantity,
    unitPrice: line.unitPrice.toString(),
    ...(line.manualDiscount.greaterThan(0)
      ? { manualDiscountAmount: line.manualDiscount.toString() }
      : {}),
  }));

  const evaluation = await evaluatePromotions(
    tenantId,
    cartLines,
    input.customerId,
    input.promoCode?.trim() || undefined,
  );

  const manualDiscountInput = input.manualCartDiscountAmount ?? input.cartDiscountAmount;
  const reconciled = reconcileSaleDiscount({
    subtotal,
    submittedDiscount: new Decimal(0),
    clientPromoTotal: evaluation.totalDiscountAmount,
    serverPromoTotal: evaluation.totalDiscountAmount,
    manualDiscount: manualDiscountInput,
  });

  const appliedPromotions = clampPromotionDiscounts(
    evaluation.appliedDiscounts,
    reconciled.appliedPromotionTotal,
  );

  const discountShares = allocateCartDiscountShares(
    lineData.map((line) => line.lineTotalAfterDiscount),
    reconciled.cartDiscount,
  );

  const ratesApplied = new Set<number>();
  lineData.forEach((line, index) => {
    const taxableLine = Decimal.max(
      line.lineTotalAfterDiscount.minus(discountShares[index]!),
      0,
    );
    const rate = resolveTaxRate(line.taxRule, { vatRate, ssclRate });
    if (rate.greaterThan(0)) ratesApplied.add(rate.times(100).toNumber());
    line.lineTax = taxableLine.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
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
      .minus(reconciled.cartDiscount)
      .plus(totalTax)
      .plus(deliveryCharge),
    0,
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    subtotal: subtotal.toNumber(),
    manualDiscount: reconciled.manualDiscount.toNumber(),
    promotionDiscount: reconciled.appliedPromotionTotal.toNumber(),
    discountAmount: reconciled.cartDiscount.toNumber(),
    appliedPromotions: appliedPromotions.map((promotion) => ({
      promotionId: promotion.promotionId,
      label: promotion.label,
      discountAmount: promotion.discountAmount,
      promotionType: promotion.promotionType,
    })),
    taxAmount: totalTax.toNumber(),
    taxRatesApplied: [...ratesApplied],
    deliveryCharge: deliveryCharge.toNumber(),
    total: totalAmount.toNumber(),
  };
}
