import { describe, expect, it } from 'vitest';
import {
  composeOrderNotification,
  composeSaleNotification,
} from '@/lib/notifications/notification-templates';

const orderData = {
  tenantName: 'Ruhunu Wedagedara',
  orderRef: 'ORD-2026-000123',
  customerName: 'Nimal',
  total: 'Rs. 4,250.00',
  itemsSummary: '2× Herbal Oil, 1× Face Wash',
  trackingUrl: 'https://shop.example.com/acme/track?ref=ORD-2026-000123',
};

describe('composeOrderNotification', () => {
  it('renders the placed order with its reference, total and tracking link', () => {
    const mail = composeOrderNotification({ ...orderData, event: 'ORDER_PLACED' });

    expect(mail.subject).toContain('ORD-2026-000123');
    expect(mail.subject).toContain('Order placed');
    expect(mail.html).toContain('ORD-2026-000123');
    expect(mail.html).toContain('Rs. 4,250.00');
    expect(mail.html).toContain('Track your order');
    expect(mail.text).toContain('Track your order: https://shop.example.com');
    expect(mail.sms).toContain('Order ORD-2026-000123 received');
  });

  it('uses the delivered wording for the completion SMS', () => {
    const mail = composeOrderNotification({ ...orderData, event: 'ORDER_DELIVERED' });
    expect(mail.sms).toContain('delivered');
    expect(mail.html).toContain('delivered');
  });

  it('escapes tenant-controlled text in the HTML sink', () => {
    const mail = composeOrderNotification({
      ...orderData,
      tenantName: '<script>alert(1)</script>',
      event: 'ORDER_DELIVERED',
    });

    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });

  it('omits the tracking button for ERP-only deliveries', () => {
    const mail = composeOrderNotification({
      ...orderData,
      trackingUrl: null,
      event: 'ORDER_DISPATCHED',
    });
    expect(mail.html).not.toContain('Track your order');
  });
});

describe('composeSaleNotification', () => {
  it('renders a receipt summary', () => {
    const mail = composeSaleNotification({
      tenantName: 'Ruhunu Wedagedara',
      saleRef: 'ABCD1234',
      customerName: 'Nimal',
      total: 'Rs. 1,500.00',
      itemsSummary: '1× Herbal Tea',
    });

    expect(mail.subject).toContain('ABCD1234');
    expect(mail.html).toContain('ABCD1234');
    expect(mail.text).toContain('Thank you for your purchase');
    expect(mail.sms).toContain('Sale ABCD1234 completed');
  });
});
