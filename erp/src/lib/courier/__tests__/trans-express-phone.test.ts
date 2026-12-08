import { describe, expect, it } from 'vitest';

import { toTransExpressPhone } from '@/lib/courier/trans-express/phone';

describe('toTransExpressPhone', () => {
  it('converts E.164 Sri Lankan numbers to local form', () => {
    expect(toTransExpressPhone('+94771234567')).toBe('0771234567');
    expect(toTransExpressPhone('+94 77 123 4567')).toBe('0771234567');
    expect(toTransExpressPhone('+94-77-123-4567')).toBe('0771234567');
  });

  it('converts 0094 and bare 94 prefixes', () => {
    expect(toTransExpressPhone('0094771234567')).toBe('0771234567');
    expect(toTransExpressPhone('94771234567')).toBe('0771234567');
  });

  it('leaves local numbers untouched', () => {
    expect(toTransExpressPhone('0771234567')).toBe('0771234567');
    expect(toTransExpressPhone('0112555555')).toBe('0112555555');
  });

  it('passes through empty values', () => {
    expect(toTransExpressPhone(undefined)).toBeUndefined();
    expect(toTransExpressPhone(null)).toBeNull();
    expect(toTransExpressPhone('')).toBe('');
  });

  it('does not mangle non-Sri-Lankan numbers', () => {
    expect(toTransExpressPhone('+15551234567')).toBe('+15551234567');
  });
});
