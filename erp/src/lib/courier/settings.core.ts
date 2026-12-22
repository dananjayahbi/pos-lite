/**
 * ARGUS #513 — courier settings payload + activation rules.
 *
 * Two defects drove this module:
 *  1. "Test connection" and "Sync locations" PUT the whole form first, so a
 *     failed test left invalid/active credentials saved.
 *  2. Empty email / pickup / origin fields were omitted from the payload, so
 *     clearing one silently kept the old stored value.
 *
 * The builders below always send the clearable fields (using null for an empty
 * origin), and activation is validated server-side against the merged effective
 * account, not just the form.
 */

export type CourierEnvironment = 'STAGING' | 'PRODUCTION';

export interface CourierSettingsDraft {
  env: CourierEnvironment;
  email: string;
  password: string;
  apiKey: string;
  originDistrictId?: string;
  originCityId?: string;
  pickupAddress?: string;
  isActive: boolean;
  /** Explicitly remove the stored secret on save (empty alone keeps it). */
  clearPassword?: boolean;
  clearApiKey?: boolean;
}

export interface CourierActivationInput {
  env?: CourierEnvironment | undefined;
  isActive: boolean;
  email: string | null | undefined;
  password: string | null | undefined;
  apiKey: string | null | undefined;
  originDistrictId?: number | null | undefined;
  originCityId?: number | null | undefined;
  pickupAddress?: string | null | undefined;
}

export interface CourierValidationIssue {
  field: string;
  message: string;
}

function nullableInteger(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const numeric = Number(trimmed);
  return Number.isInteger(numeric) ? numeric : null;
}

/**
 * Build the JSON body for PUT (save), POST /settings (dry-run test) and
 * POST /locations (dry-run sync). Email, pickup address and origin ids are
 * ALWAYS present so an explicit empty value clears the stored field; secrets
 * are only sent when the operator typed a new one.
 */
export function buildCourierSettingsPayload(
  draft: CourierSettingsDraft,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    env: draft.env,
    isActive: draft.isActive,
    email: draft.email.trim(),
  };
  if (draft.originDistrictId !== undefined) {
    payload.originDistrictId = nullableInteger(draft.originDistrictId);
  }
  if (draft.originCityId !== undefined) {
    payload.originCityId = nullableInteger(draft.originCityId);
  }
  if (draft.pickupAddress !== undefined) {
    payload.pickupAddress = draft.pickupAddress.trim();
  }
  if (draft.password) payload.password = draft.password;
  if (draft.apiKey) payload.apiKey = draft.apiKey;
  if (draft.clearPassword) payload.clearPassword = true;
  if (draft.clearApiKey) payload.clearApiKey = true;
  return payload;
}

export interface CourierSettingsRecord {
  env?: CourierEnvironment | null;
  email?: string | null;
  password?: string | null;
  apiKey?: string | null;
  originDistrictId?: number | null;
  originCityId?: number | null;
  pickupAddress?: string | null;
}

/**
 * Merge a parsed request into the stored fields with explicit clear semantics.
 * Secrets are never cleared by an empty value (only by typing a replacement).
 */
export function resolveCourierSettingsUpdate(
  input: {
    env?: CourierEnvironment | undefined;
    email?: string | null | undefined;
    password?: string | null | undefined;
    apiKey?: string | null | undefined;
    originDistrictId?: number | null | undefined;
    originCityId?: number | null | undefined;
    pickupAddress?: string | null | undefined;
    isActive?: boolean | undefined;
    clearPassword?: boolean | undefined;
    clearApiKey?: boolean | undefined;
  },
  existing?: CourierSettingsRecord | null,
): { data: Record<string, unknown>; effective: CourierActivationInput } {
  const isActive = input.isActive ?? false;
  const email =
    input.email !== undefined ? input.email?.trim() || null : existing?.email ?? null;
  const pickupAddress =
    input.pickupAddress !== undefined
      ? input.pickupAddress?.trim() || null
      : existing?.pickupAddress ?? null;
  const originDistrictId =
    input.originDistrictId !== undefined
      ? input.originDistrictId
      : existing?.originDistrictId ?? null;
  const originCityId =
    input.originCityId !== undefined
      ? input.originCityId
      : existing?.originCityId ?? null;

  const data: Record<string, unknown> = {
    isActive,
    email,
    originDistrictId,
    originCityId,
    pickupAddress,
  };
  if (input.env !== undefined) data.env = input.env;
  if (input.password) data.password = input.password;
  else if (input.clearPassword) data.password = null;
  if (input.apiKey) data.apiKey = input.apiKey;
  else if (input.clearApiKey) data.apiKey = null;

  const password = input.password || (input.clearPassword ? null : existing?.password || null);
  const apiKey = input.apiKey || (input.clearApiKey ? null : existing?.apiKey || null);

  return {
    data,
    effective: {
      env: input.env ?? existing?.env ?? 'STAGING',
      isActive,
      email,
      password,
      apiKey,
      originDistrictId,
      originCityId,
      pickupAddress,
    },
  };
}

/**
 * A courier account may only be activated with the credentials for its
 * environment: production needs an API key, staging needs email + password.
 * Origin district/city and pickup address are optional legacy fields: the
 * Trans Express integration never reads them, so they no longer block saving.
 */
export function validateCourierActivation(
  input: CourierActivationInput,
): CourierValidationIssue[] {
  if (!input.isActive) return [];

  const env = input.env ?? 'STAGING';
  const issues: CourierValidationIssue[] = [];
  if (env === 'PRODUCTION') {
    if (!input.apiKey) {
      issues.push({
        field: 'apiKey',
        message: 'An API key is required to activate a production account',
      });
    }
  } else if (!input.email || !input.password) {
    issues.push({
      field: 'password',
      message: 'Email and password are required to activate a staging account',
    });
  }
  return issues;
}

/**
 * Effective credentials sent to a dry-run test/sync for the selected
 * environment. Production uses the API key (falling back to a saved one);
 * staging uses email/password and never borrows a production API key.
 */
export function resolveCourierTestCredentials(
  draft: {
    env?: CourierEnvironment | undefined;
    email?: string | null | undefined;
    password?: string | null | undefined;
    apiKey?: string | null | undefined;
    clearPassword?: boolean | undefined;
    clearApiKey?: boolean | undefined;
  },
  existing?: CourierSettingsRecord | null,
): { env: CourierEnvironment; email?: string; password?: string; apiKey?: string } {
  const env = draft.env ?? existing?.env ?? 'STAGING';
  const email = draft.email !== undefined ? draft.email?.trim() || '' : existing?.email ?? '';

  if (env === 'PRODUCTION') {
    const apiKey =
      draft.apiKey?.trim() || (!draft.clearApiKey ? existing?.apiKey?.trim() || '' : '');
    return { env, ...(apiKey ? { apiKey } : {}) };
  }

  const password =
    draft.password || (!draft.clearPassword ? existing?.password || '' : '');
  // Typed credentials only for staging; a saved production API key stays out
  // of the staging login path so environment switching cannot leak it.
  const typedApiKey = draft.apiKey?.trim() || '';
  return {
    env,
    ...(email ? { email } : {}),
    ...(password ? { password } : {}),
    ...(typedApiKey ? { apiKey: typedApiKey } : {}),
  };
}

/** Environment-specific credential completeness for the dry-run test. */
export function hasCourierTestCredentials(credentials: {
  env?: CourierEnvironment | undefined;
  email?: string;
  password?: string;
  apiKey?: string;
}): boolean {
  const env = credentials.env ?? 'STAGING';
  if (env === 'PRODUCTION') return Boolean(credentials.apiKey);
  return Boolean(credentials.email && credentials.password);
}
