/**
 * Customer-facing transactional templates for order and sale notifications.
 *
 * Pure functions only (no environment access) so the wording can be unit
 * tested. Callers pass already-formatted money and item summaries.
 */

import { escapeHtml } from '@/lib/utils/escape-html';
import {
  NOTIFICATION_EVENT_META,
  type NotificationEventKey,
} from '@/lib/notifications/outbound-settings.core';

export interface OrderNotificationTemplateData {
  tenantName: string;
  event: NotificationEventKey;
  orderRef: string;
  customerName: string;
  /** Formatted money, e.g. `Rs. 4,250.00`. */
  total: string;
  /** Short one-line item summary. */
  itemsSummary: string;
  /** Public tracking page, when the order came from the storefront. */
  trackingUrl: string | null;
}

export interface SaleNotificationTemplateData {
  tenantName: string;
  saleRef: string;
  customerName: string;
  total: string;
  itemsSummary: string;
}

export interface ComposedNotification {
  subject: string;
  html: string;
  text: string;
  sms: string;
}

const ORDER_STATUS_MESSAGE: Record<NotificationEventKey, string> = {
  ORDER_PLACED:
    'Thank you for your order. We have received it and will prepare it for delivery.',
  SALE_COMPLETED: 'Thank you for shopping with us.',
  ORDER_DISPATCHED: 'Your order has been handed over to the courier and is on its way.',
  ORDER_IN_TRANSIT: 'Your order is in transit to your delivery address.',
  ORDER_OUT_FOR_DELIVERY: 'Your order is out for delivery today. Please keep your phone nearby.',
  ORDER_DELIVERED: 'Your order has been delivered. Thank you for shopping with us!',
  ORDER_FAILED:
    'We could not complete the delivery of your order. Our team will contact you to arrange another attempt.',
  ORDER_RETURNED: 'Your order has been returned to us. Our team will contact you shortly.',
  ORDER_CANCELED: 'Your order has been cancelled. If this was unexpected, please contact us.',
};

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function emailShell(input: {
  tenantName: string;
  heading: string;
  intro: string;
  rows: Array<{ label: string; value: string }>;
  trackingUrl: string | null;
}): string {
  const rows = input.rows
    .map(
      (row) => `
        <tr>
          <td style="padding:8px 0;color:#6b6b6b;font-size:13px;width:38%;vertical-align:top;">${escapeHtml(row.label)}</td>
          <td style="padding:8px 0;color:#3A2D28;font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(row.value)}</td>
        </tr>`,
    )
    .join('');

  const trackingButton = input.trackingUrl
    ? `
          <tr>
            <td align="center" style="padding:8px 32px 32px;">
              <a href="${escapeHtml(input.trackingUrl)}" target="_blank" style="display:inline-block;background-color:#A48374;color:#ffffff;text-decoration:none;padding:13px 30px;border-radius:6px;font-size:14px;font-weight:600;">
                Track your order
              </a>
            </td>
          </tr>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.heading)} - ${escapeHtml(input.tenantName)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f1ec;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f1ec;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="background-color:#3A2D28;padding:24px 32px;">
              <h1 style="margin:0;color:#ffffff;font-size:21px;font-weight:700;">${escapeHtml(input.tenantName)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 4px;">
              <h2 style="margin:0;color:#3A2D28;font-size:20px;font-weight:700;">${escapeHtml(input.heading)}</h2>
              <p style="margin:10px 0 0;color:#4b4b4b;font-size:14px;line-height:1.6;">${escapeHtml(input.intro)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 32px 20px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                ${rows}
              </table>
            </td>
          </tr>
          ${trackingButton}
          <tr>
            <td style="background-color:#EBE3DB;padding:20px 32px;">
              <p style="margin:0;color:#6b6b6b;font-size:12px;text-align:center;">
                This message was sent by ${escapeHtml(input.tenantName)} because you placed an order with us.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function composeOrderNotification(
  data: OrderNotificationTemplateData,
): ComposedNotification {
  const label = NOTIFICATION_EVENT_META[data.event].label;
  const message = ORDER_STATUS_MESSAGE[data.event];
  const subject = `${data.tenantName}: ${data.orderRef} – ${label}`;
  const name = data.customerName.trim() || 'there';
  const intro = `Hi ${name}, ${message.charAt(0).toLowerCase()}${message.slice(1)}`;

  const html = emailShell({
    tenantName: data.tenantName,
    heading: `Order ${data.orderRef}: ${label}`,
    intro,
    trackingUrl: data.trackingUrl,
    rows: [
      { label: 'Order', value: data.orderRef },
      { label: 'Status', value: label },
      { label: 'Items', value: data.itemsSummary },
      { label: 'Total', value: data.total },
    ],
  });

  const text = [
    `Hi ${name},`,
    '',
    message,
    '',
    `Order: ${data.orderRef}`,
    `Status: ${label}`,
    `Items: ${data.itemsSummary}`,
    `Total: ${data.total}`,
    ...(data.trackingUrl ? ['', `Track your order: ${data.trackingUrl}`] : []),
    '',
    data.tenantName,
  ].join('\n');

  let sms: string;
  switch (data.event) {
    case 'ORDER_PLACED':
      sms = `${data.tenantName}: Order ${data.orderRef} received. Total ${data.total}. We'll update you as it ships.`;
      break;
    case 'ORDER_DELIVERED':
      sms = `${data.tenantName}: Order ${data.orderRef} delivered. Thank you for your order!`;
      break;
    case 'ORDER_FAILED':
      sms = `${data.tenantName}: Delivery of order ${data.orderRef} failed. Our team will contact you to arrange another attempt.`;
      break;
    case 'ORDER_CANCELED':
      sms = `${data.tenantName}: Order ${data.orderRef} has been cancelled. Contact us if this was unexpected.`;
      break;
    default:
      sms = `${data.tenantName}: Order ${data.orderRef} is now ${label.toLowerCase()}.${data.trackingUrl ? ` Track: ${data.trackingUrl}` : ''}`;
      break;
  }

  return {
    subject,
    html,
    text,
    sms: truncate(sms, 480),
  };
}

export function composeSaleNotification(
  data: SaleNotificationTemplateData,
): ComposedNotification {
  const label = 'Purchase complete';
  const subject = `${data.tenantName}: Receipt ${data.saleRef}`;
  const name = data.customerName.trim() || 'there';

  const html = emailShell({
    tenantName: data.tenantName,
    heading: `Thank you for your purchase`,
    intro: `Hi ${name}, your purchase is complete. Here is a summary for your records.`,
    trackingUrl: null,
    rows: [
      { label: 'Reference', value: data.saleRef },
      { label: 'Items', value: data.itemsSummary },
      { label: 'Total', value: data.total },
      { label: 'Status', value: label },
    ],
  });

  const text = [
    `Hi ${name},`,
    '',
    'Thank you for your purchase. Your sale is complete.',
    '',
    `Reference: ${data.saleRef}`,
    `Items: ${data.itemsSummary}`,
    `Total: ${data.total}`,
    '',
    data.tenantName,
  ].join('\n');

  return {
    subject,
    html,
    text,
    sms: truncate(
      `${data.tenantName}: Thank you! Sale ${data.saleRef} completed. Total ${data.total}.`,
      480,
    ),
  };
}
