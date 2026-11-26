import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getReturnById } from '@/lib/services/return.service';
import { buildReturnReceiptHtml } from '@/lib/return-receipt-renderer';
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
    // ARGUS #1134: the receipt carries the same return data as the detail
    // route, so it takes the same management key instead of being readable by
    // any logged-in tenant user.
    if (!hasPermission(session.user, PERMISSIONS.SALE.viewSaleHistory)) {
      return new Response(htmlPage('Forbidden', 'You do not have permission to view this receipt.'), {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const { id } = await props.params;

    let returnRecord;
    try {
      returnRecord = await getReturnById(tenantId, id);
    } catch {
      return new Response(htmlPage('Not Found', 'The requested return was not found.'), {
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

    const cashierName = returnRecord.initiatedBy
      ? staffDisplayName(returnRecord.initiatedBy.email)
      : 'Unknown';
    const managerName = returnRecord.authorizedBy
      ? staffDisplayName(returnRecord.authorizedBy.email)
      : 'Unknown';

    // ARGUS #101: the receipt must name the tender actually collected (a QR
    // sale is not a card). Payment legs are the source of truth; tenant-scope
    // them through the original sale relation.
    const payments = await prisma.payment.findMany({
      where: { sale: { id: returnRecord.originalSaleId, tenantId } },
      select: { method: true },
      orderBy: { createdAt: 'asc' },
    });
    const receiptData = {
      ...returnRecord,
      originalSale: {
        ...returnRecord.originalSale,
        payments,
      },
    };
    const html = buildReturnReceiptHtml(receiptData, tenant, cashierName, managerName, {
      isReprint: isReprintRequest(new URL(request.url).searchParams.get('reprint')),
    });

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        // The tenant logo is hosted on the same app (or an external CDN), so
        // images must be allowed for the branded header; everything else stays
        // locked down.
        'Content-Security-Policy':
          "default-src 'none'; img-src 'self' data: blob: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    console.error('GET /api/store/returns/[id]/receipt error:', error);
    return new Response(htmlPage('Error', 'An unexpected error occurred.'), {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}
