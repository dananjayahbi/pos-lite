'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatRupee, formatShortDateTime } from '@/lib/format';
import { useReportContext } from '@/lib/reports/ReportContext';

interface DamagedStockRow {
  id: string;
  returnRef: string;
  originalSaleRef: string;
  productName: string;
  variantLabel: string;
  sku: string;
  quantity: number;
  unitCost: string;
  totalValue: string;
  reason: string;
  refundMethod: string;
  createdAt: string;
}

interface DamagedStockData {
  rows: DamagedStockRow[];
  totals: {
    items: number;
    quantity: number;
    value: string;
  };
  period: { from: string; to: string };
}

function toYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultFrom(): string {
  const date = new Date();
  date.setDate(date.getDate() - 29);
  return toYMD(date);
}

export default function DamagedStockClient() {
  const searchParams = useSearchParams();
  const { setReportData } = useReportContext();
  const from = searchParams.get('from') ?? defaultFrom();
  const to = searchParams.get('to') ?? toYMD(new Date());

  const { data, isLoading, error } = useQuery<DamagedStockData>({
    queryKey: ['damaged-stock', from, to],
    queryFn: async () => {
      const res = await fetch(
        `/api/reports/damaged-stock?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      const json = (await res.json()) as {
        success: boolean;
        data?: DamagedStockData;
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? 'Failed to fetch report');
      }
      return json.data;
    },
  });

  useEffect(() => {
    if (!data) return;
    setReportData(
      data.rows.map((row) => ({
        Date: formatShortDateTime(row.createdAt),
        'Return Ref': row.returnRef,
        'Sale Ref': row.originalSaleRef,
        Product: row.productName,
        Variant: row.variantLabel,
        SKU: row.sku,
        'Damaged Qty': row.quantity,
        'Unit Cost': row.unitCost,
        'Total Value': row.totalValue,
        Reason: row.reason,
      })),
    );
  }, [data, setReportData]);

  if (isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-8 w-56" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 text-sm text-[#9B2226]">
        Failed to load report: {error instanceof Error ? error.message : 'Unknown error'}
      </div>
    );
  }

  const rows = data?.rows ?? [];
  const totals = data?.totals ?? { items: 0, quantity: 0, value: '0.00' };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="font-display text-espresso text-2xl font-bold">Damaged Stock</h1>
        <p className="font-body text-sand-ink mt-1 text-sm">
          Returned items marked as not restocked, valued at the original sale cost (fallback:
          current cost).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="font-body text-mist-ink text-xs">Damaged return lines</p>
          <p className="font-display text-espresso mt-1 text-2xl font-bold">{totals.items}</p>
        </Card>
        <Card className="p-4">
          <p className="font-body text-mist-ink text-xs">Damaged units</p>
          <p className="font-display text-espresso mt-1 text-2xl font-bold">
            {totals.quantity}
          </p>
        </Card>
        <Card className="p-4">
          <p className="font-body text-mist-ink text-xs">Damaged stock value</p>
          <p className="font-display text-espresso mt-1 text-2xl font-bold">
            {formatRupee(totals.value)}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <p className="font-body text-mist-ink p-8 text-center text-sm">
            No damaged (not restocked) returns in this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-linen">
                  <TableHead>Date</TableHead>
                  <TableHead>Return</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Variant / SKU</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit Cost</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-body whitespace-nowrap text-xs">
                      {formatShortDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.returnRef}
                      <span className="text-mist-ink block font-body">
                        Sale {row.originalSaleRef}
                      </span>
                    </TableCell>
                    <TableCell className="font-body text-sm">{row.productName}</TableCell>
                    <TableCell className="font-body text-xs">
                      {row.variantLabel}
                      <span className="text-mist-ink block">{row.sku}</span>
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm">{row.quantity}</TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatRupee(row.unitCost)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm font-semibold">
                      {formatRupee(row.totalValue)}
                    </TableCell>
                    <TableCell className="font-body max-w-56 text-xs">{row.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      <p className="font-body text-mist-ink text-xs">
        These damaged returns keep their cost in COGS in Profit &amp; Loss, so this value is not
        double counted as an extra expense.
      </p>
    </div>
  );
}
