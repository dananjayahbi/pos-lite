import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getSaleById } from '@/lib/services/sale.service';
import { buildThermalReceiptHtml } from '@/lib/receipt-renderer';
import { isReprintRequest } from '@/lib/receipt-identity.core';
import { staffDisplayName } from '@/lib/utils/staff-name';

function htmlPage(title: string, message: string): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title></head><body style="font-family:sans-serif;text-align:center;padding:40px;"><h1>${title}</h1><p>${message}</p></body></html>`;
}

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user?.tenantId) {
      return new Response(htmlPage('Unauthorized', 'Please log in to view this receipt.'), {
        status: 401,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const tenantId = session.user.tenantId;
    // ARGUS #1127: the receipt exposes the same sale data as the detail
    // route, so it requires the same `sale:view` key. Being signed in to the
    // tenant is not enough to read an arbitrary sale's receipt.
    if (!hasPermission(session.user, PERMISSIONS.SALE.viewSale)) {
      return new Response(htmlPage('Forbidden', 'You do not have permission to view this receipt.'), {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const { id } = await props.params;

    let sale;
    try {
      sale = await getSaleById(tenantId, id);
    } catch {
      return new Response(htmlPage('Not Found', 'The requested sale was not found.'), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, logoUrl: true, settings: true },
    });

    if (!tenant) {
      return new Response(htmlPage('Error', 'Tenant not found.'), {
        status: 500,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const cashierName = staffDisplayName(sale.cashier?.email);
    const isReprint = isReprintRequest(new URL(request.url).searchParams.get('reprint'));
    const html = buildThermalReceiptHtml(sale, tenant, cashierName, { isReprint });

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    console.error('GET /api/store/sales/[id]/receipt error:', error);
    return new Response(htmlPage('Error', 'An unexpected error occurred.'), {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}
