/**
 * Tenant-level outbound notification settings (email + SMS).
 *
 * Everything lives inside the existing free-form `Tenant.settings` JSON under a
 * `notifications` key, so no migration is required and older tenants that never
 * opened the settings page keep working with safe defaults.
 *
 * This module is deliberately pure (no `process.env`, no Prisma, no Node
 * builtins) so the settings page, the API route and the send service all parse
 * the stored blob the same way, and so it can be unit tested directly.
 */

/** Customer-facing events a tenant can turn on/off per channel. */
export const NOTIFICATION_EVENT_KEYS = [
  'ORDER_PLACED',
  'SALE_COMPLETED',
  'ORDER_DISPATCHED',
  'ORDER_IN_TRANSIT',
  'ORDER_OUT_FOR_DELIVERY',
  'ORDER_DELIVERED',
  'ORDER_FAILED',
  'ORDER_RETURNED',
  'ORDER_CANCELED',
] as const;

export type NotificationEventKey = (typeof NOTIFICATION_EVENT_KEYS)[number];

export type NotificationChannel = 'email' | 'sms';

export interface NotificationChannelToggle {
  email: boolean;
  sms: boolean;
}

export type NotificationEventSettings = Record<NotificationEventKey, NotificationChannelToggle>;

export interface EmailNotificationSettings {
  /** Master switch for this tenant's transactional email. */
  enabled: boolean;
  /**
   * Resend API key. Stored encrypted (`enc:v1:...`) by the settings API; this
   * parser treats it as an opaque string and never logs it.
   */
  apiKey: string;
  /** Display name in the From header; falls back to the tenant name. */
  fromName: string;
  /** Verified Resend sender address. */
  fromAddress: string;
  /** Optional Reply-To address. */
  replyTo: string;
}

export interface SmsNotificationSettings {
  /** Master switch for this tenant's transactional SMS. */
  enabled: boolean;
  /** Text.lk API token. Stored encrypted like the email key. */
  apiKey: string;
  /** Approved Text.lk sender ID (max 11 alphanumeric characters). */
  senderId: string;
}

export interface OutboundNotificationSettings {
  email: EmailNotificationSettings;
  sms: SmsNotificationSettings;
  events: NotificationEventSettings;
}

export type ProviderKeySource = 'settings' | 'environment' | 'none';

export interface NotificationProviderView {
  apiKeyConfigured: boolean;
  apiKeySource: ProviderKeySource;
}

export interface NotificationSettingsView {
  email: EmailNotificationSettings & NotificationProviderView;
  sms: SmsNotificationSettings & NotificationProviderView;
  events: NotificationEventSettings;
}

/** Human copy for the settings matrix and the transactional templates. */
export const NOTIFICATION_EVENT_META: Record<
  NotificationEventKey,
  {
    label: string;
    description: string;
    /** Recommended defaults: delivery updates stay email-only. */
    recommended: NotificationChannelToggle;
  }
> = {
  ORDER_PLACED: {
    label: 'Order placed',
    description: 'Website checkout confirmation with the order reference and total.',
    recommended: { email: true, sms: true },
  },
  SALE_COMPLETED: {
    label: 'Sale completed (POS)',
    description: 'Receipt summary sent to the customer linked to a completed POS sale.',
    recommended: { email: true, sms: true },
  },
  ORDER_DISPATCHED: {
    label: 'Order dispatched',
    description: 'The parcel has been handed over to the courier.',
    recommended: { email: true, sms: false },
  },
  ORDER_IN_TRANSIT: {
    label: 'In transit',
    description: 'The courier has the parcel and it is moving towards the customer.',
    recommended: { email: true, sms: false },
  },
  ORDER_OUT_FOR_DELIVERY: {
    label: 'Out for delivery',
    description: 'The parcel is on today’s delivery run.',
    recommended: { email: true, sms: false },
  },
  ORDER_DELIVERED: {
    label: 'Delivered',
    description: 'The order was completed successfully.',
    recommended: { email: true, sms: true },
  },
  ORDER_FAILED: {
    label: 'Delivery failed',
    description: 'A delivery attempt failed and the customer may need a reattempt.',
    recommended: { email: true, sms: false },
  },
  ORDER_RETURNED: {
    label: 'Returned',
    description: 'The parcel came back to the store.',
    recommended: { email: true, sms: false },
  },
  ORDER_CANCELED: {
    label: 'Canceled',
    description: 'The order was canceled before delivery.',
    recommended: { email: true, sms: false },
  },
};

function recommendedEventSettings(): NotificationEventSettings {
  return {
    ORDER_PLACED: { ...NOTIFICATION_EVENT_META.ORDER_PLACED.recommended },
    SALE_COMPLETED: { ...NOTIFICATION_EVENT_META.SALE_COMPLETED.recommended },
    ORDER_DISPATCHED: { ...NOTIFICATION_EVENT_META.ORDER_DISPATCHED.recommended },
    ORDER_IN_TRANSIT: { ...NOTIFICATION_EVENT_META.ORDER_IN_TRANSIT.recommended },
    ORDER_OUT_FOR_DELIVERY: { ...NOTIFICATION_EVENT_META.ORDER_OUT_FOR_DELIVERY.recommended },
    ORDER_DELIVERED: { ...NOTIFICATION_EVENT_META.ORDER_DELIVERED.recommended },
    ORDER_FAILED: { ...NOTIFICATION_EVENT_META.ORDER_FAILED.recommended },
    ORDER_RETURNED: { ...NOTIFICATION_EVENT_META.ORDER_RETURNED.recommended },
    ORDER_CANCELED: { ...NOTIFICATION_EVENT_META.ORDER_CANCELED.recommended },
  };
}

export const DEFAULT_NOTIFICATION_EVENTS: NotificationEventSettings = recommendedEventSettings();

export const DEFAULT_NOTIFICATION_SETTINGS: OutboundNotificationSettings = {
  email: {
    // Enabled by default; sending still requires a Resend key (tenant setting
    // or the deployment's RESEND_API_KEY) and a From address.
    enabled: true,
    apiKey: '',
    fromName: '',
    fromAddress: '',
    replyTo: '',
  },
  sms: {
    // Enabled by default; sending still requires a Text.lk token + sender ID.
    enabled: true,
    apiKey: '',
    senderId: '',
  },
  events: DEFAULT_NOTIFICATION_EVENTS,
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function parseEventSettings(raw: unknown): NotificationEventSettings {
  const source = asRecord(raw);
  const parsed = {} as NotificationEventSettings;

  for (const key of NOTIFICATION_EVENT_KEYS) {
    const fallback = DEFAULT_NOTIFICATION_EVENTS[key];
    const entry = asRecord(source[key]);
    parsed[key] = {
      email: readBoolean(entry.email, fallback.email),
      sms: readBoolean(entry.sms, fallback.sms),
    };
  }

  return parsed;
}

/**
 * Coerce `Tenant.settings.notifications` into a complete settings object.
 * Unknown keys are ignored and missing/invalid values fall back to defaults,
 * so callers never have to null-check individual fields.
 */
export function parseNotificationSettings(raw: unknown): OutboundNotificationSettings {
  const source = asRecord(raw);
  const email = asRecord(source.email);
  const sms = asRecord(source.sms);

  return {
    email: {
      enabled: readBoolean(email.enabled, DEFAULT_NOTIFICATION_SETTINGS.email.enabled),
      // Ciphertext can be long; allow generous headroom but cap it.
      apiKey: readString(email.apiKey, 4096),
      fromName: readString(email.fromName, 80),
      fromAddress: readString(email.fromAddress, 254),
      replyTo: readString(email.replyTo, 254),
    },
    sms: {
      enabled: readBoolean(sms.enabled, DEFAULT_NOTIFICATION_SETTINGS.sms.enabled),
      apiKey: readString(sms.apiKey, 4096),
      // Text.lk allows an alphanumeric sender ID of up to 11 characters.
      senderId: readString(sms.senderId, 11),
    },
    events: parseEventSettings(source.events),
  };
}

/**
 * Build the API/UI view. Secrets are never returned: only whether a key exists
 * and whether it comes from the database or the deployment environment.
 */
export function buildNotificationSettingsView(
  settings: OutboundNotificationSettings,
  env: { emailApiKeyConfigured: boolean; smsApiKeyConfigured: boolean },
): NotificationSettingsView {
  const emailSource: ProviderKeySource = settings.email.apiKey
    ? 'settings'
    : env.emailApiKeyConfigured
      ? 'environment'
      : 'none';
  const smsSource: ProviderKeySource = settings.sms.apiKey
    ? 'settings'
    : env.smsApiKeyConfigured
      ? 'environment'
      : 'none';

  return {
    email: {
      ...settings.email,
      // Never expose the stored ciphertext/secret to the browser.
      apiKey: '',
      apiKeyConfigured: emailSource !== 'none',
      apiKeySource: emailSource,
    },
    sms: {
      ...settings.sms,
      apiKey: '',
      apiKeyConfigured: smsSource !== 'none',
      apiKeySource: smsSource,
    },
    events: settings.events,
  };
}

/** Delivery statuses that correspond to a customer-facing notification event. */
export function notificationEventForDeliveryStatus(
  status: string,
): NotificationEventKey | null {
  switch (status) {
    case 'PLACED':
      return 'ORDER_PLACED';
    case 'DISPATCHED':
    case 'PENDING_PICKUP':
      return 'ORDER_DISPATCHED';
    case 'IN_TRANSIT':
      return 'ORDER_IN_TRANSIT';
    case 'OUT_FOR_DELIVERY':
      return 'ORDER_OUT_FOR_DELIVERY';
    case 'DELIVERED':
      return 'ORDER_DELIVERED';
    case 'FAILED':
      return 'ORDER_FAILED';
    case 'RETURNED':
      return 'ORDER_RETURNED';
    case 'CANCELED':
      return 'ORDER_CANCELED';
    default:
      // PENDING_DISPATCH / HOLD are internal steps; customers are not emailed.
      return null;
  }
}

/** True when the master switch and the event toggle both allow `channel`. */
export function isNotificationEventEnabled(
  settings: OutboundNotificationSettings,
  event: NotificationEventKey,
  channel: NotificationChannel,
): boolean {
  const master = channel === 'email' ? settings.email.enabled : settings.sms.enabled;
  if (!master) return false;
  return settings.events[event][channel];
}
