import { z } from 'zod';
import { NOTIFICATION_EVENT_KEYS } from '@/lib/notifications/outbound-settings.core';

/**
 * Body schema for PATCH /api/settings/notifications.
 *
 * Every section is optional (PATCH semantics): the form sends only the blocks
 * the user touched, and an omitted `apiKey` keeps the stored secret. An explicit
 * empty string clears the saved key.
 */

const optionalEmail = z
  .string()
  .trim()
  .max(254, 'Email address is too long')
  .refine(
    (value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    'Enter a valid email address',
  );

const apiKeyField = z
  .string()
  .trim()
  .max(4096, 'API key is too long');

export const EmailNotificationSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  apiKey: apiKeyField.optional(),
  fromName: z.string().trim().max(80, 'From name must be 80 characters or less').optional(),
  fromAddress: optionalEmail.optional(),
  replyTo: optionalEmail.optional(),
});

export const SmsNotificationSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  apiKey: apiKeyField.optional(),
  senderId: z
    .string()
    .trim()
    .max(11, 'Text.lk sender IDs are limited to 11 characters')
    .optional(),
});

export const NotificationEventToggleSchema = z.object({
  email: z.boolean().optional(),
  sms: z.boolean().optional(),
});

export const NotificationSettingsPatchSchema = z.object({
  email: EmailNotificationSettingsPatchSchema.optional(),
  sms: SmsNotificationSettingsPatchSchema.optional(),
  events: z
    .partialRecord(z.enum(NOTIFICATION_EVENT_KEYS), NotificationEventToggleSchema)
    .optional(),
});

export const NotificationTestSendSchema = z.object({
  channel: z.enum(['email', 'sms']),
  recipient: z.string().trim().min(3, 'Enter a recipient').max(254, 'Recipient is too long'),
});

export type NotificationSettingsPatch = z.infer<typeof NotificationSettingsPatchSchema>;
export type NotificationTestSendInput = z.infer<typeof NotificationTestSendSchema>;
