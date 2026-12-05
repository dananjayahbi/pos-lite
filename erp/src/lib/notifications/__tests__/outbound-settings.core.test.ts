import { describe, expect, it } from 'vitest';
import {
  buildNotificationSettingsView,
  DEFAULT_NOTIFICATION_EVENTS,
  isNotificationEventEnabled,
  notificationEventForDeliveryStatus,
  parseNotificationSettings,
} from '@/lib/notifications/outbound-settings.core';

describe('parseNotificationSettings', () => {
  it('returns safe defaults for missing/legacy settings', () => {
    const settings = parseNotificationSettings(undefined);

    expect(settings.email.enabled).toBe(true);
    expect(settings.sms.enabled).toBe(true);
    expect(settings.email.apiKey).toBe('');
    expect(settings.sms.senderId).toBe('');
    // Delivery updates default to email only.
    expect(settings.events.ORDER_DISPATCHED).toEqual({ email: true, sms: false });
    expect(settings.events.ORDER_PLACED).toEqual({ email: true, sms: true });
    expect(settings.events.ORDER_DELIVERED).toEqual({ email: true, sms: true });
  });

  it('reads stored values and ignores unknown keys', () => {
    const settings = parseNotificationSettings({
      email: {
        enabled: false,
        apiKey: 'enc:v1:secret',
        fromName: '  Store Orders  ',
        fromAddress: 'orders@example.com',
        replyTo: '',
      },
      sms: { enabled: false, apiKey: 'enc:v1:token', senderId: 'STORE' },
      events: {
        ORDER_PLACED: { email: false, sms: true },
        NOT_A_REAL_EVENT: { email: true, sms: true },
      },
    });

    expect(settings.email.enabled).toBe(false);
    expect(settings.email.fromName).toBe('Store Orders');
    expect(settings.sms.senderId).toBe('STORE');
    expect(settings.events.ORDER_PLACED).toEqual({ email: false, sms: true });
    // Missing events keep their defaults.
    expect(settings.events.ORDER_DELIVERED).toEqual(
      DEFAULT_NOTIFICATION_EVENTS.ORDER_DELIVERED,
    );
    expect(settings.events).not.toHaveProperty('NOT_A_REAL_EVENT');
  });

  it('truncates a sender ID to the Text.lk 11-character limit', () => {
    const settings = parseNotificationSettings({
      sms: { senderId: 'THIS-IS-TOO-LONG' },
    });
    expect(settings.sms.senderId).toHaveLength(11);
  });
});

describe('buildNotificationSettingsView', () => {
  it('never exposes stored keys and reports their source', () => {
    const view = buildNotificationSettingsView(
      parseNotificationSettings({
        email: { apiKey: 'enc:v1:email-secret' },
        sms: {},
      }),
      { emailApiKeyConfigured: false, smsApiKeyConfigured: true },
    );

    expect(view.email.apiKey).toBe('');
    expect(view.email.apiKeyConfigured).toBe(true);
    expect(view.email.apiKeySource).toBe('settings');
    expect(view.sms.apiKey).toBe('');
    expect(view.sms.apiKeyConfigured).toBe(true);
    expect(view.sms.apiKeySource).toBe('environment');
  });

  it('reports "none" when neither settings nor environment supply a key', () => {
    const view = buildNotificationSettingsView(parseNotificationSettings(undefined), {
      emailApiKeyConfigured: false,
      smsApiKeyConfigured: false,
    });

    expect(view.email.apiKeyConfigured).toBe(false);
    expect(view.email.apiKeySource).toBe('none');
    expect(view.sms.apiKeySource).toBe('none');
  });
});

describe('notificationEventForDeliveryStatus', () => {
  it('maps customer-facing delivery statuses', () => {
    expect(notificationEventForDeliveryStatus('PLACED')).toBe('ORDER_PLACED');
    expect(notificationEventForDeliveryStatus('DISPATCHED')).toBe('ORDER_DISPATCHED');
    expect(notificationEventForDeliveryStatus('PENDING_PICKUP')).toBe('ORDER_DISPATCHED');
    expect(notificationEventForDeliveryStatus('IN_TRANSIT')).toBe('ORDER_IN_TRANSIT');
    expect(notificationEventForDeliveryStatus('OUT_FOR_DELIVERY')).toBe(
      'ORDER_OUT_FOR_DELIVERY',
    );
    expect(notificationEventForDeliveryStatus('DELIVERED')).toBe('ORDER_DELIVERED');
    expect(notificationEventForDeliveryStatus('FAILED')).toBe('ORDER_FAILED');
    expect(notificationEventForDeliveryStatus('RETURNED')).toBe('ORDER_RETURNED');
    expect(notificationEventForDeliveryStatus('CANCELED')).toBe('ORDER_CANCELED');
  });

  it('does not notify for internal-only steps', () => {
    expect(notificationEventForDeliveryStatus('PENDING_DISPATCH')).toBeNull();
    expect(notificationEventForDeliveryStatus('HOLD')).toBeNull();
  });
});

describe('isNotificationEventEnabled', () => {
  it('requires both the master switch and the event toggle', () => {
    const settings = parseNotificationSettings({
      sms: { enabled: false },
      events: { ORDER_PLACED: { email: true, sms: true } },
    });

    expect(isNotificationEventEnabled(settings, 'ORDER_PLACED', 'email')).toBe(true);
    expect(isNotificationEventEnabled(settings, 'ORDER_PLACED', 'sms')).toBe(false);
  });
});
