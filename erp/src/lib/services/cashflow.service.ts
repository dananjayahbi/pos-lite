import { prisma } from '@/lib/prisma';
import Decimal from 'decimal.js';
import {
  buildIncomeStatementBridge,
  classifySaleRefundEntries,
  describeCashPosition,
  reconcileCash,
  reconcilePaymentMethods,
  splitCashRefunds,
  splitCashSales,
  summarizeAccountLedger,
  summarizeShiftCashMovements,
  type CashBridgeLineInput,
  type CashPositionInsight,
  type IncomeStatementBridge,
  type LedgerBreakdownLine,
  type PaymentMethodReconciliation,
  type SaleRefundLedgerEntry,
  type ShiftCashSummary,
} from '@/lib/services/cashflow.core';

export interface PaymentAccountActivityRow {
  accountId: string;
  accountName: string;
  accountType: string;
  status: string;
  /** Full ledger period debit, including opening balances and transfers. */
  debit: string;
  /** Full ledger period credit, including opening balances and transfers. */
  credit: string;
  /** Full ledger period movement (debit - credit). */
  net: string;
  /** Period debit excluding opening balances and internal transfers. */
  operatingDebit: string;
  /** Period credit excluding opening balances and internal transfers. */
  operatingCredit: string;
  /** Net movement of transfers inside / between accounts. */
  transfersNet: string;
  /** Opening-balance entries in the window (one-off capital, not income). */
  openingBalance: string;
  /** Ledger period movement; explicitly not the all-time account balance. */
  periodMovement: string;
  returnRefundCredits: string;
  voidReversalCredits: string;
  currentBalance: string;
}

export interface CashFlowResult {
  grossIncome: string;
  /** Sales settled with store credit / exchange credit (no money moved). */
  nonCashIncome: string;
  /** Gross Sales less non-cash tenders; the base for Net Cash Income. */
  cashIncome: string;
  refunds: string;
  /** Refunds that actually left cash/bank (CASH, CARD_REVERSAL). */
  cashRefunds: string;
  /** STORE_CREDIT / EXCHANGE refunds - no cash impact (ARGUS #417). */
  nonCashRefunds: string;
  refundsByMethod: { method: string; total: string }[];
  totalIncome: string;
  incomeByMethod: { method: string; total: string }[];
  /** Payment-method totals reconciled to Gross Sales (ARGUS #419). */
  paymentMethodReconciliation: PaymentMethodReconciliation;
  /** Completed, non-zero sales in the window that have no Payment rows. */
  missingPaymentSales: { count: number; total: string };
  expensesByCategory: { category: string; total: string }[];
  totalExpenses: string;
  cashMovements: { type: string; count: number; total: string }[];
  /** Shift cash movements; opening float is a transfer, not income (ARGUS #420). */
  shiftCash: ShiftCashSummary;
  /**
   * Bridge from the ledger net movement to the shift-only summary. Shift
   * movements are not posted to payment accounts, so the operating net is an
   * explicit reconciling item rather than an unexplained difference.
   */
  shiftCashBridge: {
    ledgerNetCashFlow: string;
    shiftOperatingNet: string;
    shiftOpeningFloatTransfer: string;
    combinedNetCashFlow: string;
  };
  /** As recorded on the shift (opening float + manual in - outflows). */
  netMovement: string;
  /** Ledger-truth opening cash at dateFrom. */
  openingCash: string;
  /**
   * Closing cash at dateTo: the ledger closing balance plus shift cash that was
   * never posted to a payment account (e.g. petty-cash out of the drawer).
   */
  closingCash: string;
  /**
   * Whether the closing cash is negative and why (ARGUS #1256). A window that
   * predates the store's first ledger entry has an incomplete opening balance,
   * so a negative closing must be explained rather than presented as truth.
   */
  cashPosition: CashPositionInsight;
  /** closingCash - openingCash; ledger net excludes shift cash (ARGUS #1253). */
  netCashFlow: string;
  /** Net movement per ledger source in the window (debit - credit). */
  cashBridge: { source: string; debit: string; credit: string; net: string }[];
  /**
   * The same ledger window grouped by population: sales, return refunds, void
   * reversals, opening balances, transfers, expenses, PO payments. This is what
   * explains why ledger totals differ from the income statement (ARGUS #418).
   */
  ledgerBreakdown: LedgerBreakdownLine[];
  /** Explicit variances between ledger sales/refunds and the income statement. */
  ledgerBridge: IncomeStatementBridge;
  /** Ledger activity per payment account for the same window. */
  paymentAccountActivity: PaymentAccountActivityRow[];
  paymentAccountTotals: {
    /** Full period debit (includes opening balances and transfers). */
    debit: string;
    /** Full period credit (includes opening balances and transfers). */
    credit: string;
    /** Full period movement, not an all-time balance. */
    net: string;
    operatingDebit: string;
    operatingCredit: string;
    transfersNet: string;
    openingBalance: string;
    periodMovement: string;
    totalActiveBalance: string;
  };
}

export async function getCashFlowStatement(
  tenantId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<CashFlowResult> {
  const [
    salesResult,
    returnsResult,
    expensesByCategory,
    cashMovements,
    paymentsByMethod,
    missingPaymentSales,
    accountLedgerBySource,
    openingLedger,
    ledgerBySource,
    saleRefundEntries,
    accounts,
    earliestLedgerEntry,
  ] = await Promise.all([
    prisma.sale.aggregate({
      where: { tenantId, status: 'COMPLETED', completedAt: { gte: dateFrom, lte: dateTo } },
      _sum: { totalAmount: true },
    }),
    prisma.return.groupBy({
      by: ['refundMethod'],
      where: { tenantId, createdAt: { gte: dateFrom, lte: dateTo } },
      _sum: { refundAmount: true },
    }),
    prisma.expense.groupBy({
      by: ['category'],
      where: { tenantId, expenseDate: { gte: dateFrom, lte: dateTo } },
      _sum: { amount: true },
    }),
    prisma.cashMovement.groupBy({
      by: ['type'],
      where: { tenantId, createdAt: { gte: dateFrom, lte: dateTo } },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.payment.groupBy({
      by: ['method'],
      where: {
        sale: { tenantId, status: 'COMPLETED', completedAt: { gte: dateFrom, lte: dateTo } },
      },
      _sum: { amount: true },
    }),
    prisma.sale.aggregate({
      where: {
        tenantId,
        status: 'COMPLETED',
        completedAt: { gte: dateFrom, lte: dateTo },
        totalAmount: { gt: 0 },
        payments: { none: {} },
      },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
    prisma.paymentAccountEntry.groupBy({
      by: ['accountId', 'source'],
      where: { tenantId, entryDate: { gte: dateFrom, lte: dateTo } },
      _sum: { debit: true, credit: true },
    }),
    prisma.paymentAccountEntry.aggregate({
      where: { tenantId, entryDate: { lt: dateFrom } },
      _sum: { debit: true, credit: true },
    }),
    prisma.paymentAccountEntry.groupBy({
      by: ['source'],
      where: { tenantId, entryDate: { gte: dateFrom, lte: dateTo } },
      _sum: { debit: true, credit: true },
    }),
    prisma.paymentAccountEntry.findMany({
      where: {
        tenantId,
        source: 'SALE_REFUND',
        entryDate: { gte: dateFrom, lte: dateTo },
      },
      select: { accountId: true, sourceId: true, debit: true, credit: true },
    }),
    prisma.paymentAccount.findMany({
      where: { tenantId },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        balance: true,
      },
    }),
    prisma.paymentAccountEntry.aggregate({
      where: { tenantId },
      _min: { entryDate: true },
    }),
  ]);

  // SALE_REFUND rows carry the originating document id. Resolve the ids that
  // are returns vs sales so void reversals can be separated from return
  // refunds (ARGUS #418). Both are bounded by the refund rows in the window.
  const refundSourceIds = Array.from(
    new Set(
      saleRefundEntries
        .map((entry) => entry.sourceId)
        .filter((sourceId): sourceId is string => Boolean(sourceId)),
    ),
  );
  const [refundReturnRows, refundSaleRows] =
    refundSourceIds.length > 0
      ? await Promise.all([
          prisma.return.findMany({
            where: { tenantId, id: { in: refundSourceIds } },
            select: { id: true },
          }),
          prisma.sale.findMany({
            where: { tenantId, id: { in: refundSourceIds } },
            select: { id: true },
          }),
        ])
      : [[], []];
  const returnIds = new Set(refundReturnRows.map((row) => row.id));
  const saleIds = new Set(refundSaleRows.map((row) => row.id));
  const allRefundSplit = classifySaleRefundEntries(saleRefundEntries, {
    returnIds,
    saleIds,
  });

  const ledgerSummary = summarizeAccountLedger(
    ledgerBySource.map((row) => ({
      source: String(row.source),
      debit: row._sum.debit?.toString() ?? '0',
      credit: row._sum.credit?.toString() ?? '0',
    })),
    allRefundSplit,
  );

  const grossIncome = new Decimal(salesResult._sum.totalAmount?.toString() ?? '0');
  const split = splitCashRefunds(
    returnsResult.map((row) => ({
      method: String(row.refundMethod),
      total: row._sum.refundAmount?.toString() ?? '0',
    })),
  );
  const refundsByMethod = split.byMethod;
  const refunds = new Decimal(split.total);
  const cashRefunds = new Decimal(split.cash);
  const nonCashRefunds = new Decimal(split.nonCash);

  // ARGUS #1252: store-credit / exchange-credit sales move no money, so they
  // cannot sit inside "Net Cash Income". Split them out of gross sales.
  const incomeByMethod = paymentsByMethod.map((p) => ({
    method: p.method,
    total: new Decimal(p._sum.amount?.toString() ?? '0').toFixed(2),
  }));
  const cashSalesSplit = splitCashSales(grossIncome.toFixed(2), incomeByMethod);
  const cashIncome = new Decimal(cashSalesSplit.cashSales);
  const nonCashIncome = new Decimal(cashSalesSplit.nonCashSales);
  const totalIncome = cashIncome.minus(cashRefunds);

  const ledgerBridge = buildIncomeStatementBridge({
    ledgerSales: ledgerSummary.salesNet,
    statementGrossSales: grossIncome.toFixed(2),
    ledgerReturnRefundCredits: ledgerSummary.returnRefundCredits,
    ledgerReturnCancellationDebits: ledgerSummary.returnCancellationDebits,
    ledgerVoidReversalCredits: ledgerSummary.voidReversalCredits,
    statementReturns: refunds.toFixed(2),
    statementCashRefunds: cashRefunds.toFixed(2),
    openingBalancesExcluded: ledgerSummary.openingBalance,
  });

  const paymentMethodReconciliation = reconcilePaymentMethods(
    grossIncome.toFixed(2),
    incomeByMethod,
  );

  const expCategories = expensesByCategory.map((e) => ({
    category: e.category,
    total: new Decimal(e._sum.amount?.toString() ?? '0').toFixed(2),
  }));
  expCategories.sort((a, b) => parseFloat(b.total) - parseFloat(a.total));

  const totalExpenses = expCategories.reduce(
    (acc, e) => acc.plus(e.total),
    new Decimal(0),
  );

  const movements = cashMovements.map((m) => ({
    type: m.type,
    count: m._count,
    total: new Decimal(m._sum.amount?.toString() ?? '0').toFixed(2),
  }));

  const shiftCash = summarizeShiftCashMovements(movements);
  const netMovement = new Decimal(shiftCash.recordedNet);

  // Cash-flow reconciliation from the payment-account ledger: opening balance
  // before the window plus every debit/credit in it = closing balance. The
  // sales-minus-expenses figure is a period operating summary, not cash
  // (purchase orders, transfers and petty cash were missing from it) - keep it
  // available but do not label it net cash flow (ARGUS #416).
  const openingCashDecimal = new Decimal(openingLedger._sum.debit?.toString() ?? '0').minus(
    openingLedger._sum.credit?.toString() ?? '0',
  );
  // ARGUS #1255: SALE_REFUND is shared by return refunds and void reversals, so
  // a single "sale refund" bridge line labelled a mostly-void population as
  // refunds. Expand it with the same classification the breakdown uses; the
  // totals are unchanged, only the populations are separated.
  const cashBridgeRows: CashBridgeLineInput[] = ledgerBySource.flatMap(
    (row): CashBridgeLineInput[] => {
      if (String(row.source) !== 'SALE_REFUND') {
        return [
          {
            source: String(row.source),
            debit: row._sum.debit?.toString() ?? '0',
            credit: row._sum.credit?.toString() ?? '0',
          },
        ];
      }
      return [
        { source: 'SALE_REFUND_RETURN', debit: '0', credit: allRefundSplit.returnCredit },
        {
          source: 'SALE_REFUND_CANCELLATION',
          debit: allRefundSplit.returnDebit,
          credit: '0',
        },
        {
          source: 'SALE_REFUND_VOID',
          debit: allRefundSplit.voidDebit,
          credit: allRefundSplit.voidCredit,
        },
        {
          source: 'SALE_REFUND_UNMATCHED',
          debit: allRefundSplit.unmatchedDebit,
          credit: allRefundSplit.unmatchedCredit,
        },
      ].filter((line) => Number(line.debit) !== 0 || Number(line.credit) !== 0);
    },
  );
  const reconciliation = reconcileCash(openingCashDecimal, cashBridgeRows);
  const netCashFlow = new Decimal(reconciliation.netMovement);
  const cashBridge = reconciliation.bridge;
  const shiftOperatingNet = new Decimal(shiftCash.operatingNet);
  const combinedNetCashFlow = netCashFlow.plus(shiftOperatingNet);
  // ARGUS #1253: shift petty-cash outflow never reaches the payment-account
  // ledger, so the ledger-only closing balance overstated cash. Include the
  // shift operating movement and keep closing - opening = combined movement.
  const closingCash = new Decimal(reconciliation.closingCash).plus(shiftOperatingNet);
  const cashPosition = describeCashPosition({
    openingCash: openingCashDecimal,
    closingCash,
    windowStart: dateFrom,
    ledgerStartDate: earliestLedgerEntry._min.entryDate ?? null,
  });

  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const accountSources = new Map<string, Array<{ source: string; debit: string; credit: string }>>();
  for (const row of accountLedgerBySource) {
    const list = accountSources.get(row.accountId) ?? [];
    list.push({
      source: String(row.source),
      debit: row._sum.debit?.toString() ?? '0',
      credit: row._sum.credit?.toString() ?? '0',
    });
    accountSources.set(row.accountId, list);
  }

  const accountRefunds = new Map<string, SaleRefundLedgerEntry[]>();
  for (const entry of saleRefundEntries) {
    const list = accountRefunds.get(entry.accountId) ?? [];
    list.push({
      sourceId: entry.sourceId,
      debit: entry.debit.toString(),
      credit: entry.credit.toString(),
    });
    accountRefunds.set(entry.accountId, list);
  }

  const paymentAccountActivity: PaymentAccountActivityRow[] = Array.from(
    accountSources.entries(),
  )
    .map(([accountId, sources]) => {
      const account = accountMap.get(accountId);
      if (!account) return null;
      const refundEntries = accountRefunds.get(accountId) ?? [];
      const summary = summarizeAccountLedger(
        sources,
        refundEntries.length > 0
          ? classifySaleRefundEntries(refundEntries, { returnIds, saleIds })
          : undefined,
      );
      return {
        accountId: account.id,
        accountName: account.name,
        accountType: String(account.type),
        status: String(account.status),
        debit: summary.periodDebit.toFixed(2),
        credit: summary.periodCredit.toFixed(2),
        net: summary.periodMovement.toFixed(2),
        operatingDebit: summary.operatingDebit.toFixed(2),
        operatingCredit: summary.operatingCredit.toFixed(2),
        transfersNet: summary.transfersNet.toFixed(2),
        openingBalance: summary.openingBalance.toFixed(2),
        periodMovement: summary.periodMovement.toFixed(2),
        returnRefundCredits: summary.returnRefundCredits.toFixed(2),
        voidReversalCredits: summary.voidReversalCredits.toFixed(2),
        currentBalance: new Decimal(account.balance.toString()).toFixed(2),
      };
    })
    .filter((row): row is PaymentAccountActivityRow => row !== null)
    .sort(
      (a, b) =>
        Math.abs(parseFloat(b.periodMovement)) - Math.abs(parseFloat(a.periodMovement)),
    );

  const totalActiveBalance = accounts
    .filter((account) => account.status === 'ACTIVE')
    .reduce((sum, account) => sum.plus(account.balance.toString()), new Decimal(0));
  const sumRow = (
    field:
      | 'debit'
      | 'credit'
      | 'periodMovement'
      | 'operatingDebit'
      | 'operatingCredit'
      | 'transfersNet'
      | 'openingBalance',
  ) => paymentAccountActivity.reduce((sum, row) => sum.plus(row[field]), new Decimal(0));

  return {
    grossIncome: grossIncome.toFixed(2),
    nonCashIncome: nonCashIncome.toFixed(2),
    cashIncome: cashIncome.toFixed(2),
    refunds: refunds.toFixed(2),
    cashRefunds: cashRefunds.toFixed(2),
    nonCashRefunds: nonCashRefunds.toFixed(2),
    refundsByMethod,
    totalIncome: totalIncome.toFixed(2),
    incomeByMethod,
    paymentMethodReconciliation,
    missingPaymentSales: {
      count: missingPaymentSales._count._all,
      total: new Decimal(missingPaymentSales._sum.totalAmount?.toString() ?? '0').toFixed(2),
    },
    expensesByCategory: expCategories,
    totalExpenses: totalExpenses.toFixed(2),
    cashMovements: movements,
    shiftCash,
    shiftCashBridge: {
      ledgerNetCashFlow: netCashFlow.toFixed(2),
      shiftOperatingNet: shiftOperatingNet.toFixed(2),
      shiftOpeningFloatTransfer: new Decimal(shiftCash.openingFloatTransfer).toFixed(2),
      combinedNetCashFlow: combinedNetCashFlow.toFixed(2),
    },
    netMovement: netMovement.toFixed(2),
    openingCash: openingCashDecimal.toFixed(2),
    closingCash: closingCash.toFixed(2),
    cashPosition,
    netCashFlow: netCashFlow.toFixed(2),
    cashBridge,
    ledgerBreakdown: ledgerSummary.breakdown,
    ledgerBridge,
    paymentAccountActivity,
    paymentAccountTotals: {
      debit: sumRow('debit').toFixed(2),
      credit: sumRow('credit').toFixed(2),
      net: sumRow('periodMovement').toFixed(2),
      operatingDebit: sumRow('operatingDebit').toFixed(2),
      operatingCredit: sumRow('operatingCredit').toFixed(2),
      transfersNet: sumRow('transfersNet').toFixed(2),
      openingBalance: sumRow('openingBalance').toFixed(2),
      periodMovement: sumRow('periodMovement').toFixed(2),
      totalActiveBalance: totalActiveBalance.toFixed(2),
    },
  };
}
