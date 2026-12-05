import { describe, expect, it } from 'vitest';
import {
  NotificationSettingsPatchSchema,
  NotificationTestSendSchema,
} from '@/lib/validators/notification-settings.validators';

describe('NotificationSettingsPatchSchema', () => {
  it('accepts a partial patch', () => {
    const parsed = NotificationSettingsPatchSchema.safeParse({
      email: { enabled: true, fromAddress: 'orders@example.com' },
      events: { ORDER_DELIVERED: { sms: true } },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an explicit empty key to clear the saved secret', () => {
    const parsed = NotificationSettingsPatchSchema.safeParse({ sms: { apiKey: '' } });
    expect(parsed.success).toBe(true);
  });

  it('rejects a malformed from address', () => {
    const parsed = NotificationSettingsPatchSchema.safeParse({
      email: { fromAddress: 'not-an-email' },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects sender IDs over 11 characters', () => {
    const parsed = NotificationSettingsPatchSchema.safeParse({
      sms: { senderId: 'TOO-LONG-SENDER' },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown event keys', () => {
    const parsed = NotificationSettingsPatchSchema.safeParse({
      events: { NOT_AN_EVENT: { email: true } },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('NotificationTestSendSchema', () => {
  it('requires a known channel and a recipient', () => {
    expect(
      NotificationTestSendSchema.safeParse({ channel: 'email', recipient: 'a@b.com' }).success,
    ).toBe(true);
    expect(NotificationTestSendSchema.safeParse({ channel: 'fax', recipient: 'x' }).success).toBe(
      false,
    );
    expect(NotificationTestSendSchema.safeParse({ channel: 'sms', recipient: '' }).success).toBe(
      false,
    );
  });
});
