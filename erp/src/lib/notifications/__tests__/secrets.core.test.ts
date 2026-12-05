import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptNotificationSecret,
  encryptNotificationSecret,
  isEncryptedNotificationSecret,
} from '@/lib/notifications/secrets.core';

describe('notification secret encryption', () => {
  const original = process.env.NOTIFICATION_CREDENTIALS_KEY;

  beforeEach(() => {
    process.env.NOTIFICATION_CREDENTIALS_KEY = 'test-notification-key';
  });

  afterEach(() => {
    if (original === undefined) delete process.env.NOTIFICATION_CREDENTIALS_KEY;
    else process.env.NOTIFICATION_CREDENTIALS_KEY = original;
  });

  it('round-trips a secret without storing it in clear text', () => {
    const plaintext = 're_live_1234567890';
    const encrypted = encryptNotificationSecret(plaintext);

    expect(encrypted).not.toContain(plaintext);
    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(isEncryptedNotificationSecret(encrypted)).toBe(true);
    expect(decryptNotificationSecret(encrypted)).toBe(plaintext);
  });

  it('is not deterministic (fresh IV per encryption)', () => {
    const first = encryptNotificationSecret('same-secret');
    const second = encryptNotificationSecret('same-secret');
    expect(first).not.toBe(second);
  });

  it('passes legacy plaintext through unchanged', () => {
    expect(decryptNotificationSecret('legacy-plaintext-key')).toBe('legacy-plaintext-key');
  });

  it('rejects malformed ciphertext', () => {
    expect(() => decryptNotificationSecret('enc:v1:broken')).toThrow();
  });
});
