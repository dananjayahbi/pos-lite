/**
 * Text.lk SMS transport (https://text.lk/docs/send-sms).
 *
 * Text.lk is the SMS gateway used by this deployment. Its OAuth-style endpoint
 * accepts a JSON body with `recipient`, `sender_id`, `type` and `message`, and
 * authenticates with `Authorization: Bearer <API token>`.
 *
 * Recipients must be in international format without a `+` (e.g.
 * `94771234567`). The normalizer below accepts the formats operators actually
 * paste (local `07…`, `+94…`, spaces/dashes) and rejects anything that cannot
 * be turned into a dialable number, so a bad contact never reaches the gateway.
 */

import {
  SMS_FAILED,
  SMS_NOT_CONFIGURED,
  warnProviderNotConfigured,
} from '@/lib/notifications/provider-status';

export const TEXTLK_SEND_ENDPOINT = 'https://app.text.lk/api/v3/sms/send';

export interface TextLkConfig {
  apiKey: string;
  senderId: string;
  /** Override for tests or a self-hosted relay. */
  endpoint?: string;
}

export interface TextLkSendResult {
  sent: boolean;
  /** Machine-readable reason when `sent` is false. */
  code?: string;
  error?: string;
}

interface TextLkResponseBody {
  status?: string;
  message?: string;
  data?: unknown;
}

/**
 * Convert a phone number to the `94XXXXXXXXX` form Text.lk expects.
 * Returns null when the value cannot be normalized.
 */
export function normalizeTextLkRecipient(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  let normalized = digits;
  if (normalized.startsWith('0')) {
    normalized = `94${normalized.slice(1)}`;
  } else if (normalized.startsWith('94')) {
    // Already international.
  } else if (normalized.length === 9) {
    // Local mobile number pasted without the leading zero.
    normalized = `94${normalized}`;
  }

  // Sri Lankan numbers are 94 + 9 digits. Keep a slightly wider range so the
  // transport still accepts international numbers from a foreign contact.
  if (!/^\d{9,15}$/.test(normalized)) return null;
  return normalized;
}

export function buildTextLkPayload(
  config: Pick<TextLkConfig, 'senderId'>,
  recipient: string,
  message: string,
): { recipient: string; sender_id: string; type: 'plain'; message: string } {
  return {
    recipient,
    sender_id: config.senderId,
    type: 'plain',
    message,
  };
}

/**
 * Send one SMS. Missing credentials/invalid numbers return a typed failure
 * instead of throwing; callers are transactional side effects and must never
 * roll back a sale or an order because an SMS provider is unreachable.
 */
export async function sendTextLkSms(
  config: TextLkConfig | null,
  phoneNumber: string,
  message: string,
): Promise<TextLkSendResult> {
  const recipient = normalizeTextLkRecipient(phoneNumber);
  if (!recipient) {
    return { sent: false, error: `Invalid phone number: ${phoneNumber}` };
  }

  if (!config?.apiKey || !config.senderId) {
    warnProviderNotConfigured('sms');
    return {
      sent: false,
      code: SMS_NOT_CONFIGURED,
      error: 'SMS is not configured. Add a Text.lk API token and sender ID in settings.',
    };
  }

  try {
    const response = await fetch(config.endpoint ?? TEXTLK_SEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(buildTextLkPayload(config, recipient, message)),
    });

    const body = (await response.json().catch(() => null)) as TextLkResponseBody | null;

    if (!response.ok || !body || body.status === 'error') {
      const detail =
        body?.message ?? `Text.lk returned HTTP status ${response.status}.`;
      console.error(`[SMS] ${recipient}: ${detail}`);
      return { sent: false, code: SMS_FAILED, error: detail };
    }

    return { sent: true };
  } catch (error) {
    console.error(`[SMS] ${recipient}: network error`, error);
    return {
      sent: false,
      code: SMS_FAILED,
      error: 'SMS dispatch failed due to a network error.',
    };
  }
}
