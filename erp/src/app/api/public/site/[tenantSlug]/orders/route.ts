/**
 * POST /api/public/site/[tenantSlug]/orders
 *
 * Public order placement from the website checkout. Creates a `Delivery`
 * (source = WEBSITE_CHECKOUT, status = PLACED) + shipping address so the order
 * appears immediately in the ERP Orders page. No auth — CORS-enabled, tenant
 * resolved by slug, delivery module gated.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  errorWithCors,
  handleCorsPreflight,
  jsonWithCors,
} from '@/lib/api/cors';
import { isModuleEnabled } from '@/lib/feature-guard';
import { createWebsiteOrder, InvalidOrderQuantityError } from '@/lib/services/order.service';
import { buildOrderPayherePayload } from '@/lib/services/order-payment.service';
import { revalidateTenantStorefront } from '@/lib/revalidate-website';
import { WebsiteCheckoutSchema } from '@/lib/validators/checkout.validators';

interface RouteContext {
  params: Promise<{ tenantSlug: string }>;
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  return handleCorsPreflight(request);
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { tenantSlug } = await context.params;

  if (!tenantSlug || tenantSlug.length > 64) {
    return errorWithCors(request, 400, 'Invalid tenant slug');
  }

  const tenant = await prisma.tenant.findFirst({
    where: { slug: tenantSlug, deletedAt: null },
    select: { id: true, name: true, status: true, settings: true },
  });

  if (!tenant) {
    return errorWithCors(request, 404, 'Tenant not found');
  }
  if (tenant.status === 'SUSPENDED') {
    return errorWithCors(request, 403, 'Storefront unavailable');
  }
  if (!isModuleEnabled((tenant.settings ?? {}) as Record<string, unknown>, 'delivery')) {
    return errorWithCors(request, 409, 'Delivery ordering is not enabled');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorWithCors(request, 400, 'Invalid JSON body');
  }

  const parsed = WebsiteCheckoutSchema.safeParse(body);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return jsonWithCors(request, { success: false, error: 'Validation failed', details: errors }, { status: 422 });
  }

  try {
    const result = await createWebsiteOrder(tenant.id, parsed.data);

    // For card orders, build the PayHere redirect payload so the storefront
    // can submit the customer to the gateway. COD orders need no payload.
    //
    // The customer's real contact details go to the gateway (PayHere validates
    // the email/phone, and HelaPay fails without valid ones); the delivery's
    // own address and line items price and itemise the payment.
    let payment: { payhereUrl: string; payload: Record<string, string> } | undefined;
    if (parsed.data.paymentMethod === 'CARD') {
      const order = await prisma.delivery.findUnique({
        where: { id: result.deliveryId },
        select: {
          id: true,
          codAmount: true,
          shippingFee: true,
          orderRef: true,
          tenantId: true,
          status: true,
          itemCount: true,
          address: {
            select: {
              fullName: true,
              phone: true,
              phone2: true,
              email: true,
              addressLine1: true,
              addressLine2: true,
              cityName: true,
            },
          },
          lines: {
            select: {
              productNameSnapshot: true,
              skuSnapshot: true,
              quantity: true,
              unitPrice: true,
            },
          },
        },
      });

      if (order) {
        const addressLine = [order.address?.addressLine1, order.address?.addressLine2]
          .filter(Boolean)
          .join(', ');
        const built = buildOrderPayherePayload(
          order,
          { id: tenant.id, slug: tenantSlug, name: tenant.name },
          {
            fullName: order.address?.fullName ?? parsed.data.fullName,
            email: order.address?.email ?? parsed.data.email ?? '',
            phone: order.address?.phone ?? parsed.data.phone,
            address: addressLine || parsed.data.addressLine1,
            city: order.address?.cityName ?? parsed.data.cityName,
          },
        );

        // A null payload means the gateway is not configured. Switch the order
        // to COD rather than leaving a CARD/PENDING order that dispatch will
        // always reject ("payment not settled").
        if (built) {
          payment = built;
        } else {
          await prisma.delivery.update({
            where: { id: order.id },
            data: { paymentMethod: 'COD', paymentStatus: 'PENDING' },
          });
          await prisma.deliveryEvent.create({
            data: {
              tenantId: tenant.id,
              deliveryId: order.id,
              status: order.status,
              source: 'INTERNAL',
              remarks: 'Card payment unavailable - order switched to cash on delivery',
            },
          });
          console.warn(
            '[POST /api/public/site/[tenantSlug]/orders] CARD requested but PayHere is not configured - order switched to COD',
          );
        }
      }
    }

    // Purge the storefront's product/catalog caches so availability & any
    // stock-derived data reflects the new order. Best-effort — never fail
    // the order placement if revalidation is unavailable.
    try {
      await revalidateTenantStorefront(tenant.id, { catalog: true });
    } catch (revalidateErr) {
      console.warn('[POST /api/public/site/[tenantSlug]/orders] Revalidation warning:', revalidateErr);
    }

    return jsonWithCors(
      request,
      { success: true, data: { ...result, payment } },
      { status: 201 },
    );
  } catch (error) {
    console.error('POST /api/public/site/[tenantSlug]/orders error:', error);
    // M28-01: a line that could not be reserved is a typed 409, not a 500.
    const message = error instanceof Error ? error.message : '';
    if (error instanceof InvalidOrderQuantityError) {
      return errorWithCors(request, 400, error.message);
    }
    if (message === 'OUT_OF_STOCK') {
      return errorWithCors(request, 409, 'One or more items are out of stock');
    }
    // ARGUS #292: a missing rate card blocks order creation instead of silently
    // pricing shipping at zero.
    if (message === 'SHIPPING_NOT_CONFIGURED') {
      return errorWithCors(
        request,
        409,
        'Shipping is not configured for this store. Please contact the store before ordering.',
      );
    }
    return errorWithCors(request, 500, 'An unexpected error occurred');
  }
}
