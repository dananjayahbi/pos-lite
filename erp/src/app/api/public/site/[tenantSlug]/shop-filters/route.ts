/**
 * GET /api/public/site/[tenantSlug]/shop-filters
 *
 * Returns the curated set of filter options for the storefront shop panel:
 *   - concerns: the HealthConcern taxonomy (value + display label)
 *   - forms:    the distinct non-null variant `form` values in the catalog
 *
 * The storefront uses this to render the health-concern and product-form
 * filter controls from the actual catalog rather than hardcoded lists.
 * Caches for 60s on the edge.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listHealthConcerns } from '@/lib/services/healthConcerns.service';
import {
  errorWithCors,
  handleCorsPreflight,
  jsonWithCors,
} from '@/lib/api/cors';

interface RouteContext {
  params: Promise<{ tenantSlug: string }>;
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  return handleCorsPreflight(request);
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { tenantSlug } = await context.params;

  if (!tenantSlug || tenantSlug.length > 64) {
    return errorWithCors(request, 400, 'Invalid tenant slug');
  }

  const tenant = await prisma.tenant.findFirst({
    where: { slug: tenantSlug, deletedAt: null },
    select: { id: true, status: true },
  });

  if (!tenant) {
    return errorWithCors(request, 404, 'Tenant not found');
  }

  if (tenant.status === 'SUSPENDED' || tenant.status === 'CANCELLED') {
    return errorWithCors(request, 403, 'Storefront unavailable');
  }

  // Tenant health concerns (default taxonomy + custom additions/renames).
  const concernRows = await listHealthConcerns(tenant.id);
  const concerns = concernRows.map((concern) => ({
    value: concern.name,
    label: concern.name,
  }));

  // Distinct non-null forms from live variants, excluding archived products.
  const formRows = await prisma.productVariant.findMany({
    where: {
      tenantId: tenant.id,
      deletedAt: null,
      form: { not: null },
      product: { isArchived: false, deletedAt: null, showOnWebsite: true },
    },
    select: { form: true },
    distinct: ['form'],
    orderBy: { form: 'asc' },
  });

  const forms = formRows
    .map((r) => r.form)
    .filter((f): f is string => typeof f === 'string' && f.trim().length > 0);

  return jsonWithCors(
    request,
    { concerns, forms },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    },
  );
}
