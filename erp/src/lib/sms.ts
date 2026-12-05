/**
 * SMS provider adapter.
 *
 * Text.lk is the deployment's SMS gateway. The adapter also keeps the legacy
 * generic HTTP-gateway integration (`SMS_API_URL` + `SMS_API_KEY`) working, but
 * treats `SMS_API_KEY` + `SMS_SENDER_ID` without a URL as Text.lk too, so an
 * operator who only has Text.lk credentials does not also need to invent a URL.
 *
 * Missing credentials produce a structured `SMS_NOT_CONFIGURED` result instead
 * of a silent failure, matching the email/WhatsApp provider contract.
 */

import { formatPhoneNumber } from '@/lib/whatsapp';
import { sendTextLkSms } from '@/lib/notifications/textlk';
import {
  SMS_NOT_CONFIGURED,
  warnProviderNotConfigured,
} from '@/lib/notifications/provider-status';

export interface SmsSendResult {
  success: boolean;
  error?: string;
  code?: string;
}

type SmsConfig =
  | {
      kind: 'textlk';
      apiKey: string;
      senderId: string;
    }
  | {
      kind: 'generic';
      url: string;
      apiKey: string;
      senderId: string;
    };

function getSmsConfig(): SmsConfig | null {
  // Preferred: explicit Text.lk credentials.
  if (process.env.TEXTLK_API_KEY && process.env.TEXTLK_SENDER_ID) {
    return {
      kind: 'textlk',
      apiKey: process.env.TEXTLK_API_KEY,
      senderId: process.env.TEXTLK_SENDER_ID,
    };
  }

  // Legacy generic gateway (still used by older deployments / self-hosted API).
  if (process.env.SMS_API_URL && process.env.SMS_API_KEY) {
    return {
      kind: 'generic',
      url: process.env.SMS_API_URL,
      apiKey: process.env.SMS_API_KEY,
      // SMS sender IDs are limited to 11 alphanumeric characters by Text.lk.
      senderId: process.env.SMS_SENDER_ID ?? 'RUHUNUWED',
    };
  }

  // New provider with the historical env names, but no generic URL.
  if (process.env.SMS_API_KEY && process.env.SMS_SENDER_ID) {
    return {
      kind: 'textlk',
      apiKey: process.env.SMS_API_KEY,
      senderId: process.env.SMS_SENDER_ID,
    };
  }

  return null;
}

export function isSmsConfigured(): boolean {
  return getSmsConfig() !== null;
}

export async function sendSmsMessage(
  phoneNumber: string,
  message: string,
): Promise<SmsSendResult> {
  const config = getSmsConfig();
  if (!config) {
    warnProviderNotConfigured('sms');
    return {
      success: false,
      error:
        'SMS is not configured. Set TEXTLK_API_KEY + TEXTLK_SENDER_ID ' +
        '(or SMS_API_KEY + SMS_SENDER_ID), or SMS_API_URL + SMS_API_KEY for a generic gateway.',
      code: SMS_NOT_CONFIGURED,
    };
  }

  if (config.kind === 'textlk') {
    const result = await sendTextLkSms(
      { apiKey: config.apiKey, senderId: config.senderId },
      phoneNumber,
      message,
    );
    return {
      success: result.sent,
      ...(result.error ? { error: result.error } : {}),
      ...(result.code ? { code: result.code } : {}),
    };
  }

  let formattedPhone: string;
  try {
    formattedPhone = formatPhoneNumber(phoneNumber);
  } catch (err) {
    return {
      success: false,
      error: 'Invalid phone number: ' + (err instanceof Error ? err.message : String(err)),
    };
  }

  try {
    const res = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        to: formattedPhone,
        message,
        sender: config.senderId,
      }),
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => '');
      console.error(`[SMS] ${formattedPhone}: gateway returned HTTP ${res.status}`, errorBody);
      return {
        success: false,
        error: `SMS dispatch failed. Gateway returned HTTP status ${res.status}.`,
      };
    }

    return { success: true };
  } catch (err) {
    console.error(`[SMS] ${formattedPhone}: network error`, err);
    return { success: false, error: 'SMS dispatch failed due to a network error.' };
  }
}
