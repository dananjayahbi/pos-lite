import 'server-only';

import { prisma } from '@/lib/prisma';
import { collectableCodAmount } from '@/lib/delivery/cod';
import { escapeHtml } from '@/lib/utils/escape-html';
import { getWebsiteBaseUrl } from '@/lib/utils/url';
import { sendEmail, type EmailProviderConfig } from '@/lib/services/email.service';
import { decryptNotificationSecret } from '@/lib/notifications/secrets.core';
import { sendTextLkSms } from '@/lib/notifications/textlk';
import {
  composeOrderNotification,
  composeSaleNotification,
} from '@/lib/notifications/notification-templates';
import {
  isNotificationEventEnabled,
  notificationEventForDeliveryStatus,
  parseNotificationSettings,
  type OutboundNotificationSettings,
} from '@/lib/notifications/outbound-settings.core';

/**
 * Customer-facing transactional notifications.
 *
 * Order and sale events are business facts that already committed; a provider
 * outage or a bad phone number must never roll them back or throw into the
 * caller. Every entry point therefore returns quietly and logs failures.
 *
 * Recipient resolution favours the linked `Customer` card and falls back to the
 * delivery's shipping address, because website orders have no customer row -
 * the checkout captures name/phone/email on the address snapshot.
 */

interface NotificationTenant {
  id: string;
  name: string;
  slug: string;
  settings: unknown;
}

interface ResolvedRecipient {
  name: string;
  email: string | null;
  phone: string | null;
}

function formatMoney(value: unknown): string {
  const parsed = Number(value ?? 0);
  const safe = Number.isFinite(parsed) ? parsed : 0;
  return `Rs. ${safe.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function safeDecryptSecret(value: string): string {
  if (!value) return '';
  try {
    return decryptNotificationSecret(value);
  } catch (error) {
    // A rotated encryption key must not take notifications down permanently:
    // treat the unreadable value as absent and fall back to env credentials.
    console.warn('[notifications] Saved provider key could not be decrypted:', error);
    return '';
  }
}

function resolveEmailProvider(
  tenantName: string,
  settings: OutboundNotificationSettings,
): EmailProviderConfig | null {
  const storedKey = safeDecryptSecret(settings.email.apiKey);
  const apiKey = storedKey || process.env.RESEND_API_KEY || '';
  if (!apiKey) return null;

  const fromAddress =
    settings.email.fromAddress ||
    process.env.EMAIL_FROM_ADDRESS ||
    'noreply@ruhunuwedagedara.lk';
  const fromName = settings.email.fromName || tenantName;
  const from = fromName ? `${fromName} <${fromAddress}>` : fromAddress;

  return {
    apiKey,
    from,
    ...(settings.email.replyTo ? { replyTo: settings.email.replyTo } : {}),
  };
}

function resolveSmsConfig(settings: OutboundNotificationSettings) {
  const storedKey = safeDecryptSecret(settings.sms.apiKey);
  const apiKey =
    storedKey || process.env.TEXTLK_API_KEY || process.env.SMS_API_KEY || '';
  const senderId =
    settings.sms.senderId ||
    process.env.TEXTLK_SENDER_ID ||
    process.env.SMS_SENDER_ID ||
    '';
  if (!apiKey || !senderId) return null;
  return { apiKey, senderId };
}

async function loadTenant(tenantId: string): Promise<NotificationTenant | null> {
  return prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, slug: true, settings: true },
  });
}

async function loadDeliveryRecipient(tenantId: string, deliveryId: string) {
  return prisma.delivery.findFirst({
    where: { id: deliveryId, tenantId, deletedAt: null },
    select: {
      id: true,
      orderRef: true,
      source: true,
      itemCount: true,
      codAmount: true,
      codCollectableAmount: true,
      shippingFee: true,
      paymentMethod: true,
      paymentStatus: true,
      customer: { select: { name: true, email: true, phone: true } },
      address: {
        select: {
          fullName: true,
          email: true,
          phone: true,
          phone2: true,
        },
      },
      lines: {
        select: { productNameSnapshot: true, quantity: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
}

function deliveryRecipient(
  delivery: NonNullable<Awaited<ReturnType<typeof loadDeliveryRecipient>>>,
): ResolvedRecipient {
  return {
    name: delivery.customer?.name || delivery.address?.fullName || 'Customer',
    email: delivery.customer?.email?.trim() || delivery.address?.email?.trim() || null,
    phone:
      delivery.customer?.phone?.trim() ||
      delivery.address?.phone?.trim() ||
      delivery.address?.phone2?.trim() ||
      null,
  };
}

function deliveryItemsSummary(
  delivery: NonNullable<Awaited<ReturnType<typeof loadDeliveryRecipient>>>,
): string {
  if (delivery.lines.length > 0) {
    const summary = delivery.lines
      .map((line) => `${line.quantity}× ${line.productNameSnapshot}`)
      .join(', ');
    return truncate(summary, 220);
  }
  return `${delivery.itemCount} item${delivery.itemCount === 1 ? '' : 's'}`;
}

function trackingUrlFor(
  tenant: NotificationTenant,
  delivery: { source: string; orderRef: string },
): string | null {
  if (delivery.source !== 'WEBSITE_CHECKOUT') return null;
  const base = getWebsiteBaseUrl().replace(/\/+$/, '');
  return `${base}/${encodeURIComponent(tenant.slug)}/track?ref=${encodeURIComponent(delivery.orderRef)}`;
}

/**
 * Notify the customer after a delivery/order status change. `status` should be
 * the new status; the mapper drops internal-only steps (PENDING_DISPATCH/HOLD).
 *
 * Best-effort: never throws.
 */
export async function sendOrderStatusNotification(
  tenantId: string,
  deliveryId: string,
  status: string,
): Promise<void> {
  try {
    const event = notificationEventForDeliveryStatus(status);
    if (!event) return;

    const tenant = await loadTenant(tenantId);
    if (!tenant) return;

    const settings = parseNotificationSettings(
      (tenant.settings as { notifications?: unknown } | null)?.notifications,
    );
    const emailEnabled = isNotificationEventEnabled(settings, event, 'email');
    const smsEnabled = isNotificationEventEnabled(settings, event, 'sms');
    if (!emailEnabled && !smsEnabled) return;

    const delivery = await loadDeliveryRecipient(tenantId, deliveryId);
    if (!delivery) return;

    const recipient = deliveryRecipient(delivery);
    if (!recipient.email && !recipient.phone) return;

    const total = formatMoney(collectableCodAmount(delivery).toNumber());
    const composed = composeOrderNotification({
      tenantName: tenant.name,
      event,
      orderRef: delivery.orderRef,
      customerName: recipient.name,
      total,
      itemsSummary: deliveryItemsSummary(delivery),
      trackingUrl: trackingUrlFor(tenant, delivery),
    });

    if (emailEnabled && recipient.email) {
      const provider = resolveEmailProvider(tenant.name, settings);
      if (provider) {
        const result = await sendEmail(recipient.email, composed.subject, composed.html, {
          text: composed.text,
          provider,
        });
        if (!result.delivered) {
          console.warn(
            `[notifications] Order ${delivery.orderRef}: email ${result.reason ?? 'failed'}`,
          );
        }
      }
    }

    if (smsEnabled && recipient.phone) {
      const config = resolveSmsConfig(settings);
      const result = await sendTextLkSms(config, recipient.phone, composed.sms);
      if (!result.sent) {
        console.warn(
          `[notifications] Order ${delivery.orderRef}: SMS ${result.code ?? ''} ${result.error ?? ''}`,
        );
      }
    }
  } catch (error) {
    console.error('[notifications] Order status notification failed:', error);
  }
}

/**
 * Notify the customer linked to a completed POS sale. Guest sales have no
 * recipient and are skipped silently.
 */
export async function sendSaleCompletedNotification(
  tenantId: string,
  saleId: string,
): Promise<void> {
  try {
    const tenant = await loadTenant(tenantId);
    if (!tenant) return;

    const settings = parseNotificationSettings(
      (tenant.settings as { notifications?: unknown } | null)?.notifications,
    );
    const emailEnabled = isNotificationEventEnabled(settings, 'SALE_COMPLETED', 'email');
    const smsEnabled = isNotificationEventEnabled(settings, 'SALE_COMPLETED', 'sms');
    if (!emailEnabled && !smsEnabled) return;

    const sale = await prisma.sale.findFirst({
      where: { id: saleId, tenantId },
      select: {
        id: true,
        totalAmount: true,
        customer: { select: { name: true, email: true, phone: true } },
        lines: {
          select: { productNameSnapshot: true, quantity: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!sale?.customer) return;

    const email = sale.customer.email?.trim() || null;
    const phone = sale.customer.phone?.trim() || null;
    if (!email && !phone) return;

    const saleRef = sale.id.slice(0, 8).toUpperCase();
    const items =
      sale.lines.length > 0
        ? truncate(
            sale.lines
              .map((line) => `${line.quantity}× ${line.productNameSnapshot}`)
              .join(', '),
            220,
          )
        : 'In-store purchase';

    const composed = composeSaleNotification({
      tenantName: tenant.name,
      saleRef,
      customerName: sale.customer.name,
      total: formatMoney(sale.totalAmount),
      itemsSummary: items,
    });

    if (emailEnabled && email) {
      const provider = resolveEmailProvider(tenant.name, settings);
      if (provider) {
        const result = await sendEmail(email, composed.subject, composed.html, {
          text: composed.text,
          provider,
        });
        if (!result.delivered) {
          console.warn(
            `[notifications] Sale ${saleRef}: email ${result.reason ?? 'failed'}`,
          );
        }
      }
    }

    if (smsEnabled && phone) {
      const config = resolveSmsConfig(settings);
      const result = await sendTextLkSms(config, phone, composed.sms);
      if (!result.sent) {
        console.warn(
          `[notifications] Sale ${saleRef}: SMS ${result.code ?? ''} ${result.error ?? ''}`,
        );
      }
    }
  } catch (error) {
    console.error('[notifications] Sale notification failed:', error);
  }
}

/** Send a one-off test email using the tenant's saved provider settings. */
export async function sendTestNotificationEmail(
  tenantId: string,
  recipient: string,
): Promise<{ delivered: boolean; error?: string }> {
  const tenant = await loadTenant(tenantId);
  if (!tenant) return { delivered: false, error: 'Store not found' };

  const settings = parseNotificationSettings(
    (tenant.settings as { notifications?: unknown } | null)?.notifications,
  );
  const provider = resolveEmailProvider(tenant.name, settings);
  if (!provider) {
    return {
      delivered: false,
      error: 'Add a Resend API key (or configure RESEND_API_KEY on the server) first.',
    };
  }

  const result = await sendEmail(
    recipient,
    `${tenant.name}: test email`,
    `<div style="font-family:Arial,Helvetica,sans-serif;color:#1A1210;line-height:1.6;">
      <h2 style="color:#3A2D28;margin:0 0 8px;">${escapeHtml(tenant.name)}</h2>
      <p>This is a test email from your store's notification settings.</p>
      <p>If you received it, transactional email is working correctly.</p>
    </div>`,
    {
      text: `${tenant.name}: This is a test email from your notification settings.`,
      provider,
    },
  );

  return result.delivered
    ? { delivered: true }
    : { delivered: false, error: 'Resend rejected the test email. Check the API key and verified sender address.' };
}

/** Send a one-off test SMS using the tenant's saved provider settings. */
export async function sendTestNotificationSms(
  tenantId: string,
  recipient: string,
): Promise<{ delivered: boolean; error?: string }> {
  const tenant = await loadTenant(tenantId);
  if (!tenant) return { delivered: false, error: 'Store not found' };

  const settings = parseNotificationSettings(
    (tenant.settings as { notifications?: unknown } | null)?.notifications,
  );
  const config = resolveSmsConfig(settings);
  if (!config) {
    return {
      delivered: false,
      error: 'Add a Text.lk API token and sender ID (or configure them on the server) first.',
    };
  }

  const result = await sendTextLkSms(
    config,
    recipient,
    `${tenant.name}: test SMS from your notification settings.`,
  );

  return result.sent
    ? { delivered: true }
    : { delivered: false, error: result.error ?? 'Text.lk rejected the test message.' };
}
