import { describe, expect, it } from 'vitest';
import {
  buildTextLkPayload,
  normalizeTextLkRecipient,
} from '@/lib/notifications/textlk';

describe('normalizeTextLkRecipient', () => {
  it('accepts the formats operators paste', () => {
    expect(normalizeTextLkRecipient('0771234567')).toBe('94771234567');
    expect(normalizeTextLkRecipient('+94 77 123 4567')).toBe('94771234567');
    expect(normalizeTextLkRecipient('94771234567')).toBe('94771234567');
    expect(normalizeTextLkRecipient('771234567')).toBe('94771234567');
    expect(normalizeTextLkRecipient('077-123-4567')).toBe('94771234567');
  });

  it('supports international numbers', () => {
    expect(normalizeTextLkRecipient('+1 415 555 0132')).toBe('14155550132');
  });

  it('rejects values that cannot become a number', () => {
    expect(normalizeTextLkRecipient('')).toBeNull();
    expect(normalizeTextLkRecipient('not a phone')).toBeNull();
    expect(normalizeTextLkRecipient('12')).toBeNull();
  });
});

describe('buildTextLkPayload', () => {
  it('builds the documented Text.lk v3 payload', () => {
    expect(buildTextLkPayload({ senderId: 'STORE' }, '94771234567', 'Hello')).toEqual({
      recipient: '94771234567',
      sender_id: 'STORE',
      type: 'plain',
      message: 'Hello',
    });
  });
});
