import { beforeEach, describe, expect, it, vi } from 'vitest';

const { transExpressRequestMock } = vi.hoisted(() => ({
  transExpressRequestMock: vi.fn(),
}));

vi.mock('@/lib/courier/trans-express/client', () => ({
  transExpressRequest: transExpressRequestMock,
}));

import { transExpressUploadSingle } from '@/lib/courier/trans-express/orders';

const payload = {
  orderNo: 'DEL-2026-000044',
  customerName: 'QA Flow',
  address: 'No. 12, Test Street',
  phone: '+94771234567',
  cod: 1250,
  cityId: 866,
  districtId: 5,
  description: '1 parcel(s)',
};

describe('transExpressUploadSingle', () => {
  beforeEach(() => {
    transExpressRequestMock.mockReset();
  });

  it('reads the live production response shape where orders is an object', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: true,
      data: {
        success: 'Record successfully added',
        orders: {
          id: 23390222,
          waybill_id: 'BEE31987',
          order_no: 'DEL-2026-000044',
        },
      },
    });

    const result = await transExpressUploadSingle('PRODUCTION', 'token', {
      waybillMode: 'AUTO',
      payload,
    });

    expect(result).toEqual({
      ok: true,
      data: expect.objectContaining({
        waybillId: 'BEE31987',
        courierOrderId: '23390222',
      }),
    });
    expect(transExpressRequestMock).toHaveBeenCalledWith(
      'PRODUCTION',
      '/orders/upload/single-auto',
      expect.objectContaining({ method: 'POST', token: 'token' }),
    );
  });

  it('also accepts the singular order response shape', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: true,
      data: { order: { id: '99', waybill_id: 'BEE00099' } },
    });

    const result = await transExpressUploadSingle('PRODUCTION', 'token', {
      waybillMode: 'AUTO',
      payload,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.waybillId).toBe('BEE00099');
      expect(result.data.courierOrderId).toBe('99');
    }
  });

  it('accepts an array of uploaded orders', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: true,
      data: { orders: [{ id: 7, waybill_id: 'BEE00007' }] },
    });

    const result = await transExpressUploadSingle('PRODUCTION', 'token', {
      waybillMode: 'AUTO',
      payload,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.waybillId).toBe('BEE00007');
  });

  it('still fails clearly when no waybill id is returned', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: true,
      data: { success: false, message: 'validation failed' },
    });

    const result = await transExpressUploadSingle('PRODUCTION', 'token', {
      waybillMode: 'AUTO',
      payload,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('no waybill id');
    }
  });

  it('uses the without-city endpoint when only city text is available', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: true,
      data: { orders: { waybill_id: 'BEE00001' } },
    });

    await transExpressUploadSingle('PRODUCTION', 'token', {
      waybillMode: 'AUTO',
      payload: { ...payload, cityId: undefined, cityText: 'Colombo' },
    });

    expect(transExpressRequestMock).toHaveBeenCalledWith(
      'PRODUCTION',
      '/orders/upload/single-auto-without-city',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
