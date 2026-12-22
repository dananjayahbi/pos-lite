import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/services/order-ref.service', () => ({
  allocateOrderRef: vi.fn(async () => 'DEL-2026-000001'),
}));

vi.mock('@/lib/services/audit.service', () => ({
  AUDIT_ACTIONS: { DELIVERY_CREATED: 'DELIVERY_CREATED' },
  createAuditLogInTransaction: vi.fn(async () => undefined),
}));

import { createSaleDeliveryInTx } from '@/lib/services/sale-delivery.service';

function makeTx() {
  const shippingAddressCreate = vi.fn(async () => ({ id: 'addr-1' }));
  const deliveryCreate = vi.fn(async () => ({ id: 'del-1' }));
  const tx = {
    delivery: {
      findFirst: vi.fn(async () => null),
      create: deliveryCreate,
      update: vi.fn(async () => ({ id: 'del-1' })),
    },
    shippingAddress: { create: shippingAddressCreate },
    deliveryLine: { createMany: vi.fn(async () => ({ count: 0 })) },
    deliveryEvent: { create: vi.fn(async () => ({ id: 'evt-1' })) },
  };
  return { tx, shippingAddressCreate, deliveryCreate };
}

const baseInput = {
  saleId: 'sale-1',
  customerId: 'cust-1',
  goodsAmount: 1000,
  shippingFee: 250,
  itemCount: 1,
  lines: [],
  notes: 'Created with sale',
};

describe('createSaleDeliveryInTx - courier phone fields', () => {
  it('copies phone2 from the sale delivery address into ShippingAddress', async () => {
    const { tx, shippingAddressCreate } = makeTx();

    const result = await createSaleDeliveryInTx(tx as never, 'tenant-1', 'user-1', {
      ...baseInput,
      address: {
        fullName: 'Nimal Perera',
        phone: '+94771234567',
        phone2: '+94712345678',
        addressLine1: 'No 1, Main Street',
        cityName: 'Colombo',
      },
    });

    expect(result).toEqual({ id: 'del-1', orderRef: 'DEL-2026-000001' });
    expect(shippingAddressCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        phone: '+94771234567',
        phone2: '+94712345678',
      }),
    });
  });

  it('stores null when optional phone2 is omitted or blank', async () => {
    for (const phone2 of [undefined, '', '   ']) {
      const { tx, shippingAddressCreate } = makeTx();

      await createSaleDeliveryInTx(tx as never, 'tenant-1', 'user-1', {
        ...baseInput,
        address: {
          fullName: 'Nimal Perera',
          phone: '+94771234567',
          phone2,
          addressLine1: 'No 1, Main Street',
          cityName: 'Colombo',
        },
      });

      expect(shippingAddressCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ phone2: null }),
      });
    }
  });
});

describe('createSaleDeliveryInTx - COD payment status', () => {
  const address = {
    fullName: 'Nimal Perera',
    phone: '0771234567',
    addressLine1: 'No 1, Main Street',
    cityName: 'Colombo',
  };

  it('creates a COD delivery as PENDING so the courier collects on delivery', async () => {
    const { tx, deliveryCreate } = makeTx();

    await createSaleDeliveryInTx(tx as never, 'tenant-1', 'user-1', {
      ...baseInput,
      address,
      paymentPending: true,
      codCollectableAmount: 2000,
    });

    expect(deliveryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        codAmount: '1000.00',
        codCollectableAmount: '2000.00',
        shippingFee: '250.00',
        status: 'PENDING_DISPATCH',
      }),
    });
  });

  it('keeps a prepaid delivery PAID so the courier collects nothing', async () => {
    const { tx, deliveryCreate } = makeTx();

    await createSaleDeliveryInTx(tx as never, 'tenant-1', 'user-1', {
      ...baseInput,
      address,
    });

    expect(deliveryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        paymentMethod: 'COD',
        paymentStatus: 'PAID',
        codAmount: '1000.00',
        codCollectableAmount: null,
        shippingFee: '250.00',
      }),
    });
  });
});
