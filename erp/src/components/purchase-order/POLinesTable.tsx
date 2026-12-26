'use client';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatRupee } from '@/lib/format';

import type { POLine } from './poTypes';

/** Read-only order lines, including the per-line total a buyer actually checks. */
export function POLinesTable({ lines }: { lines: POLine[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Order Lines</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-lg border border-sand/30 bg-pearl">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>SKU / Unit</TableHead>
                <TableHead className="text-center">Ordered</TableHead>
                <TableHead className="text-center">Received</TableHead>
                <TableHead className="text-right">Expected Cost</TableHead>
                <TableHead className="text-right">Line Total</TableHead>
                <TableHead className="text-right">Actual Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => {
                const isRawMaterial = line.lineType === 'RAW_MATERIAL';
                const unit = isRawMaterial
                  ? line.variantDescriptionSnapshot
                  : line.variant?.unitShortLabel ?? '';
                const orderedQty = Number(line.orderedQty);
                const receivedQty = Number(line.receivedQty);
                return (
                  <TableRow key={line.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-espresso">{line.productNameSnapshot}</p>
                        <Badge
                          variant="secondary"
                          className={
                            isRawMaterial
                              ? 'bg-terracotta/10 text-terracotta hover:bg-terracotta/10'
                              : 'bg-linen text-espresso hover:bg-linen'
                          }
                        >
                          {isRawMaterial ? 'Raw Material' : 'Product'}
                        </Badge>
                      </div>
                      <p className="text-xs text-mist-ink">
                        {isRawMaterial ? 'Raw material' : line.variantDescriptionSnapshot}
                      </p>
                    </TableCell>
                    <TableCell className="font-mono text-sm">
                      {isRawMaterial
                        ? unit
                        : `${line.variant?.sku ?? line.variantDescriptionSnapshot}${
                            unit ? ` · ${unit}` : ''
                          }`}
                    </TableCell>
                    <TableCell className="text-center">
                      {orderedQty}
                      {unit ? ` ${unit}` : ''}
                    </TableCell>
                    <TableCell className="text-center">
                      <span className={receivedQty > 0 ? 'text-green-600' : ''}>
                        {receivedQty}
                        {unit ? ` ${unit}` : ''} / {orderedQty}
                        {unit ? ` ${unit}` : ''}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatRupee(line.expectedCostPrice)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatRupee(Number(line.expectedCostPrice) * orderedQty)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {line.actualCostPrice != null ? formatRupee(line.actualCostPrice) : '-'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
