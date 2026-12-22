import { describe, it, expect } from 'vitest';
import { CreateSaleSchema } from '@/lib/validators/sale.validators';

const baseLine = [{ variantId: 'v1', quantity: 1, discountPercent: 0 }];

describe('CreateSaleSchema - mandatory customer (doc 32)', () => {
  it('accepts a sale with a linked customerId', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a sale without a customerId', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('customerId'))).toBe(true);
    }
  });

  it('accepts an explicit guest (walk-in) sale with no customerId', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      isGuestSale: true,
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a guest sale that tries to redeem store credit', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      isGuestSale: true,
      appliedStoreCredit: '25',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('appliedStoreCredit'))).toBe(true);
    }
  });

  it('accepts an optional deliveryCharge and an explicit saleDate', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 300,
      customerId: 'cust-1',
      deliveryCharge: 250,
      saleDate: '2026-01-15T12:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.deliveryCharge).toBe(250);
      expect(parsed.data.saleDate).toBeInstanceOf(Date);
    }
  });

  it('defaults deliveryCharge to 0 so POS totals are unchanged', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.deliveryCharge).toBe(0);
  });

  it('rejects a negative deliveryCharge', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
      deliveryCharge: -5,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a saleDate far in the future', () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
      saleDate: future,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('saleDate'))).toBe(true);
    }
  });

  it('rejects an absurdly old saleDate', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
      saleDate: '1900-01-01T00:00:00.000Z',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unparseable saleDate', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
      saleDate: 'not-a-date',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts a management sale without a shiftId', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a shiftless management sale without a customerId', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts LANKAQR as a payment method', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'LANKAQR',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a SPLIT payment with a LankaQR leg', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'SPLIT',
      cardAmount: 40,
      cashReceived: 100,
      splitLegMethod: 'LANKAQR',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a SPLIT payment with a Card leg', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'SPLIT',
      cardAmount: 40,
      cashReceived: 100,
      splitLegMethod: 'CARD',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('CreateSaleSchema - store credit tender (ARGUS #61)', () => {
  it('accepts a sale fully settled by store credit', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'STORE_CREDIT',
      appliedStoreCredit: '100.00',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('requires a linked customer', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'STORE_CREDIT',
      appliedStoreCredit: '100.00',
      isGuestSale: true,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('customerId'))).toBe(true);
    }
  });

  it('requires a positive credit amount', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'STORE_CREDIT',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('appliedStoreCredit'))).toBe(true);
    }
  });

  it('still allows a partial credit with a cash tender for the rest', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      appliedStoreCredit: '25.00',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('CreateSaleSchema - exchange credit (ARGUS #93)', () => {
  it('accepts an exchange sale linked to a return', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'EXCHANGE_CREDIT',
      linkedReturnId: 'ret-1',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('requires linkedReturnId when EXCHANGE_CREDIT is the tender', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'EXCHANGE_CREDIT',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('paymentMethod'))).toBe(true);
    }
  });

  it('accepts a linked return alongside a cash tender for the remainder', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'CASH',
      cashReceived: 100,
      linkedReturnId: 'ret-1',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('CreateSaleSchema - zero-value reason (docs 33 & 34)', () => {
  it('accepts a zero-value sale with NONE payment and a BANK_PAYMENT reason', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'BANK_PAYMENT',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a zero-value sale with a COMPLIMENTARY_GIFT reason', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'COMPLIMENTARY_GIFT',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a PRODUCT_REPLACEMENT sale without a linked order reference', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'PRODUCT_REPLACEMENT',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('zeroValueLinkedOrderRef'))).toBe(
        true,
      );
    }
  });

  it('accepts a PRODUCT_REPLACEMENT sale with a linked order reference and defective barcode', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'PRODUCT_REPLACEMENT',
      zeroValueLinkedOrderRef: 'cm-abc123',
      defectiveBarcode: '931234567890',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(true);
  });

  // M14-04 (req 3.11 / D14): PRODUCT_REPLACEMENT now needs BOTH the order ref
  // and the defective item barcode.
  it('rejects a PRODUCT_REPLACEMENT sale without a defective barcode', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'PRODUCT_REPLACEMENT',
      zeroValueLinkedOrderRef: 'cm-abc123',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('defectiveBarcode'))).toBe(true);
    }
  });

  // M14-01 (BUG-44): NONE is not a client-selectable tender without a reason.
  it('rejects a NONE payment with no zeroValueReason', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('paymentMethod'))).toBe(true);
    }
  });

  it('rejects an unknown zeroValueReason value', () => {
    const parsed = CreateSaleSchema.safeParse({
      shiftId: 'shift-1',
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'NONE',
      zeroValueReason: 'NOT_A_REASON',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a COD sale without deliverToCustomer', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'COD',
      customerId: 'cust-1',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('deliverToCustomer'))).toBe(true);
    }
  });

  it('accepts a COD sale with deliverToCustomer and a valid address', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'COD',
      customerId: 'cust-1',
      deliverToCustomer: true,
      deliveryAddress: {
        fullName: 'Nimal Perera',
        phone: '0771234567',
        addressLine1: 'No 1, Main Street',
        cityName: 'Colombo',
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts Bank Transfer + COD split with delivery enabled', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'SPLIT',
      customerId: 'cust-1',
      deliverToCustomer: true,
      deliveryAddress: {
        fullName: 'Nimal Perera',
        phone: '0771234567',
        addressLine1: 'No 1, Main Street',
        cityName: 'Colombo',
      },
      splitLegs: [
        { accountId: 'bank-1', method: 'BANK_TRANSFER', amount: 1500 },
        { accountId: 'courier-1', method: 'COD', amount: 2000 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a COD split without deliverToCustomer', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'SPLIT',
      customerId: 'cust-1',
      splitLegs: [
        { accountId: 'bank-1', method: 'BANK_TRANSFER', amount: 1500 },
        { accountId: 'courier-1', method: 'COD', amount: 2000 },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('deliverToCustomer'))).toBe(true);
    }
  });

  it('rejects more than one COD leg in a split', () => {
    const parsed = CreateSaleSchema.safeParse({
      lines: baseLine,
      cartDiscountAmount: 0,
      paymentMethod: 'SPLIT',
      customerId: 'cust-1',
      deliverToCustomer: true,
      deliveryAddress: {
        fullName: 'Nimal Perera',
        phone: '0771234567',
        addressLine1: 'No 1, Main Street',
        cityName: 'Colombo',
      },
      splitLegs: [
        { accountId: 'courier-1', method: 'COD', amount: 1500 },
        { accountId: 'courier-2', method: 'COD', amount: 2000 },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('splitLegs'))).toBe(true);
    }
  });
});

describe('CreateSaleSchema - deliver to customer phone validation', () => {
  const baseDeliverySale = {
    lines: baseLine,
    cartDiscountAmount: 0,
    paymentMethod: 'CASH',
    cashReceived: 100,
    customerId: 'cust-1',
    deliverToCustomer: true,
    deliveryAddress: {
      fullName: 'Nimal Perera',
      phone: '0771234567',
      addressLine1: 'No 1, Main Street',
      cityName: 'Colombo',
    },
  };

  it('accepts a local phone and keeps optional phone2 empty', () => {
    const parsed = CreateSaleSchema.safeParse(baseDeliverySale);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.deliveryAddress?.phone).toBe('+94771234567');
      expect(parsed.data.deliveryAddress?.phone2).toBeUndefined();
    }
  });

  it('accepts +94 / separated phone formats and normalizes both numbers', () => {
    const parsed = CreateSaleSchema.safeParse({
      ...baseDeliverySale,
      deliveryAddress: {
        ...baseDeliverySale.deliveryAddress,
        phone: '+94 77 123 4567',
        phone2: '071-234-5678',
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.deliveryAddress?.phone).toBe('+94771234567');
      expect(parsed.data.deliveryAddress?.phone2).toBe('+94712345678');
    }
  });

  it('accepts an empty optional phone2', () => {
    const parsed = CreateSaleSchema.safeParse({
      ...baseDeliverySale,
      deliveryAddress: { ...baseDeliverySale.deliveryAddress, phone2: '' },
    });
    expect(parsed.success).toBe(true);
  });

  it.each(['07712345', 'not-a-phone', '07712345678', '+9477123456'])(
    'rejects invalid primary phone %s',
    (phone) => {
      const parsed = CreateSaleSchema.safeParse({
        ...baseDeliverySale,
        deliveryAddress: { ...baseDeliverySale.deliveryAddress, phone },
      });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.some((i) => i.path.includes('phone'))).toBe(true);
      }
    },
  );

  it.each(['07712345', 'not-a-phone', '07712345678', '+9477123456'])(
    'rejects invalid optional phone2 %s',
    (phone2) => {
      const parsed = CreateSaleSchema.safeParse({
        ...baseDeliverySale,
        deliveryAddress: { ...baseDeliverySale.deliveryAddress, phone2 },
      });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.some((i) => i.path.includes('phone2'))).toBe(true);
      }
    },
  );
});
