import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/lib/auth';
import { denialRouteFor, hasPermissionPage } from '@/lib/auth/page-guards';
import { getSaleById } from '@/lib/services/sale.service';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatRupee, formatShortDateTime } from '@/lib/format';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { paymentMethodLabel } from '@/lib/sales/payment-method-label';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDateTime(date: Date | string | null): string {
  if (!date) return '-';
  return formatShortDateTime(date);
}

function SaleStatusBadge({ status }: { status: string }) {
  const variants: Record<string, string> = {
    COMPLETED: 'bg-green-100 text-green-800 hover:bg-green-100',
    OPEN: 'bg-blue-100 text-blue-800 hover:bg-blue-100',
    VOIDED: 'bg-red-100 text-red-800 hover:bg-red-100',
    ON_HOLD: 'bg-amber-100 text-amber-800 hover:bg-amber-100',
  };
  return (
    <Badge className={variants[status] ?? 'bg-slate-100 text-slate-700 hover:bg-slate-100'}>
      {status.replace(/_/g, ' ')}
    </Badge>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default async function SaleDetailPage({ params }: { params: Promise<{ saleId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const tenantId = session.user.tenantId;
  if (!tenantId) redirect(denialRouteFor(session.user));

  // XC-03: same key as the sales list page — the detail view is part of the
  // same management ledger, so the two pages cannot drift apart.
  if (!hasPermissionPage(session.user, PERMISSIONS.SALE.viewSaleHistory)) {
    redirect('/dashboard');
  }

  const { saleId } = await params;

  let sale: Awaited<ReturnType<typeof getSaleById>>;
  try {
    sale = await getSaleById(tenantId, saleId);
  } catch {
    notFound();
  }

  const subtotal = Number(sale.subtotal);
  const discountAmount = Number(sale.discountAmount);
  const taxAmount = Number(sale.taxAmount);
  const totalAmount = Number(sale.totalAmount);
  const changeGiven = sale.changeGiven != null ? Number(sale.changeGiven) : null;
  // ARGUS #1130: change alone cannot be reconciled. Cash received is the cash
  // tender applied to the sale plus the change handed back; without a recorded
  // cash leg the change figure is not shown at all.
  const cashTendered = sale.payments
    .filter((payment) => payment.method === 'CASH')
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const cashReceived =
    changeGiven != null && changeGiven > 0 && cashTendered > 0
      ? cashTendered + changeGiven
      : null;

  return (
    <div className="space-y-6 p-6">
      {/* Back link */}
      <Link
        href="/sales"
        className="text-sand-ink hover:text-espresso inline-flex items-center gap-1.5 text-sm transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Sales
      </Link>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-espresso text-2xl font-bold">Sale Detail</h1>
          <p className="text-sand-ink mt-1 font-mono text-xs">{sale.id}</p>
        </div>
        <SaleStatusBadge status={sale.status} />
      </div>

      {/* Meta */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="border-mist rounded-xl border bg-white px-4 py-3">
          <p className="text-sand-ink text-xs">Cashier</p>
          <p className="text-espresso mt-1 truncate text-sm font-medium">{staffDisplayName(sale.cashier.email)}</p>
        </div>
        <div className="border-mist rounded-xl border bg-white px-4 py-3">
          <p className="text-sand-ink text-xs">Customer</p>
          {sale.customer ? (
            <>
              <p className="text-espresso mt-1 truncate text-sm font-medium">{sale.customer.name}</p>
              <p className="text-sand-ink font-mono text-xs">{sale.customer.phone}</p>
            </>
          ) : (
            <p className="text-sand-ink mt-1 text-sm font-medium italic">Walk-in / Guest</p>
          )}
        </div>
        <div className="border-mist rounded-xl border bg-white px-4 py-3">
          <p className="text-sand-ink text-xs">Selling date</p>
          <p className="text-espresso mt-1 text-sm font-medium">
            {formatDateTime(sale.saleDate ?? sale.createdAt)}
          </p>
        </div>
        <div className="border-mist rounded-xl border bg-white px-4 py-3">
          <p className="text-sand-ink text-xs">Shift</p>
          {sale.shift ? (
            <>
              <p className="text-espresso mt-1 font-mono text-xs">
                {sale.shift.id.slice(-8).toUpperCase()}
              </p>
              <p className="text-sand-ink text-xs capitalize">{sale.shift.status.toLowerCase()}</p>
            </>
          ) : (
            <p className="text-espresso mt-1 text-sm font-medium">Management sale</p>
          )}
        </div>
        {sale.status === 'VOIDED' && (
          <>
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-xs text-red-700">Voided by</p>
              <p className="mt-1 truncate text-sm font-medium text-red-900">
                {sale.voidedBy ? staffDisplayName(sale.voidedBy.email) : 'Not recorded'}
              </p>
              <p className="text-xs text-red-700/80">
                {sale.voidedAt ? formatDateTime(sale.voidedAt) : 'Time not recorded'}
              </p>
            </div>
          </>
        )}
        {sale.authorizingManager && (
          <div className="border-mist rounded-xl border bg-white px-4 py-3">
            <p className="text-sand-ink text-xs">Authorized by</p>
            <p className="text-espresso mt-1 truncate text-sm font-medium">
              {staffDisplayName(sale.authorizingManager.email)}
            </p>
          </div>
        )}
      </div>

      {/* Line items */}
      <section className="border-mist/60 overflow-hidden rounded-2xl border bg-white shadow-sm">
        <div className="border-mist border-b px-5 py-3">
          <h2 className="text-espresso text-sm font-semibold">Items</h2>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead className="text-right">Unit Price</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Discount</TableHead>
              <TableHead className="text-right">Line Total</TableHead>
              <TableHead className="text-right">Returned</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sale.lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell>
                  <p className="text-espresso font-medium">{line.productNameSnapshot}</p>
                  <p className="text-sand-ink text-xs">{line.variantDescriptionSnapshot}</p>
                </TableCell>
                <TableCell className="text-sand-ink font-mono text-xs">{line.sku}</TableCell>
                <TableCell className="text-right font-mono text-sm">
                  {formatRupee(Number(line.unitPrice))}
                </TableCell>
                <TableCell className="text-right text-sm">{line.quantity}</TableCell>
                <TableCell className="text-right text-sm">
                  {Number(line.discountPercent) > 0 ? `${Number(line.discountPercent)}%` : '-'}
                </TableCell>
                <TableCell className="text-espresso text-right font-mono text-sm font-medium">
                  {formatRupee(Number(line.lineTotalAfterDiscount))}
                </TableCell>
                <TableCell className="text-sand-ink text-right text-sm">
                  {line.returnedQuantity > 0 ? (
                    <span className="text-terracotta">{line.returnedQuantity}</span>
                  ) : (
                    '-'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      {/* Payments */}
      {sale.payments.length > 0 && (
        <section className="border-mist/60 overflow-hidden rounded-2xl border bg-white shadow-sm">
          <div className="border-mist border-b px-5 py-3">
            <h2 className="text-espresso text-sm font-semibold">Payments</h2>
            {sale.status === 'VOIDED' && (
              <p className="mt-1 text-xs text-[#9B2226]">
                This sale was voided. The tenders below were reversed and are no longer collected.
              </p>
            )}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Reference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sale.payments.map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell className="text-espresso font-medium">
                    {payment.paymentMethodNameSnapshot?.trim() ||
                      paymentMethodLabel(payment.method)}
                    {sale.status === 'VOIDED' && (
                      <span className="ml-2 text-[10px] font-normal text-[#9B2226]">
                        reversed
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-espresso text-right font-mono text-sm font-medium">
                    {formatRupee(Number(payment.amount))}
                  </TableCell>
                  <TableCell className="text-sand-ink font-mono text-xs">
                    {payment.cardReferenceNumber ?? '-'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      {/* Totals */}
      <div className="flex justify-end">
        <dl className="divide-mist/40 border-mist w-full max-w-xs divide-y rounded-2xl border bg-white text-sm shadow-sm">
          <div className="flex justify-between px-5 py-2.5">
            <dt className="text-sand-ink">Subtotal</dt>
            <dd className="text-espresso font-medium">{formatRupee(subtotal)}</dd>
          </div>
          {discountAmount > 0 && (
            <div className="text-terracotta flex justify-between px-5 py-2.5">
              <dt>Discount</dt>
              <dd>−{formatRupee(discountAmount)}</dd>
            </div>
          )}
          {taxAmount > 0 && (
            <div className="flex justify-between px-5 py-2.5">
              <dt className="text-sand-ink">Tax</dt>
              <dd className="text-espresso font-medium">{formatRupee(taxAmount)}</dd>
            </div>
          )}
          {Number(sale.deliveryCharge) > 0 && (
            <div className="flex justify-between px-5 py-2.5">
              <dt className="text-sand-ink">Delivery</dt>
              <dd className="text-espresso font-medium">
                {formatRupee(Number(sale.deliveryCharge))}
              </dd>
            </div>
          )}
          <div className="flex justify-between px-5 py-3">
            <dt className="text-espresso text-base font-semibold">Total</dt>
            <dd className="text-espresso text-base font-bold">{formatRupee(totalAmount)}</dd>
          </div>
          {cashReceived != null && (
            <div className="flex justify-between px-5 py-2.5">
              <dt className="text-sand-ink">Cash Received</dt>
              <dd className="text-espresso font-medium">{formatRupee(cashReceived)}</dd>
            </div>
          )}
          {cashReceived != null && changeGiven != null && changeGiven > 0 && (
            <div className="flex justify-between px-5 py-2.5">
              <dt className="text-sand-ink">Change Given</dt>
              <dd className="text-espresso font-medium">{formatRupee(changeGiven)}</dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}
