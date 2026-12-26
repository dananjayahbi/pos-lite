import type { DeliveryLabelTemplate } from '@/types/delivery-label';

/** Sample address used by the waybill preview and "print sample". */
export const SAMPLE_ADDRESS = {
  fullName: 'Sample Customer',
  phone: '077 123 4567',
  phone2: '071 987 6543',
  addressLine1: 'No. 12, Temple Road',
  addressLine2: 'Kandy',
  cityName: 'Kandy',
  districtName: 'Kandy',
};

/** Sample delivery values (satisfies the minimal label input shape). */
export const SAMPLE_DELIVERY = {
  orderRef: 'ORD-00001',
  codAmount: 2500,
  itemCount: 2,
  totalWeightKg: 1.5,
  lines: [{ productNameSnapshot: 'Herbal Soap', skuSnapshot: 'HB-01' }],
  waybill: 'TE-12345678',
  createdAt: '2026-07-20T10:15:00.000Z',
  dispatchedAt: '2026-07-21T08:30:00.000Z',
  deliveredAt: '2026-07-22T14:05:00.000Z',
  address: SAMPLE_ADDRESS,
};

/** Sample props fully assembled for direct use by `printSampleLabel`. */
export function buildSampleLabelProps(template: DeliveryLabelTemplate) {
  return {
    template,
    address: SAMPLE_ADDRESS,
    delivery: SAMPLE_DELIVERY,
    waybillId: SAMPLE_DELIVERY.waybill,
  };
}
