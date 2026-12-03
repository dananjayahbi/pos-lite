"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useReportContext } from "@/lib/reports/ReportContext";
import { formatRupee } from "@/lib/format";
import { resolveReportErrorMessage } from "@/lib/reports/reportError";
import { buildSalesExportRows } from "@/lib/reports/reportRows";
import { salesProductLabel, topRevenueProducts } from "@/lib/reports/sales-report";

// ── Helpers ──────────────────────────────────────────────────────

function defaultFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 29);
  return toYMD(d);
}

function defaultTo(): string {
  return toYMD(new Date());
}

function toYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fmtCurrency(val: string | number): string {
  return formatRupee(val);
}

// ── Types ────────────────────────────────────────────────────────

interface ProductRow {
  variantId: string;
  productName: string;
  variantDescription: string;
  unitsSold: number;
  returnedUnits: number;
  netUnits: number;
  grossRevenue: string;
  returns: string;
  netRevenue: string;
  pctOfTotal: string;
}

interface SalesTotals {
  totalUnits: number;
  totalReturnedUnits: number;
  totalNetUnits: number;
  grossRevenue: string;
  totalReturns: string;
  netRevenue: string;
  /** Sum of the displayed row percentages (ARGUS #439). */
  pctOfTotal?: string;
}

interface SalesData {
  products: ProductRow[];
  totals: SalesTotals;
}

interface SalesResponse {
  success: boolean;
  data: SalesData;
  error?: { code: string; message: string };
}

// ── Fetch ────────────────────────────────────────────────────────

async function fetchSales(from: string, to: string): Promise<SalesData> {
  const res = await fetch(
    `/api/reports/sales?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
  // ARGUS #442: read the envelope on non-2xx too, so a typed 403/500 message is
  // shown instead of a generic "Failed to fetch report".
  const json = (await res.json().catch(() => null)) as SalesResponse | null;
  if (!res.ok) throw new Error(resolveReportErrorMessage(res.status, json));
  if (!json?.success) throw new Error(json?.error?.message ?? "Unknown error");
  return json.data;
}

// ── Sort Logic ───────────────────────────────────────────────────

type SortKey = "unitsSold" | "grossRevenue" | "netRevenue";
type SortDir = "asc" | "desc";

function sortProducts(
  products: ProductRow[],
  key: SortKey,
  dir: SortDir,
): ProductRow[] {
  return [...products].sort((a, b) => {
    const av = key === "unitsSold" ? a.unitsSold : parseFloat(a[key]);
    const bv = key === "unitsSold" ? b.unitsSold : parseFloat(b[key]);
    return dir === "asc" ? av - bv : bv - av;
  });
}

/** Chart labels must be unique per variant, not just per product. */
function productChartLabel(row: ProductRow): string {
  return salesProductLabel(row);
}

// ── Component ────────────────────────────────────────────────────

export default function SalesReportClient() {
  const searchParams = useSearchParams();
  const from = searchParams.get("from") ?? defaultFrom();
  const to = searchParams.get("to") ?? defaultTo();
  const { setReportData, setReportStatus } = useReportContext();

  const [sortKey, setSortKey] = useState<SortKey>("netRevenue");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["sales-report", from, to],
    queryFn: () => fetchSales(from, to),
  });

  const sorted = useMemo(() => {
    if (!data) return [];
    return sortProducts(data.products, sortKey, sortDir);
  }, [data, sortKey, sortDir]);

  // ARGUS #439: chart only products with positive revenue, so a zero-value
  // variant cannot render as a 0-width "top" bar.
  const top10 = useMemo(() => topRevenueProducts(sorted, 10), [sorted]);
  const maxBar = useMemo(() => {
    if (top10.length === 0) return 1;
    return Math.max(...top10.map((p) => parseFloat(p.netRevenue)), 1);
  }, [top10]);

  const totalPct = useMemo(() => {
    if (data?.totals.pctOfTotal) return data.totals.pctOfTotal;
    return data
      ? data.products
          .reduce((sum, p) => sum + (parseFloat(p.pctOfTotal) || 0), 0)
          .toFixed(2)
      : "0.00";
  }, [data]);

  // Push data to ReportContext for export
  useEffect(() => {
    if (!data) return;
    setReportData(buildSalesExportRows(data));
  }, [data, setReportData]);

  // ARGUS #442: a failed request hides the layout's Export/Save controls; a
  // retry puts them back when rows arrive.
  useEffect(() => {
    if (error) setReportStatus("error");
    else if (isLoading) setReportStatus("loading");
  }, [error, isLoading, setReportStatus]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function sortIndicator(key: SortKey) {
    if (sortKey !== key) return " ↕";
    return sortDir === "asc" ? " ↑" : " ↓";
  }

  if (isLoading) return <LoadingSkeleton />;

  if (error) {
    return (
      <div className="mx-auto max-w-xl p-6 text-center">
        <p className="text-red-600">Failed to load report: {error.message}</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            void refetch();
          }}
        >
          <RefreshCw className="mr-1 h-4 w-4" />
          Retry
        </Button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      {/* ── Summary Cards ─────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Total Units Sold" value={String(data.totals.totalUnits)} />
        <StatCard
          label="Gross Revenue"
          value={fmtCurrency(data.totals.grossRevenue)}
        />
        <StatCard
          label="Returns"
          value={fmtCurrency(data.totals.totalReturns)}
          negative
        />
        <StatCard
          label="Net Revenue"
          value={fmtCurrency(data.totals.netRevenue)}
        />
      </div>

      {/* ── Top 10 Bar Chart ──────────────────────────────── */}
      {top10.length > 0 && (
        <Card>
          <CardHeader className="bg-mist rounded-t-lg">
            <CardTitle className="text-espresso text-base">
              Top 10 Products by Net Revenue
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="space-y-2">
              {top10.map((item) => (
                <div key={item.variantId} className="flex items-center gap-3">
                  <span className="w-64 truncate text-sm text-espresso" title={productChartLabel(item)}>
                    {productChartLabel(item)}
                  </span>
                  <div className="flex-1 bg-pearl rounded-full h-6">
                    <div
                      className="h-6 rounded-full"
                      style={{
                        width: `${(parseFloat(item.netRevenue) / maxBar) * 100}%`,
                        backgroundColor: "#A48374",
                      }}
                    />
                  </div>
                  <span className="w-28 text-right font-mono text-sm">
                    {fmtCurrency(item.netRevenue)}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Data Table ────────────────────────────────────── */}
      <Card>
        <CardHeader className="bg-mist rounded-t-lg">
          <CardTitle className="text-espresso text-base">
            Sales by Product
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {sorted.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground">
              No sales data for this date range.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Variant</TableHead>
                  <TableHead
                    className="text-right cursor-pointer select-none"
                    onClick={() => toggleSort("unitsSold")}
                  >
                    Units Sold{sortIndicator("unitsSold")}
                  </TableHead>
                  <TableHead className="text-right">Returned Qty</TableHead>
                  <TableHead className="text-right">Net Units</TableHead>
                  <TableHead
                    className="text-right cursor-pointer select-none"
                    onClick={() => toggleSort("grossRevenue")}
                  >
                    Gross Revenue{sortIndicator("grossRevenue")}
                  </TableHead>
                  <TableHead className="text-right">Returns</TableHead>
                  <TableHead
                    className="text-right cursor-pointer select-none"
                    onClick={() => toggleSort("netRevenue")}
                  >
                    Net Revenue{sortIndicator("netRevenue")}
                  </TableHead>
                  <TableHead className="text-right">% of Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((p) => (
                  <TableRow key={p.variantId}>
                    <TableCell className="font-medium">
                      {p.productName}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {p.variantDescription}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {p.unitsSold}
                    </TableCell>
                    <TableCell className="text-right font-mono text-red-600">
                      {p.returnedUnits}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {p.netUnits}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {fmtCurrency(p.grossRevenue)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-red-600">
                      {parseFloat(p.returns) > 0
                        ? `-${fmtCurrency(p.returns)}`
                        : fmtCurrency(p.returns)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {fmtCurrency(p.netRevenue)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {p.pctOfTotal}%
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="font-semibold">
                  <TableCell colSpan={2}>Grand Total</TableCell>
                  <TableCell className="text-right font-mono">
                    {data.totals.totalUnits}
                  </TableCell>
                  <TableCell className="text-right font-mono text-red-600">
                    {data.totals.totalReturnedUnits}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {data.totals.totalNetUnits}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {fmtCurrency(data.totals.grossRevenue)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-red-600">
                    {parseFloat(data.totals.totalReturns) > 0
                      ? `-${fmtCurrency(data.totals.totalReturns)}`
                      : fmtCurrency(data.totals.totalReturns)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {fmtCurrency(data.totals.netRevenue)}
                  </TableCell>
                  <TableCell className="text-right font-mono">{totalPct}%</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Sub-components ───────────────────────────────────────────────

function StatCard({
  label,
  value,
  negative,
}: {
  label: string;
  value: string;
  negative?: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p
          className={`mt-1 text-lg font-semibold font-mono ${negative ? "text-red-600" : "text-espresso"}`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

function LoadingSkeleton() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="p-4">
              <Skeleton className="h-4 w-24 mb-2" />
              <Skeleton className="h-6 w-32" />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardContent className="p-4">
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}
