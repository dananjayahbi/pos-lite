'use client';

import { formatRupee, formatShortDateTime, formatShortTime } from '@/lib/format';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Printer } from 'lucide-react';
import { CopyableText } from '@/components/shared/CopyableText';
import { saleBreakdown } from '@/lib/pos/saleBreakdown';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';
import { paymentMethodLabel } from '@/lib/sales/payment-method-label';

interface SaleLine {
  id: string;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  unitShortLabel?: string;
  discountPercent: number;
  discountAmount: number;
  lineTotalBeforeDiscount: number;
  lineTotalAfterDiscount: number;
}

interface Sale {
  id: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  deliveryCharge?: number;
  totalAmount: number;
  paymentMethod: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'SPLIT' | 'COD' | 'STORE_CREDIT' | 'EXCHANGE_CREDIT' | 'NONE' | null;
  paymentMethodNameSnapshot?: string | null;
  paymentMethodOption?: { id?: string; name?: string } | null;
  status: 'OPEN' | 'COMPLETED' | 'VOIDED';
  authorizingManagerId: string | null;
  /** Accounting date; pre-migration rows fall back to createdAt (ARGUS #82). */
  saleDate?: string | null;
  createdAt: string;
  lines: SaleLine[];
}

interface SaleDetailModalProps {
  sale: Sale | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatDateTime(dateStr: string): string {
  return formatShortDateTime(dateStr);
}

export function SaleDetailModal({
  sale,
  open,
  onOpenChange,
}: SaleDetailModalProps) {
  if (!sale) return null;

  const shortId = sale.id.slice(0, 8).toUpperCase();
  // Subtotal is already net of line discounts, so the breakdown shows only the
  // cart discount, tax and delivery — the same rows as the sale detail page.
  const breakdown = saleBreakdown({
    subtotal: sale.subtotal,
    discountAmount: sale.discountAmount,
    taxAmount: sale.taxAmount,
    deliveryCharge: sale.deliveryCharge,
    totalAmount: sale.totalAmount,
  });

  const handlePrint = () => {
    // ARGUS #472: the receipt reads the current store profile, so a history
    // reprint is explicitly marked as such.
    window.open(`/api/store/sales/${sale.id}/receipt?reprint=1`, '_blank', 'noopener');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-lg text-espresso">
            Sale {shortId}
          </DialogTitle>
          <p className="font-body text-xs text-mist-ink">
            {formatDateTime(sale.saleDate ?? sale.createdAt)}
          </p>
          <p className="font-body text-[11px] text-mist-ink">
            Entered {formatShortTime(sale.createdAt)}
          </p>
          <CopyableText value={sale.id} label="Sale ID" className="text-xs text-espresso" />
        </DialogHeader>

        {/* Status banners */}
        <div className="flex items-center gap-2 mb-2">
          {sale.status === 'VOIDED' && (
            <div className="w-full rounded-lg bg-red-50 border border-red-200 p-2 text-sm font-body text-[#9B2226]">
              This sale has been voided.
            </div>
          )}
          {sale.status === 'OPEN' && (
            <Badge className="bg-[#B7791F] text-white text-[10px]">Held</Badge>
          )}
          {sale.paymentMethod && (
            <Badge variant="secondary" className="text-[10px]">
              {sale.paymentMethodNameSnapshot?.trim() ||
                sale.paymentMethodOption?.name?.trim() ||
                paymentMethodLabel(sale.paymentMethod)}
            </Badge>
          )}
        </div>

        {/* Line items */}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="font-body text-xs">Product</TableHead>
              <TableHead className="font-body text-xs font-mono">SKU</TableHead>
              <TableHead className="font-body text-xs text-right">
                Price
              </TableHead>
              <TableHead className="font-body text-xs text-center">
                Qty
              </TableHead>
              <TableHead className="font-body text-xs text-right">
                Disc
              </TableHead>
              <TableHead className="font-body text-xs text-right">
                Total
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(sale.lines ?? []).map((line, idx) => (
              <TableRow
                key={line.id}
                className={idx % 2 === 0 ? 'bg-linen/30' : 'bg-pearl'}
              >
                <TableCell>
                  <div>
                    <p className="font-body text-xs text-espresso">
                      {line.productNameSnapshot}
                    </p>
                    <p className="font-body text-[11px] text-mist-ink">
                      {line.variantDescriptionSnapshot}
                    </p>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-[11px] text-espresso">
                  {line.sku}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {formatRupee(line.unitPrice)}
                </TableCell>
                <TableCell className="text-center font-body text-xs">
                  {formatQuantityWithUnit(line.quantity, line.unitShortLabel)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {line.discountPercent > 0 ? `${line.discountPercent}%` : '-'}
                </TableCell>
                <TableCell className="text-right font-mono text-xs font-semibold">
                  {formatRupee(line.lineTotalAfterDiscount)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {/* Totals */}
        <div className="border-t border-mist/30 pt-3 space-y-1.5">
          {breakdown.rows.map((row) => (
            <div
              key={row.key}
              className={`flex justify-between font-body text-sm ${
                row.sign === -1 ? 'text-[#9B2226]' : 'text-espresso'
              }`}
            >
              <span>{row.label}</span>
              <span className="font-mono">
                {row.sign === -1 ? '-' : ''}
                {formatRupee(row.amount)}
              </span>
            </div>
          ))}
          <div className="flex justify-between items-baseline pt-1.5 border-t border-mist/30">
            <span className="font-display text-base text-espresso font-bold">
              Total
            </span>
            <span className="font-mono text-base text-terracotta font-bold">
              {formatRupee(sale.totalAmount)}
            </span>
          </div>
        </div>

        {sale.authorizingManagerId && (
          <p className="font-body text-xs text-mist-ink mt-1">
            Cart discount authorised by a manager.
          </p>
        )}

        {/* Footer actions */}
        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-mist/30">
          <Button
            variant="outline"
            size="sm"
            onClick={handlePrint}
            disabled={sale.status !== 'COMPLETED'}
          >
            <Printer className="h-4 w-4 mr-1" />
            Print Receipt
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
