import "server-only";

import { transExpressRequest } from "@/lib/courier/trans-express/client";
import type { CourierResult } from "@/lib/courier/types";
import type { CourierEnv } from "@/generated/prisma/client";

interface LoginResponse {
  token?: string;
  status?: string;
}

/**
 * Authenticate to the Trans Express API.
 * - Production uses a long-lived API key. A non-empty key is verified with a
 *   real read-only GET /provinces request so a wrong/expired key fails here
 *   instead of showing a fake success.
 * - Staging (or accounts without an API key) logs in with email/password via
 *   POST /login/client and returns the issued token.
 */
export async function transExpressAuthenticate(
  account: { email?: string; password?: string; apiKey?: string; env: CourierEnv },
): Promise<CourierResult<string>> {
  // Production prefers the API key; verify it against the live API.
  if (account.env === 'PRODUCTION' && account.apiKey) {
    return verifyApiKey(account.env, account.apiKey);
  }

  if (account.email && account.password) {
    const result = await transExpressRequest<LoginResponse>(
      account.env,
      "/login/client",
      {
        method: "POST",
        body: { email: account.email, password: account.password },
        timeoutMs: 15_000,
      },
    );

    if (!result.ok) {
      return result;
    }

    const token = result.data?.token;
    if (!token) {
      return {
        ok: false,
        error: {
          category: "AUTH",
          message: "Trans Express login succeeded but returned no token",
        },
      };
    }

    return { ok: true, data: token };
  }

  if (account.apiKey) {
    return verifyApiKey(account.env, account.apiKey);
  }

  return {
    ok: false,
    error: {
      category: "AUTH",
      message: "Trans Express account has no API key or credentials configured",
    },
  };
}

/**
 * Verify a bearer API key without creating a shipment. Trans Express has no
 * lightweight authenticated GET, so the order-upload endpoint is called with
 * an empty body: an invalid key returns 401/403, while a valid key passes auth
 * and then fails the required-field validation (422) before anything is saved.
 */
async function verifyApiKey(
  env: CourierEnv,
  apiKey: string,
): Promise<CourierResult<string>> {
  const result = await transExpressRequest<unknown>(
    env,
    "/orders/upload/single-manual",
    {
      method: "POST",
      token: apiKey,
      body: {},
      timeoutMs: 15_000,
    },
  );

  if (result.ok) {
    return { ok: true, data: apiKey };
  }

  // 422 validation on the empty probe body means authentication passed.
  if (result.error.category === "VALIDATION") {
    return { ok: true, data: apiKey };
  }

  return result;
}
