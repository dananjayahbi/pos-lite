import { NextResponse } from 'next/server';

/**
 * ARGUS #1165 — unmatched API paths must answer JSON, never the HTML app
 * not-found page. A 404 HTML response is indistinguishable from a missing
 * route (e.g. the stale Turbopack manifest incident, ARGUS #180) and made a
 * whole group of stock-take action endpoints look absent to the client.
 *
 * Registered routes always win over this optional catch-all, so real handlers
 * are untouched; only genuinely unknown /api/* calls land here.
 */
function notFound() {
  return NextResponse.json(
    {
      success: false,
      error: { code: 'NOT_FOUND', message: 'API route not found' },
    },
    { status: 404 },
  );
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
export const HEAD = notFound;
