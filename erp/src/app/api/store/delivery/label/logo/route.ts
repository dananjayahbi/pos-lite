import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireDeliveryAuth } from '@/lib/api/delivery-route';
import { prepareWaybillLogo } from '@/lib/delivery/logo-image';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOGO_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_LOGOS = 32;
/** Processed logos keyed by tenant + stored URL; logos change rarely. */
const logoCache = new Map<string, { png: Buffer; expiresAt: number }>();

const LogoUrlSchema = z.string().url().refine(
  (value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'https:' || protocol === 'http:';
  },
  { message: 'Logo URL must use http or https' },
);

/**
 * Same-origin, trimmed Store Profile logo for the printed waybill.
 *
 * Browsers cannot read pixels from the public R2 bucket (it sends no CORS
 * headers) and the stored logo may contain a large blank canvas. This route
 * reads only the signed-in tenant's own logo and returns print-ready PNG.
 * The raw stored URL is never accepted from the caller, so it cannot be used
 * as an open image proxy.
 */
export async function GET() {
  const guard = await requireDeliveryAuth(PERMISSIONS.DELIVERY.viewDelivery);
  if (!guard.ok) return guard.response;

  const tenant = await prisma.tenant.findUnique({
    where: { id: guard.tenantId },
    select: { logoUrl: true },
  });
  const parsedLogoUrl = LogoUrlSchema.safeParse(tenant?.logoUrl);
  if (!parsedLogoUrl.success) {
    return new NextResponse('No store logo configured', { status: 404 });
  }

  const cacheKey = `${guard.tenantId}:${parsedLogoUrl.data}`;
  const cached = logoCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return new NextResponse(new Uint8Array(cached.png), {
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(cached.png.byteLength),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  if (cached) logoCache.delete(cacheKey);

  try {
    const upstream = await fetch(parsedLogoUrl.data, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (!upstream.ok) {
      return new NextResponse('Store logo is unavailable', { status: 404 });
    }
    const contentType = upstream.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return new NextResponse('Store logo is not an image', { status: 404 });
    }
    const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
    if (declaredLength > MAX_LOGO_BYTES) {
      return new NextResponse('Store logo is too large', { status: 413 });
    }
    const source = Buffer.from(await upstream.arrayBuffer());
    if (source.byteLength === 0 || source.byteLength > MAX_LOGO_BYTES) {
      return new NextResponse('Store logo is too large', { status: 413 });
    }

    const png = await prepareWaybillLogo(source);
    if (logoCache.size >= MAX_CACHED_LOGOS) {
      const oldest = logoCache.keys().next().value;
      if (oldest !== undefined) logoCache.delete(oldest);
    }
    logoCache.set(cacheKey, { png, expiresAt: Date.now() + LOGO_CACHE_TTL_MS });
    return new NextResponse(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(png.byteLength),
        // Private to the signed-in tenant and keyed by logo URL in the label.
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('GET /api/store/delivery/label/logo error:', error);
    return new NextResponse('Store logo is unavailable', { status: 404 });
  }
}
