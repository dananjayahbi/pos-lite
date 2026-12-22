import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { setSentryTenantContext } from '@/lib/sentry/context';
import type { ReconciliationFilters } from '@/lib/validators/reconciliation.validators';
import {
  parseRemittanceFile,
  type RemittanceParsedRow,
} from '@/lib/services/reconciliation-parser.service';
import {
  classifyDiscrepancy,
  isDiscrepant,
} from '@/lib/services/reconciliation-discrepancy.service';
import {
  auditDeductionCompliance,
  computeNetPayoutBreakdown,
} from '@/lib/services/reconciliation-finance.service';
import {
  buildStatementRawRows,
  hasComparisonReport,
  readComparisonReport,
  readUnmatchedRows,
  summarizeStatementImport,
  unmatchedRowFromParsed,
  type UnmatchedStatementRow,
} from '@/lib/services/reconciliation-import.core';
import { getDeliveryComparisonReport } from '@/lib/services/reconciliation-compare.service';
import type { DeliveryComparisonReport } from '@/lib/services/reconciliation-compare.core';
import { PaymentEntrySource, ReconciliationStatus } from '@/generated/prisma/client';
import { postLedgerEntries } from '@/lib/services/paymentAccount.service';
import { resolveAccountForType } from '@/lib/services/saleAccounts';

/**
 * Reconciliation service — COD settlement ledger + remittance statement import.
 * Trans Express does not return financials via the API, so RuhunuWedagedara maintains an
 * expected-receivables ledger and reconciles it against portal CSV/Excel
 * statements.
 */

export async function getLedgerEntries(tenantId: string, filters: ReconciliationFilters) {
  const { status, statuses, category, search, page, limit } = filters;

  const where: Record<string, unknown> = { tenantId };
  const allowedStatuses = Object.values(ReconciliationStatus) as string[];
  const requestedStatuses = (statuses ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is ReconciliationStatus => allowedStatuses.includes(value));
  if (requestedStatuses.length > 0) {
    where.status = { in: requestedStatuses };
  } else if (status) {
    where.status = status;
  }
  if (category) where.discrepancyCategory = category;
  if (filters.matchMethod) where.matchMethod = filters.matchMethod;
  if (search) {
    where.OR = [
      { waybillId: { contains: search, mode: 'insensitive' } },
      { delivery: { orderRef: { contains: search, mode: 'insensitive' } } },
    ];
  }

  const [total, items, discrepancySummary] = await Promise.all([
    prisma.reconciliationLedgerEntry.count({ where: where as never }),
    prisma.reconciliationLedgerEntry.findMany({
      where: where as never,
      include: {
        delivery: { select: { orderRef: true, status: true, deliveredAt: true } },
        statementImport: { select: { id: true, filename: true, uploadedAt: true } },
        disputes: { select: { id: true, status: true }, orderBy: { openedAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    getDiscrepancySummary(tenantId),
  ]);

  return { items, total, page, limit, discrepancySummary };
}

/** Per-category counts of discrepant ledger entries (for the summary view). */
export async function getDiscrepancySummary(tenantId: string) {
  const grouped = await prisma.reconciliationLedgerEntry.groupBy({
    by: ['discrepancyCategory'],
    where: { tenantId, discrepancyCategory: { not: null } },
    _count: { _all: true },
  });
  const summary: Record<string, number> = {};
  for (const g of grouped) {
    if (g.discrepancyCategory) summary[g.discrepancyCategory] = g._count._all;
  }
  return summary;
}

/** Pending-COD aging summary (delivered but unsettled). */
export async function getPendingCodAging(tenantId: string) {
  const pending = await prisma.reconciliationLedgerEntry.findMany({
    where: { tenantId, status: 'PENDING_SETTLEMENT' },
    include: { delivery: { select: { deliveredAt: true } } },
    orderBy: { createdAt: 'asc' },
  });

  const now = Date.now();
  const buckets = { under7: 0, under14: 0, overdue: 0 };
  let totalAmount = 0;
  let count = 0;

  for (const entry of pending) {
    const refDate = entry.delivery?.deliveredAt ?? entry.createdAt;
    const days = Math.floor((now - refDate.getTime()) / (24 * 60 * 60 * 1000));
    if (days < 7) buckets.under7++;
    else if (days < 14) buckets.under14++;
    else buckets.overdue++;
    totalAmount += Number(entry.expectedCod.toString());
    count++;
  }

  return { buckets, count, totalPendingCod: totalAmount };
}

export interface RemittancePreviewRow {
  waybill: string | null;
  orderRef: string | null;
  barcode: string | null;
  amount: string | null;
  fees: string | null;
  status: string | null;
  date: string | null;
}

export interface RemittancePreview {
  fileName: string;
  rowCount: number;
  matchableCount: number;
  unmatchedCount: number;
  previewRows: RemittancePreviewRow[];
}

/**
 * ARGUS #1264: parse a statement WITHOUT settling anything.
 *
 * Choosing a file used to import it immediately. A typo or the wrong export
 * could clear ledger entries before the operator saw a single row. The route
 * now calls this for a dry run and the UI requires an explicit confirmation
 * before `importRemittanceStatement` is allowed to write.
 */
export function previewRemittanceStatement(
  filename: string,
  buffer: Buffer | string,
  previewLimit = 20,
): RemittancePreview {
  const content = typeof buffer === 'string' ? Buffer.from(buffer, 'utf-8') : buffer;
  const rows = parseRemittanceFile(filename, content);
  const matchable = rows.filter(
    (row) => Boolean(row.waybill || row.orderRef || row.barcode),
  );

  return {
    fileName: filename,
    rowCount: rows.length,
    matchableCount: matchable.length,
    unmatchedCount: rows.length - matchable.length,
    previewRows: rows.slice(0, Math.max(1, previewLimit)).map((row) => ({
      waybill: row.waybill ?? null,
      orderRef: row.orderRef ?? null,
      barcode: row.barcode ?? null,
      amount: row.amount ?? null,
      fees: row.fees ?? null,
      status: row.status ?? null,
      date: row.date ?? null,
    })),
  };
}

/**
 * Import a remittance statement (CSV or Excel) and match rows to ledger entries.
 * Idempotent: re-uploading the same statement (dedup by batch + waybill) never
 * double-settles. Never auto-clears financial discrepancies.
 *
 * `buffer` may be a UTF-8 CSV string or an Excel workbook buffer; the file type
 * is detected from `filename`.
 */
export async function importRemittanceStatement(
  tenantId: string,
  userId: string,
  filename: string,
  buffer: Buffer | string,
): Promise<unknown> {
  setSentryTenantContext({ tenantId });

  const content = typeof buffer === 'string' ? Buffer.from(buffer, 'utf-8') : buffer;

  // M26-03/BUG-67: a workbook the parser cannot decode must not 500 — record a
  // FAILED StatementImport (the schema's parseError column was previously dead)
  // and surface a typed error the route maps to 400.
  let rows: ReturnType<typeof parseRemittanceFile>;
  try {
    rows = parseRemittanceFile(filename, content);
  } catch (parseError) {
    const parseMessage = parseError instanceof Error ? parseError.message : 'Unparseable statement file';
    try {
      await prisma.statementImport.create({
        data: {
          tenantId,
          filename,
          uploadedById: userId,
          status: 'FAILED',
          parseError: parseMessage.slice(0, 500),
        },
      });
    } catch (recordError) {
      console.error('Failed to record FAILED statement import:', recordError);
    }
    throw new Error('STATEMENT_PARSE_FAILED');
  }

  const statement = await prisma.statementImport.create({
    data: {
      tenantId,
      filename,
      uploadedById: userId,
      status: 'PARSED',
      rowCount: rows.length,
      rawRows: rows.map((r) => r.raw) as never,
    },
  });

  // Snapshot the same comparison layout the operator reviewed before confirming,
  // so the report can be reopened from import history without re-uploading.
  let comparisonReport: DeliveryComparisonReport | null = null;
  try {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10);
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10);
    comparisonReport = await getDeliveryComparisonReport(
      tenantId,
      filename,
      content,
      from,
      to,
      true,
    );
  } catch (compareError) {
    console.error('Failed to build statement comparison snapshot:', compareError);
  }

  let matchedCount = 0;
  let discrepancyCount = 0;
  const unmatchedRows: UnmatchedStatementRow[] = [];

  for (const row of rows) {
    const match = await matchStatementRow(tenantId, row, statement.id);
    if (match === 'matched') matchedCount++;
    else if (match === 'discrepancy') discrepancyCount++;
    else unmatchedRows.push(unmatchedRowFromParsed(row));
  }

  const finalStatement = await prisma.statementImport.update({
    where: { id: statement.id },
    data: {
      status: 'COMPLETED',
      matchedCount,
      discrepancyCount,
      // ARGUS #512: keep the unmatched detail so the UI can explain a
      // zero-match import instead of reporting a silent success.
      rawRows: buildStatementRawRows(rows, unmatchedRows, comparisonReport) as never,
      completedAt: new Date(),
    },
  });

  void createAuditLog({
    tenantId,
    actorId: userId,
    actorRole: 'UNKNOWN',
    entityType: 'StatementImport',
    entityId: statement.id,
    action: AUDIT_ACTIONS.RECONCILIATION_IMPORTED,
    after: {
      rowCount: rows.length,
      matchedCount,
      discrepancyCount,
      unmatchedCount: unmatchedRows.length,
    },
  });

  return {
    ...finalStatement,
    unmatchedCount: unmatchedRows.length,
    unmatched: unmatchedRows,
    comparison: comparisonReport,
    hasComparison: comparisonReport !== null,
  };
}

/**
 * Recent remittance imports for the reconciliation page (ARGUS #512).
 * Exposes counts, parse errors and the stored unmatched detail — not raw rows.
 */
export async function getStatementImportHistory(tenantId: string, limit = 25) {
  const rows = await prisma.statementImport.findMany({
    where: { tenantId },
    orderBy: { uploadedAt: 'desc' },
    take: limit,
    select: {
      id: true,
      filename: true,
      status: true,
      rowCount: true,
      matchedCount: true,
      discrepancyCount: true,
      parseError: true,
      uploadedAt: true,
      completedAt: true,
      rawRows: true,
    },
  });

  return rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    status: row.status,
    rowCount: row.rowCount,
    matchedCount: row.matchedCount,
    discrepancyCount: row.discrepancyCount,
    unmatchedCount: summarizeStatementImport(row).unmatchedCount,
    unmatched: readUnmatchedRows(row.rawRows),
    hasComparison: hasComparisonReport(row.rawRows),
    parseError: row.parseError,
    uploadedAt: row.uploadedAt,
    completedAt: row.completedAt,
  }));
}

/**
 * Load one saved comparison snapshot for import history. Tenant-scoped and
 * fetched only when the operator opens a specific import.
 */
export async function getStatementImportComparison(tenantId: string, importId: string) {
  const row = await prisma.statementImport.findFirst({
    where: { id: importId, tenantId },
    select: {
      id: true,
      filename: true,
      uploadedAt: true,
      rawRows: true,
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    filename: row.filename,
    uploadedAt: row.uploadedAt,
    comparison: readComparisonReport(row.rawRows),
  };
}

type MatchOutcome = 'matched' | 'discrepancy' | 'unmatched';

/**
 * Match a single statement row to a ledger entry.
 *
 * Resolution order:
 *  1. by courier waybill (primary key),
 *  2. fallback by `Delivery.orderRef` (tenant-scoped, guarded against ambiguous
 *     matches),
 *  3. fallback by tracking barcode matching a delivery orderRef/waybill.
 * The match method is recorded on the ledger entry for auditability.
 */
async function matchStatementRow(
  tenantId: string,
  row: RemittanceParsedRow,
  statementId: string,
): Promise<MatchOutcome> {
  if (row.waybill) {
    const byWaybill = await prisma.reconciliationLedgerEntry.findFirst({
      where: { tenantId, waybillId: row.waybill },
    });
    if (byWaybill) {
      if (byWaybill.statementImportId) return 'matched'; // already settled → idempotent
      return settleEntry(byWaybill.id, row, statementId, 'WAYBILL');
    }
  }

  // Fallback: order reference.
  if (row.orderRef) {
    const byOrderRef = await prisma.reconciliationLedgerEntry.findMany({
      where: { tenantId, delivery: { orderRef: row.orderRef } },
    });
    if (byOrderRef.length === 1) {
      return settleEntry(byOrderRef[0]!.id, row, statementId, 'ORDER_REF');
    }
    if (byOrderRef.length > 1) {
      // Ambiguous — flag the first for manual review rather than silently picking.
      const target = byOrderRef.find((e) => !e.statementImportId) ?? byOrderRef[0];
      if (target) {
        await prisma.reconciliationLedgerEntry.update({
          where: { id: target.id },
          data: {
            status: 'DISCREPANCY',
            matchMethod: 'AMBIGUOUS',
            statementImportId: statementId,
            discrepancyNote: `Ambiguous order reference "${row.orderRef}" matches multiple ledger entries`,
          },
        });
        return 'discrepancy';
      }
    }
  }

  // Fallback: tracking barcode matching an orderRef/waybill.
  if (row.barcode) {
    const byBarcode = await prisma.reconciliationLedgerEntry.findFirst({
      where: {
        tenantId,
        OR: [{ waybillId: row.barcode }, { delivery: { orderRef: row.barcode } }],
      },
    });
    if (byBarcode) {
      return settleEntry(byBarcode.id, row, statementId, 'BARCODE');
    }
  }

  // No match — surfaced as an unreconciled row (counted in the import summary).
  return 'unmatched';
}

/**
 * Post a settled COD remittance into the tenant's courier account.
 *
 * `settledAmount` is the net amount the courier actually remitted (the
 * statement already deducted its fee), so it is the money that reached the
 * business. Idempotent on the ledger entry id; a re-import of the same entry is
 * skipped by `settleEntry` before this runs.
 */
async function postCodSettlementToAccount(params: {
  entryId: string;
  tenantId: string;
  waybillId: string | null;
  settledAmount: number | null;
}): Promise<void> {
  const { entryId, tenantId, waybillId, settledAmount } = params;
  if (settledAmount === null || !Number.isFinite(settledAmount) || settledAmount <= 0) return;

  const already = await prisma.paymentAccountEntry.count({
    where: {
      tenantId,
      source: PaymentEntrySource.COURIER_COD_SETTLEMENT,
      sourceId: entryId,
    },
  });
  if (already > 0) return;

  try {
    const accountId = await resolveAccountForType({
      tenantId,
      expectedType: 'COURIER',
      label: 'courier settlement',
    });
    await prisma.$transaction(async (tx) => {
      await postLedgerEntries(tx, tenantId, 'SYSTEM', [
        {
          accountId,
          source: PaymentEntrySource.COURIER_COD_SETTLEMENT,
          sourceId: entryId,
          description: `COD settlement ${waybillId ?? entryId.slice(0, 8).toUpperCase()}`,
          debit: settledAmount,
        },
      ]);
    });
  } catch (error) {
    // The reconciliation result must still be recorded; a missing/misconfigured
    // courier account is surfaced in logs instead of aborting the whole import.
    console.warn('COD settlement was not posted to a payment account:', error);
  }
}

/**
 * Settle a matched ledger entry against a statement row. When the remitted
 * amount equals expected COD, the entry clears; otherwise it is flagged as a
 * discrepancy with a classified failure-mode category. Returns the outcome.
 *
 * Also computes and persists the expected net payout (doc 15) and the
 * contract-compliance audit of courier deductions (doc 16) at match time.
 */
async function settleEntry(
  entryId: string,
  row: RemittanceParsedRow,
  statementId: string,
  matchMethod: 'WAYBILL' | 'ORDER_REF' | 'BARCODE',
): Promise<MatchOutcome> {
  const entry = await prisma.reconciliationLedgerEntry.findUnique({
    where: { id: entryId },
    include: { delivery: { select: { shippingFee: true } } },
  });
  if (!entry || entry.statementImportId) return 'matched';

  const expected = Number(entry.expectedCod.toString());
  const settledAmount = row.amount ? Number(row.amount) : null;
  const statedFees = row.fees ? Number(row.fees) : null;
  // What the courier actually remitted: the statement's payable/net column when
  // present, otherwise collected COD minus the stated deduction. This is the
  // figure that must reach the payment account.
  const remittedNet =
    row.payable !== undefined && row.payable !== ''
      ? Number(row.payable)
      : settledAmount !== null
        ? settledAmount - (statedFees ?? 0)
        : null;
  const netSettlementAmount =
    remittedNet !== null && Number.isFinite(remittedNet) && remittedNet > 0
      ? remittedNet
      : null;
  const deliveryFee = entry.delivery?.shippingFee ?? null;

  // Doc 15: expected net payout + deduction breakdown (single source of truth).
  const netBreakdown = await computeNetPayoutBreakdown({
    tenantId: entry.tenantId,
    grossCod: entry.expectedCod,
    deliveryFee,
  });

  // Doc 16: contract-compliance audit of the courier's stated deduction.
  const audit = await auditDeductionCompliance({
    tenantId: entry.tenantId,
    grossCod: entry.expectedCod,
    deliveryFee,
    actualDeduction: statedFees,
  });

  // Doc 14 feed: an over-charge is classified as an unauthorized deduction.
  const effectiveCategory =
    audit.auditStatus === 'OVER_CHARGED' ? 'UNAUTHORIZED_DEDUCTION' : null;

  if (settledAmount !== null && !isDiscrepant(expected, settledAmount)) {
    await prisma.reconciliationLedgerEntry.update({
      where: { id: entryId },
      data: {
        status: 'CLEARED',
        matchMethod,
        expectedFee: deliveryFee ? new Prisma.Decimal(deliveryFee.toString()).toFixed(2) : null,
        expectedNetPayout: netBreakdown.expectedNetPayout,
        codCommissionAmount: netBreakdown.codCommissionAmount,
        vatAmount: netBreakdown.vatAmount,
        auditStatus: audit.auditStatus,
        expectedDeduction: audit.expectedDeduction,
        actualDeduction: audit.actualDeduction,
        deductionVariance: audit.deductionVariance,
        settledAmount,
        settledAt: row.date ? new Date(row.date) : new Date(),
        statementImportId: statementId,
        discrepancyCategory: null,
        discrepancyNote: null,
        discrepancyAmount: null,
      },
    });
    // The courier remitted the expected COD in full, so the delivery is now
    // paid. Partial/discrepancy rows stay PENDING for staff follow-up.
    await prisma.delivery.update({
      where: { id: entry.deliveryId },
      data: { paymentStatus: 'PAID' },
    });
    await postCodSettlementToAccount({
      entryId,
      tenantId: entry.tenantId,
      waybillId: entry.waybillId ?? null,
      settledAmount: netSettlementAmount,
    });
    return 'matched';
  }

  const classification = classifyDiscrepancy({ expectedCod: expected, settledAmount, statedFees });
  const category = effectiveCategory ?? classification.category;
  await prisma.reconciliationLedgerEntry.update({
    where: { id: entryId },
    data: {
      status: settledAmount === null ? 'DISCREPANCY' : 'PARTIAL_MATCH',
      matchMethod,
      expectedFee: deliveryFee ? new Prisma.Decimal(deliveryFee.toString()).toFixed(2) : null,
      expectedNetPayout: netBreakdown.expectedNetPayout,
      codCommissionAmount: netBreakdown.codCommissionAmount,
      vatAmount: netBreakdown.vatAmount,
      auditStatus: audit.auditStatus,
      expectedDeduction: audit.expectedDeduction,
      actualDeduction: audit.actualDeduction,
      deductionVariance: audit.deductionVariance,
      settledAmount,
      statementImportId: statementId,
      discrepancyCategory: category,
      discrepancyAmount: classification.variance,
      discrepancyNote:
        category === 'UNAUTHORIZED_DEDUCTION' && audit.auditStatus === 'OVER_CHARGED'
          ? `Courier over-charged ${audit.deductionVariance} above the contract terms`
          : classification.reason,
    },
  });
  await postCodSettlementToAccount({
    entryId,
    tenantId: entry.tenantId,
    waybillId: entry.waybillId ?? null,
    settledAmount: netSettlementAmount,
  });
  return 'discrepancy';
}
