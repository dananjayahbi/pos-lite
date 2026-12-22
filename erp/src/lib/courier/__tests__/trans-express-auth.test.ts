import { beforeEach, describe, expect, it, vi } from 'vitest';

const { transExpressRequestMock } = vi.hoisted(() => ({
  transExpressRequestMock: vi.fn(),
}));

vi.mock('@/lib/courier/trans-express/client', () => ({
  transExpressRequest: transExpressRequestMock,
}));

import { transExpressAuthenticate } from '@/lib/courier/trans-express/auth';

const API_KEY = 'test-api-key-value';

describe('transExpressAuthenticate', () => {
  beforeEach(() => {
    transExpressRequestMock.mockReset();
  });

  it('verifies a production API key with a real authenticated API request', async () => {
    // A valid key passes auth and hits 422 validation on the empty probe body.
    transExpressRequestMock.mockResolvedValue({
      ok: false,
      error: { category: 'VALIDATION', message: 'The given data was invalid.' },
    });

    const result = await transExpressAuthenticate({
      env: 'PRODUCTION',
      apiKey: API_KEY,
      email: 'ignored@example.com',
      password: 'ignored',
    });

    expect(result).toEqual({ ok: true, data: API_KEY });
    expect(transExpressRequestMock).toHaveBeenCalledWith(
      'PRODUCTION',
      '/orders/upload/single-manual',
      expect.objectContaining({ method: 'POST', token: API_KEY, body: {} }),
    );
  });

  it('does not fake success when the API rejects the production API key', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: false,
      error: { category: 'AUTH', message: 'Trans Express authentication failed' },
    });

    const result = await transExpressAuthenticate({ env: 'PRODUCTION', apiKey: API_KEY });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.category).toBe('AUTH');
    }
    expect(transExpressRequestMock).toHaveBeenCalledTimes(1);
  });

  it('propagates a network failure instead of treating it as verified', async () => {
    transExpressRequestMock.mockResolvedValue({
      ok: false,
      error: { category: 'NETWORK', message: 'Trans Express server error' },
    });

    const result = await transExpressAuthenticate({ env: 'PRODUCTION', apiKey: API_KEY });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.category).toBe('NETWORK');
    }
  });

  it('uses email/password login on staging even when a legacy API key is still saved', async () => {
    transExpressRequestMock.mockResolvedValue({ ok: true, data: { token: 'issued-token' } });

    const result = await transExpressAuthenticate({
      env: 'STAGING',
      email: 'stage@example.com',
      password: 'stage-password',
      apiKey: API_KEY,
    });

    expect(result).toEqual({ ok: true, data: 'issued-token' });
    expect(transExpressRequestMock).toHaveBeenCalledWith(
      'STAGING',
      '/login/client',
      expect.objectContaining({
        method: 'POST',
        body: { email: 'stage@example.com', password: 'stage-password' },
      }),
    );
  });

  it('falls back to API verification when no email/password is available', async () => {
    transExpressRequestMock.mockResolvedValue({ ok: true, data: {} });

    const result = await transExpressAuthenticate({ env: 'STAGING', apiKey: API_KEY });

    expect(result).toEqual({ ok: true, data: API_KEY });
    expect(transExpressRequestMock).toHaveBeenCalledWith(
      'STAGING',
      '/orders/upload/single-manual',
      expect.objectContaining({ method: 'POST', token: API_KEY, body: {} }),
    );
  });

  it('fails clearly when no credentials are configured', async () => {
    const result = await transExpressAuthenticate({ env: 'PRODUCTION' });
    expect(result.ok).toBe(false);
    expect(transExpressRequestMock).not.toHaveBeenCalled();
  });
});
