import { describe, expect, it } from 'vitest';

import { extractApiMessage } from '@/lib/courier/trans-express/errors';

describe('extractApiMessage', () => {
  it('returns the top-level message when there are no field errors', () => {
    expect(extractApiMessage({ message: 'The given data was invalid.' }, 'fallback')).toBe(
      'The given data was invalid.',
    );
  });

  it('appends field-level validation errors so the cause is actionable', () => {
    expect(
      extractApiMessage(
        {
          message: 'The given data was invalid.',
          errors: { phone_no: [' Primary phone number format is invalid'] },
        },
        'fallback',
      ),
    ).toBe('The given data was invalid. phone_no: Primary phone number format is invalid');
  });

  it('handles multiple fields and multiple messages per field', () => {
    const message = extractApiMessage(
      {
        message: 'The given data was invalid.',
        errors: { city_id: ['Invalid city', 'City required'], cod: ['Too large'] },
      },
      'fallback',
    );
    expect(message).toContain('city_id: Invalid city; city_id: City required');
    expect(message).toContain('cod: Too large');
  });

  it('falls back to field errors when no top-level message exists', () => {
    expect(extractApiMessage({ errors: { cod: ['Too large'] } }, 'fallback')).toBe('cod: Too large');
  });

  it('returns the fallback for an unknown body', () => {
    expect(extractApiMessage(null, 'fallback')).toBe('fallback');
    expect(extractApiMessage('nope', 'fallback')).toBe('fallback');
  });
});
