import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  buildCourierSettingsPayload,
  hasCourierTestCredentials,
  resolveCourierSettingsUpdate,
  resolveCourierTestCredentials,
  validateCourierActivation,
  type CourierSettingsDraft,
} from '@/lib/courier/settings.core';

/**
 * ARGUS #513 — clearing a field must clear it, and activation must not save a
 * partial account. Secrets in this test are generated at runtime so no
 * credential-shaped literal lives in the repo.
 */
const SECRET = randomBytes(16).toString('hex');

function draft(overrides: Partial<CourierSettingsDraft> = {}): CourierSettingsDraft {
  return {
    env: 'STAGING',
    email: 'operator@example.com',
    password: '',
    apiKey: '',
    originDistrictId: '',
    originCityId: '',
    pickupAddress: '',
    isActive: false,
    ...overrides,
  };
}

describe('buildCourierSettingsPayload', () => {
  it('allows clearable fields to be cleared without deleting stored secrets', () => {
    const payload = buildCourierSettingsPayload(draft({ email: '' }));
    expect(payload).toMatchObject({
      email: '',
      originDistrictId: null,
      originCityId: null,
      pickupAddress: '',
    });
    expect('password' in payload).toBe(false);
    expect('apiKey' in payload).toBe(false);
  });

  it('sends typed secrets and numeric origins', () => {
    const payload = buildCourierSettingsPayload(
      draft({ password: SECRET, originDistrictId: '3', originCityId: '17' }),
    );
    expect(payload.password).toBe(SECRET);
    expect(payload.originDistrictId).toBe(3);
    expect(payload.originCityId).toBe(17);
  });

  it('sends an explicit clear flag for removing a stored secret', () => {
    const payload = buildCourierSettingsPayload(
      draft({ clearPassword: true, clearApiKey: true }),
    );
    expect(payload.clearPassword).toBe(true);
    expect(payload.clearApiKey).toBe(true);
  });
});

describe('resolveCourierSettingsUpdate', () => {
  it('clears stored email, origin and pickup when the form is emptied', () => {
    const { data } = resolveCourierSettingsUpdate(
      {
        env: 'STAGING',
        email: '',
        originDistrictId: null,
        originCityId: null,
        pickupAddress: '',
      },
      {
        email: 'old@example.com',
        originDistrictId: 1,
        originCityId: 2,
        pickupAddress: 'Old address',
      },
    );

    expect(data.email).toBeNull();
    expect(data.originDistrictId).toBeNull();
    expect(data.originCityId).toBeNull();
    expect(data.pickupAddress).toBeNull();
  });

  it('keeps the saved secret when the password field is left blank', () => {
    const { data, effective } = resolveCourierSettingsUpdate(
      { password: '', apiKey: '' },
      { email: 'old@example.com', password: SECRET, apiKey: null },
    );
    expect('password' in data).toBe(false);
    expect(effective.password).toBe(SECRET);
  });

  it('replaces the saved secret when a new one is typed', () => {
    const next = randomBytes(16).toString('hex');
    const { data } = resolveCourierSettingsUpdate({ password: next }, { password: SECRET });
    expect(data.password).toBe(next);
  });

  it('clears a stored API key or password when the clear flag is set', () => {
    const { data, effective } = resolveCourierSettingsUpdate(
      { clearApiKey: true, clearPassword: true },
      { password: SECRET, apiKey: SECRET },
    );
    expect(data.apiKey).toBeNull();
    expect(data.password).toBeNull();
    expect(effective.apiKey).toBeNull();
    expect(effective.password).toBeNull();
  });

  it('prefers a newly typed secret over a clear flag', () => {
    const next = randomBytes(16).toString('hex');
    const { data, effective } = resolveCourierSettingsUpdate(
      { apiKey: next, clearApiKey: true },
      { apiKey: SECRET },
    );
    expect(data.apiKey).toBe(next);
    expect(effective.apiKey).toBe(next);
  });
});

describe('validateCourierActivation', () => {
  const complete = {
    isActive: true,
    email: 'operator@example.com',
    password: SECRET,
    apiKey: null,
    originDistrictId: 1,
    originCityId: 2,
    pickupAddress: 'Warehouse',
  };

  it('allows an inactive draft to be partial', () => {
    expect(validateCourierActivation({ ...complete, isActive: false })).toEqual([]);
  });

  it('accepts an API key without a password on production', () => {
    expect(
      validateCourierActivation({
        ...complete,
        env: 'PRODUCTION',
        email: null,
        password: null,
        apiKey: SECRET,
      }),
    ).toEqual([]);
  });

  it('requires an API key for production activation', () => {
    const issues = validateCourierActivation({ ...complete, env: 'PRODUCTION', apiKey: null });
    expect(issues.map((issue) => issue.field)).toEqual(['apiKey']);
  });

  it('requires email and password for staging activation', () => {
    const issues = validateCourierActivation({
      ...complete,
      env: 'STAGING',
      email: null,
      password: null,
      apiKey: SECRET,
    });
    expect(issues.map((issue) => issue.field)).toEqual(['password']);
  });

  it('requires credentials when activating and ignores legacy origin/pickup fields', () => {
    const issues = validateCourierActivation({
      isActive: true,
      env: 'STAGING',
      email: '',
      password: '',
      apiKey: '',
      originDistrictId: null,
      originCityId: null,
      pickupAddress: '  ',
    });
    expect(issues.map((issue) => issue.field)).toEqual(['password']);
  });

  it('accepts an active account without legacy origin ids or pickup address', () => {
    expect(
      validateCourierActivation({
        ...complete,
        originDistrictId: undefined,
        originCityId: undefined,
        pickupAddress: undefined,
      }),
    ).toEqual([]);
  });
});

describe('resolveCourierTestCredentials', () => {
  it('requires an API key for production and does not borrow staging credentials', () => {
    const credentials = resolveCourierTestCredentials(
      { env: 'PRODUCTION', email: 'new@example.com', password: '' },
      { env: 'STAGING', email: 'old@example.com', password: SECRET, apiKey: null },
    );
    expect(credentials).toEqual({ env: 'PRODUCTION' });
    expect(hasCourierTestCredentials(credentials)).toBe(false);
  });

  it('uses a saved API key on production only when it was not removed', () => {
    const apiKey = randomBytes(16).toString('hex');
    const existing = { env: 'PRODUCTION' as const, email: 'old@example.com', password: null, apiKey };
    expect(resolveCourierTestCredentials({ env: 'PRODUCTION' }, existing)).toEqual({
      env: 'PRODUCTION',
      apiKey,
    });
    expect(
      resolveCourierTestCredentials({ env: 'PRODUCTION', clearApiKey: true }, existing),
    ).toEqual({ env: 'PRODUCTION' });
  });

  it('does not fall back to a saved staging password after removal', () => {
    const existing = { env: 'STAGING' as const, email: 'stage@example.com', password: SECRET, apiKey: null };
    expect(
      resolveCourierTestCredentials(
        { env: 'STAGING', email: 'stage@example.com', clearPassword: true },
        existing,
      ),
    ).toEqual({ env: 'STAGING', email: 'stage@example.com' });
  });

  it('uses an API key for production and ignores a staging password', () => {
    const apiKey = randomBytes(16).toString('hex');
    const credentials = resolveCourierTestCredentials(
      { env: 'PRODUCTION', apiKey },
      { env: 'STAGING', email: 'old@example.com', password: SECRET, apiKey: null },
    );
    expect(credentials).toEqual({ env: 'PRODUCTION', apiKey });
    expect(hasCourierTestCredentials(credentials)).toBe(true);
  });

  it('keeps a saved production API key out of the staging credential path', () => {
    const apiKey = randomBytes(16).toString('hex');
    const credentials = resolveCourierTestCredentials(
      { env: 'STAGING', email: 'stage@example.com', password: SECRET },
      { env: 'PRODUCTION', email: 'old@example.com', password: null, apiKey },
    );
    expect(credentials).toEqual({
      env: 'STAGING',
      email: 'stage@example.com',
      password: SECRET,
    });
    expect(hasCourierTestCredentials(credentials)).toBe(true);
  });

  it('reports missing credentials instead of testing a blank account', () => {
    const credentials = resolveCourierTestCredentials({}, null);
    expect(hasCourierTestCredentials(credentials)).toBe(false);
  });
});
