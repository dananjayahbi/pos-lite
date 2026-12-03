"use client";

import { useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { z } from "zod";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MenuIcon,
  DownloadIcon,
  BookmarkIcon,
  FolderOpenIcon,
  FileTextIcon,
  FileSpreadsheetIcon,
  FileIcon,
  Trash2Icon,
} from "lucide-react";
import DateRangePicker from "@/components/reports/DateRangePicker";
import { DeleteConfirmDialog } from "@/components/shared/DeleteConfirmDialog";
import { ReportProvider, useReportContext } from "@/lib/reports/ReportContext";
import {
  exportToCSV,
  exportToExcel,
  exportToPDF,
  type ReportColumn,
  type ReportRow,
} from "@/lib/reports/export";
import {
  normalizeReportType,
  resolveReportColumns,
  resolveReportTitle,
  type ReportFormat,
} from "@/lib/reports/report-config";
import { formatReportDateRange } from "@/lib/reports/labels";
import { usePermissions } from "@/hooks/usePermissions";
import { PERMISSIONS, type PermissionKey } from "@/lib/constants/permissions";
import {
  buildSavedReportHref,
  savedReportDownloadHref,
} from "@/lib/reports/savedReportLink.core";
import { buildSavedReportRequest } from "@/lib/reports/savedReportPayload.core";

// ── Date helper ─────────────────────────────────────────────────

function toYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function defaultFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 29);
  return toYMD(d);
}

function defaultTo(): string {
  return toYMD(new Date());
}

// ── Nav items ───────────────────────────────────────────────────

interface NavItem {
  label: string;
  href: string;
  permission?: PermissionKey;
}

function getNavItems(): NavItem[] {
  return [
    {
      label: "Profit & Loss",
      href: "/reports/profit-loss",
      permission: PERMISSIONS.REPORT.viewProfitReport,
    },
    {
      label: "Sales by Product",
      href: "/reports/sales",
      permission: PERMISSIONS.REPORT.viewSalesReport,
    },
    {
      label: "Revenue Trend",
      href: "/reports/revenue-trend",
      permission: PERMISSIONS.REPORT.viewSalesReport,
    },
    {
      label: "Inventory Valuation",
      href: "/reports/inventory-valuation",
      permission: PERMISSIONS.REPORT.viewStockReport,
    },
    {
      label: "Stock Movements",
      href: "/reports/stock-movements",
      permission: PERMISSIONS.REPORT.viewStockReport,
    },
    {
      label: "Customer Analytics",
      href: "/reports/customer-analytics",
      permission: PERMISSIONS.REPORT.viewCustomerReport,
    },
    {
      label: "Staff Performance",
      href: "/reports/staff-performance",
      permission: PERMISSIONS.REPORT.viewSalesReport,
    },
    {
      label: "Return Rate",
      href: "/reports/return-rate",
      permission: PERMISSIONS.REPORT.viewSalesReport,
    },
    {
      label: "Zero-Value Audit",
      href: "/reports/zero-value-sales",
      permission: PERMISSIONS.REPORT.viewZeroValueReport,
    },
    {
      label: "Recovery Performance",
      href: "/reports/recovery-staff-performance",
      permission: PERMISSIONS.REPORT.viewRecoveryReport,
    },
    {
      label: "Saved Reports",
      href: "/reports/saved",
      permission: PERMISSIONS.REPORT.viewSalesReport,
    },
  ];
}

// ── Save Report schema ──────────────────────────────────────────

const saveReportSchema = z.object({
  name: z.string().min(1, "Name is required").max(100),
});

type SaveReportForm = z.infer<typeof saveReportSchema>;

interface SavedReportRecord {
  id: string;
  name: string;
  reportType: string;
  filters: Record<string, unknown>;
  format?: string;
  storageKey?: string | null;
  fileUrl?: string | null;
  createdAt: string;
  updatedAt?: string;
}

// ── Component ───────────────────────────────────────────────────

interface ReportLayoutProps {
  children: React.ReactNode;
  reportType?: string | undefined;
  reportColumns?: ReportColumn[] | undefined;
  reportTitle?: string | undefined;
}

export default function ReportLayout({
  children,
  reportType,
  reportColumns,
  reportTitle,
}: ReportLayoutProps) {
  return (
    <ReportProvider>
      <ReportLayoutInner
        reportType={reportType}
        reportColumns={reportColumns}
        reportTitle={reportTitle}
      >
        {children}
      </ReportLayoutInner>
    </ReportProvider>
  );
}

// ── Sidebar nav (top-level so it is NOT recreated on every render) ────────

function SidebarNav({
  items,
  activePath,
  onItemClick,
}: {
  items: NavItem[];
  activePath: string;
  onItemClick?: () => void;
}) {
  return (
    <nav className="flex flex-col gap-0.5 py-2">
      {items.map((item) => {
        const isActive = activePath === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            {...(onItemClick ? { onClick: onItemClick } : {})}
            className={`block px-4 py-2 font-body text-sm transition-colors ${
              isActive
                ? "border-l-3 border-terracotta font-semibold text-espresso"
                : "border-l-3 border-transparent text-espresso/70 hover:bg-linen hover:text-espresso"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function ReportLayoutInner({
  children,
  reportType,
  reportColumns,
  reportTitle,
}: ReportLayoutProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { reportData, reportStatus } = useReportContext();
  const { hasPermission } = usePermissions();
  // ARGUS #438: exporting/saving a generated artifact is report:export,
  // separate from merely viewing the report.
  const canExport = hasPermission(PERMISSIONS.REPORT.exportReport);
  // ARGUS #442: a failed report must not offer Export/Save for a blank shell.
  const reportFailed = reportStatus === "error";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveFormat, setSaveFormat] = useState<ReportFormat>("pdf");
  const [savedReportsOpen, setSavedReportsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [savedReports, setSavedReports] = useState<SavedReportRecord[]>([]);
  const [savedReportsLoading, setSavedReportsLoading] = useState(false);
  const [deletingReportId, setDeletingReportId] = useState<string | null>(null);
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);

  const from = searchParams.get("from") || defaultFrom();
  const to = searchParams.get("to") || defaultTo();

  const navItems = getNavItems().filter(
    (item) => !item.permission || hasPermission(item.permission),
  );

  // Resolve the report definition from the report-config registry so that both
  // the live Export popover and the save-to-object-storage flow share one
  // source of truth for title + columns, even when the layout receives no
  // explicit `reportColumns`/`reportTitle` props.
  const rows = reportData as ReportRow[];
  const resolvedColumns =
    reportColumns && reportColumns.length > 0
      ? reportColumns
      : resolveReportColumns(pathname, rows);
  const currentReportTitle =
    reportTitle ??
    resolveReportTitle(pathname) ??
    (reportType ??
      navItems.find((item) => item.href === pathname)?.label ??
      "Report");
  // ARGUS #444 — the API stores renderable slugs, never `/reports/...` paths.
  const canonicalReportType = normalizeReportType(reportType ?? pathname);
  // ARGUS #1272: an empty report has nothing to save, so disable Save Report and
  // explain why instead of storing an empty artifact.
  const hasReportData = rows.length > 0;
  const saveDisabledReason = !canonicalReportType
    ? "This page is not a report that can be saved"
    : !hasReportData
      ? "No report data to save for this period"
      : undefined;
  // ARGUS #449 — the saved-report library is a management page, not a report:
  // the date range, Export and Save Report controls do not apply to it.
  const isSavedReportsPage = pathname === "/reports/saved";

  // ── Date range handler ──────────────────────────────────────

  function handleRangeChange(range: { from: string; to: string }) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("from", range.from);
    params.set("to", range.to);
    router.push(`${pathname}?${params.toString()}`);
  }

  // ── Export handlers ─────────────────────────────────────────

  async function handleExport(format: "pdf" | "csv" | "excel") {
    if (!canExport) {
      toast.error("You do not have permission to export reports");
      setExportOpen(false);
      return;
    }
    if (isExporting || !resolvedColumns || resolvedColumns.length === 0) {
      setExportOpen(false);
      return;
    }

    if (rows.length === 0) {
      toast.error("No data to export");
      setExportOpen(false);
      return;
    }

    setIsExporting(true);
    setExportOpen(false);

    const title = currentReportTitle;
    const dateRange = formatReportDateRange(from, to);
    // ARGUS #1163: CSV/Excel files had no period, so two exports of the same
    // report from different ranges were indistinguishable. Carry the selected
    // reporting period in the filename (PDF already prints it in the header).
    const safeName = `${title.replace(/\s+/g, "_")}_${from}_to_${to}`;

    try {
      switch (format) {
        case "csv":
          await exportToCSV(rows, resolvedColumns, safeName);
          break;
        case "excel":
          await exportToExcel(rows, resolvedColumns, title, safeName);
          break;
        case "pdf":
          await exportToPDF(title, dateRange, rows, resolvedColumns, safeName);
          break;
      }
      toast.success(`${format.toUpperCase()} export started`);
    } catch {
      toast.error(`Failed to export as ${format.toUpperCase()}`);
    } finally {
      setIsExporting(false);
    }
  }

  // ── Save report ─────────────────────────────────────────────

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SaveReportForm>({
    resolver: standardSchemaResolver(saveReportSchema),
    defaultValues: { name: "" },
  });

  async function onSave(data: SaveReportForm) {
    if (!canonicalReportType) {
      toast.error("This page is not a savable report");
      return;
    }
    if (!hasReportData) {
      toast.error("No report data to save for this period");
      return;
    }

    const filters: Record<string, string> = {};
    searchParams.forEach((value, key) => {
      filters[key] = value;
    });

    // ARGUS #450 - build the request through the tested pure builder so the UI
    // always sends a canonical slug (never `/reports/...` or `//evil.com`).
    const request = buildSavedReportRequest({
      name: data.name,
      reportType: reportType ?? pathname,
      filters,
      format: saveFormat,
      rows,
      columns: resolvedColumns ?? [],
      title: currentReportTitle,
      dateRange: `${from} to ${to}`,
    });
    if (!request.ok) {
      toast.error(request.message);
      return;
    }

    try {
      const res = await fetch("/api/reports/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.payload),
      });

      const json = await res.json();
      if (json.success) {
        toast.success("Report saved");
        reset();
        setSaveFormat("pdf");
        setSaveDialogOpen(false);
      } else {
        toast.error(json.error?.message ?? "Failed to save report");
      }
    } catch {
      toast.error("Failed to save report");
    }
  }

  async function loadSavedReports() {
    setSavedReportsLoading(true);
    try {
      const res = await fetch("/api/reports/saved");
      const json = (await res.json()) as {
        success: boolean;
        data?: SavedReportRecord[];
        error?: { message?: string };
      };

      if (!res.ok || !json.success) {
        toast.error(json.error?.message ?? "Failed to load saved reports");
        return;
      }

      setSavedReports(json.data ?? []);
    } catch {
      toast.error("Failed to load saved reports");
    } finally {
      setSavedReportsLoading(false);
    }
  }

  async function handleDeleteSavedReport(reportId: string) {
    setDeletingReportId(reportId);
    try {
      const res = await fetch(`/api/reports/saved/${reportId}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; error?: { message?: string } }
        | null;

      if (!res.ok || !json?.success) {
        toast.error(json?.error?.message ?? "Failed to delete saved report");
        return;
      }

      toast.success("Saved report deleted");
      setSavedReports((current) => current.filter((report) => report.id !== reportId));
    } catch {
      toast.error("Failed to delete saved report");
    } finally {
      setDeletingReportId(null);
    }
  }

  function handleSavedReportsOpenChange(open: boolean) {
    setSavedReportsOpen(open);
    if (open) {
      void loadSavedReports();
    }
  }

  // ── Sidebar content (shared between desktop & mobile) ───────

  return (
      <div className="flex h-full min-h-0 flex-col">
        {/* ── Header strip ─────────────────────────────────────── */}
        <header className="flex items-center gap-3 border-b border-mist bg-linen px-4 py-3">
          {/* Mobile / tablet menu trigger (the report sidebar only appears at xl) */}
          <div className="xl:hidden">
            <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open report navigation">
                  <MenuIcon className="h-5 w-5 text-espresso" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-64 bg-pearl p-0">
                <SheetTitle className="px-4 pt-4 font-display text-lg font-bold text-espresso">
                  Reports
                </SheetTitle>
                <SidebarNav items={navItems} activePath={pathname} onItemClick={() => setMobileNavOpen(false)} />
              </SheetContent>
            </Sheet>
          </div>

          <div className="min-w-0">
            <p className="font-body text-[11px] uppercase tracking-wide text-mist-ink xl:hidden">
              Reports
            </p>
            <h1 className="truncate font-display text-base font-bold text-espresso sm:text-lg">
              {currentReportTitle}
            </h1>
          </div>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 md:gap-3">
            {!isSavedReportsPage && (
              <DateRangePicker
                from={from}
                to={to}
                onRangeChange={handleRangeChange}
              />
            )}

            <div className="ml-auto flex items-center gap-2">
              {/* Export popover */}
              {canExport && !isSavedReportsPage && !reportFailed && (
              <Popover open={exportOpen} onOpenChange={setExportOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isExporting}
                    className="gap-1.5 border-mist bg-white font-body text-sm text-espresso"
                  >
                    <DownloadIcon className="h-4 w-4" />
                    <span className="hidden sm:inline">{isExporting ? "Exporting…" : "Export"}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-48 p-1">
                  <button
                    type="button"
                    onClick={() => handleExport("pdf")}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 font-body text-sm text-espresso hover:bg-linen transition-colors"
                  >
                    <FileTextIcon className="h-4 w-4 text-terracotta" />
                    Export as PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport("csv")}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 font-body text-sm text-espresso hover:bg-linen transition-colors"
                  >
                    <FileIcon className="h-4 w-4 text-terracotta" />
                    Export as CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport("excel")}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 font-body text-sm text-espresso hover:bg-linen transition-colors"
                  >
                    <FileSpreadsheetIcon className="h-4 w-4 text-terracotta" />
                    Export as Excel
                  </button>
                </PopoverContent>
              </Popover>
              )}

              {/* Save report dialog */}
              {canExport && !isSavedReportsPage && !reportFailed && (
              <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
                <DialogTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 border-mist bg-white font-body text-sm text-espresso"
                    disabled={saveDisabledReason !== undefined}
                    title={saveDisabledReason}
                  >
                    <BookmarkIcon className="h-4 w-4" />
                    <span className="hidden sm:inline">Save Report</span>
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle className="font-display text-espresso">
                      Save Report
                    </DialogTitle>
                  </DialogHeader>
                  <form onSubmit={handleSubmit(onSave)}>
                    <div className="space-y-4 py-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="report-name" className="font-body text-sm text-espresso">
                          Report Name
                        </Label>
                        <Input
                          id="report-name"
                          placeholder="e.g. Monthly Sales Summary"
                          className="mt-1.5"
                          {...register("name")}
                        />
                        {errors.name && (
                          <p className="mt-1 font-body text-xs text-danger">
                            {errors.name.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label className="font-body text-sm text-espresso">
                          Report Format
                        </Label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {(
                            [
                              { value: "pdf", label: "PDF", icon: FileTextIcon },
                              { value: "csv", label: "CSV", icon: FileIcon },
                              { value: "xlsx", label: "Excel", icon: FileSpreadsheetIcon },
                            ] as const
                          ).map(({ value, label, icon: Icon }) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setSaveFormat(value)}
                              className={`flex flex-col items-center justify-center gap-1 rounded-md border px-2 py-3 font-body text-sm transition-colors ${
                                saveFormat === value
                                  ? "border-terracotta bg-terracotta/5 text-terracotta"
                                  : "border-mist text-sand-ink hover:bg-linen"
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={isSubmitting} size="sm">
                        {isSubmitting ? "Saving…" : "Save"}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
              )}

              <Dialog open={savedReportsOpen} onOpenChange={handleSavedReportsOpenChange}>
                {!isSavedReportsPage && (
                  <DialogTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 border-mist bg-white font-body text-sm text-espresso"
                    >
                      <FolderOpenIcon className="h-4 w-4" />
                      <span className="hidden sm:inline">Saved Reports</span>
                    </Button>
                  </DialogTrigger>
                )}
                <DialogContent className="sm:max-w-xl">
                  <DialogHeader>
                    <DialogTitle className="font-display text-espresso">
                      Saved Reports
                    </DialogTitle>
                  </DialogHeader>

                  <div className="space-y-3">
                    <p className="text-sm text-mist-ink">
                      Open or remove previously saved report filters.
                    </p>
                    <div className="flex justify-end">
                      <Button variant="outline" size="sm" asChild>
                        <Link href="/reports/saved" onClick={() => setSavedReportsOpen(false)}>
                          Manage all saved reports
                        </Link>
                      </Button>
                    </div>

                    {savedReportsLoading ? (
                      <div className="space-y-2">
                        {Array.from({ length: 3 }).map((_, index) => (
                          <div
                            key={index}
                            className="h-16 animate-pulse rounded-md border border-mist bg-linen"
                          />
                        ))}
                      </div>
                    ) : savedReports.length === 0 ? (
                      <div className="rounded-md border border-dashed border-mist bg-linen px-4 py-6 text-center text-sm text-mist-ink">
                        No saved reports yet for {currentReportTitle}.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {savedReports.map((savedReport) => {
                          const isDeleting = deletingReportId === savedReport.id;
                          const openHref = buildSavedReportHref(savedReport);

                          return (
                            <div
                              key={savedReport.id}
                              className="flex items-start justify-between gap-3 rounded-md border border-mist bg-pearl px-4 py-3"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-espresso">
                                  {savedReport.name}
                                </p>
                                <p className="mt-1 inline-flex items-center gap-1.5">
                                  <span className="rounded bg-mist/50 px-1.5 py-0.5 font-mono text-[10px] uppercase text-sand-ink">
                                    {savedReport.format ?? "pdf"}
                                  </span>
                                  <span className="text-xs text-mist-ink">
                                    {new Date(savedReport.createdAt).toLocaleString("en-GB", {
                                      day: "2-digit",
                                      month: "short",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                </p>
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  asChild
                                >
                                  <a
                                    href={savedReportDownloadHref(savedReport.id, true)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    View
                                  </a>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!openHref}
                                  title={
                                    !openHref
                                      ? "This report type is no longer available in the app"
                                      : undefined
                                  }
                                  onClick={() => {
                                    if (!openHref) return;
                                    setSavedReportsOpen(false);
                                    router.push(openHref);
                                  }}
                                >
                                  {openHref ? "Open in App" : "Unknown report"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1"
                                  asChild
                                >
                                  <a href={savedReportDownloadHref(savedReport.id)}>
                                    <DownloadIcon className="h-3.5 w-3.5" />
                                    Download
                                  </a>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-terracotta hover:text-terracotta"
                                  disabled={isDeleting}
                                  aria-label={`Delete ${savedReport.name}`}
                                  onClick={() => setConfirmDeleteReportId(savedReport.id)}
                                >
                                  <Trash2Icon className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        </header>

        {/* ── Body ─────────────────────────────────────────────── */}
        <div className="flex flex-1 min-h-0">
          {/* Desktop sidebar — only where both sidebars fit (xl and up). */}
          <aside className="hidden xl:flex xl:w-56 xl:flex-col xl:border-r xl:border-mist xl:bg-pearl">
            <div className="px-4 pt-4 pb-2">
              <h2 className="font-display text-lg font-bold text-espresso">
                Reports
              </h2>
            </div>
            <SidebarNav items={navItems} activePath={pathname} />
          </aside>

          {/* Main content */}
          <main className="min-w-0 flex-1 overflow-auto bg-white p-4 md:p-6">
            {children}
          </main>
        </div>

        <DeleteConfirmDialog
          open={confirmDeleteReportId !== null}
          onOpenChange={(open) => {
            if (!open) setConfirmDeleteReportId(null);
          }}
          title="Delete saved report?"
          description={`“${
            savedReports.find((report) => report.id === confirmDeleteReportId)?.name ?? ''
          }” and its stored file will be removed permanently.`}
          pending={deletingReportId !== null}
          confirmLabel="Delete report"
          onConfirm={() => {
            if (!confirmDeleteReportId) return;
            void handleDeleteSavedReport(confirmDeleteReportId).finally(() =>
              setConfirmDeleteReportId(null),
            );
          }}
        />
      </div>
  );
}
