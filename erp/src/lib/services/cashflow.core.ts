import Decimal from 'decimal.js';
import { formatRupee } from '@/lib/format';

type Decimalish = number | string | { toString(): string };

export interface CashBridgeLineInput {
  source: string;
  debit: Decimalish;
  credit: Decimalish;
}

export interface CashReconciliation {
  /** Net movement as a 2dp string, ready for the API envelope. */
  netMovement: string;
  closingCash: number;
  bridge: Array<{ source: string; debit: string; credit: string; net: string }>;
}

/**
 * Ledger-truth cash reconciliation (ARGUS #416).
 *
 * Net cash flow is opening cash + every debit minus every credit in the window,
 * with one bridge line per ledger source. This is what reconciles to the payment
 * account balances; sales minus expenses is only a period operating summary.
 */
export function reconcileCash(openingCash: Decimalish, lines: CashBridgeLineInput[]): CashReconciliation {
  const opening = new Decimal(openingCash.toString());
  let net = new Decimal(0);

  const bridge = lines.map((line) => {
    const debit = new Decimal(line.debit.toString());
    const credit = new Decimal(line.credit.toString());
    const lineNet = debit.minus(credit);
    net = net.plus(lineNet);
    return {
      source: line.source,
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
      net: lineNet.toFixed(2),
    };
  });

  bridge.sort((a, b) => Math.abs(parseFloat(b.net)) - Math.abs(parseFloat(a.net)));

  return {
    netMovement: net.toFixed(2),
    closingCash: opening.plus(net).toDecimalPlaces(2).toNumber(),
    bridge,
  };
}

export interface RefundMethodTotal {
  method: string;
  total: Decimalish;
}

// ── Negative closing cash (ARGUS #1256) ─────────────────────────────────────

export interface CashPositionInput {
  openingCash: Decimalish;
  closingCash: Decimalish;
  /** First day of the report window. */
  windowStart: Date | string;
  /** Earliest ledger entry for the tenant, when one exists. */
  ledgerStartDate: Date | string | null;
}

export interface CashPositionInsight {
  isNegative: boolean;
  /** How far below zero the ledger closing falls (positive amount). */
  shortfall: number;
  /** The window starts before the tenant's first ledger entry. */
  predatesLedgerStart: boolean;
  /** First ledger entry date (`YYYY-MM-DD`), when known. */
  ledgerStartDate: string | null;
  message: string | null;
}

function dateKey(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Explain a negative ledger closing cash instead of presenting it as truth.
 *
 * A historical window can start before the store's first ledger entry, so the
 * "opening cash" is an incomplete history and the closing figure goes negative
 * even though the payment accounts hold positive balances. The report must say
 * that, rather than showing an unexplained negative balance (ARGUS #1256).
 */
export function describeCashPosition(input: CashPositionInput): CashPositionInsight {
  const closing = new Decimal(input.closingCash.toString());
  const isNegative = closing.lessThan(0);
  const ledgerStart = input.ledgerStartDate ? dateKey(input.ledgerStartDate) : null;
  const windowStart = dateKey(input.windowStart);
  const predatesLedgerStart = Boolean(
    isNegative && ledgerStart && windowStart && windowStart < ledgerStart,
  );

  if (!isNegative) {
    return {
      isNegative: false,
      shortfall: 0,
      predatesLedgerStart: false,
      ledgerStartDate: ledgerStart,
      message: null,
    };
  }

  const shortfall = closing.abs().toDecimalPlaces(2).toNumber();
  const opening = new Decimal(input.openingCash.toString()).toDecimalPlaces(2).toNumber();

  const message = predatesLedgerStart
    ? `Closing cash is negative (${formatRupee(-shortfall)}) because this period starts before the store's ledger begins (first entry ${ledgerStart}). The opening cash of ${formatRupee(opening)} is an incomplete history, so the negative closing is a bookkeeping gap, not an overdraft.`
    : `Closing cash is negative (${formatRupee(-shortfall)}) even though the payment accounts report positive balances. The window records more credits than ledger-supported funding, so treat this as a data gap - check the opening balances and entries before relying on the closing figure.`;

  return {
    isNegative: true,
    shortfall,
    predatesLedgerStart,
    ledgerStartDate: ledgerStart,
    message,
  };
}

// ── Ledger vs income-statement reconciliation (ARGUS #418) ──────────────────

/**
 * Ledger sources that move money between the tenant's own accounts. They change
 * an account balance but are not trading income or expense, so the report shows
 * them separately and never folds them into Money In / Money Out.
 */
export const TRANSFER_ENTRY_SOURCES = new Set([
  'FUND_TRANSFER',
  'DEPOSIT',
  'WITHDRAWAL',
  'CLOSING_TRANSFER',
]);

export type LedgerTreatment =
  | 'sale'
  | 'return_refund'
  | 'return_cancellation'
  | 'void_reversal'
  | 'opening'
  | 'transfer'
  | 'expense'
  | 'purchase_order'
  | 'adjustment'
  | 'unclassified';

export interface LedgerSourceRow {
  source: string;
  debit: Decimalish;
  credit: Decimalish;
}

export interface SaleRefundLedgerEntry {
  sourceId: string | null;
  debit: Decimalish;
  credit: Decimalish;
}

export interface SaleRefundSplit {
  returnDebit: number;
  returnCredit: number;
  voidDebit: number;
  voidCredit: number;
  unmatchedDebit: number;
  unmatchedCredit: number;
}

/**
 * A SALE_REFUND ledger row is used for three different populations:
 *
 *   - a return refund (sourceId = return id)
 *   - a void / full-sale reversal (sourceId = sale id)
 *   - a cancelled-return reversal (sourceId = `return-cancel:<return id>`)
 *
 * Grouping by source alone therefore mixes them together. Splitting by the
 * originating document is what lets the report reconcile ledger refunds to the
 * income statement's returns instead of showing one unexplained 136k credit.
 */
export function classifySaleRefundEntries(
  entries: SaleRefundLedgerEntry[],
  ids: { returnIds: Iterable<string>; saleIds: Iterable<string> },
): SaleRefundSplit {
  const returnIds = ids.returnIds instanceof Set ? ids.returnIds : new Set(ids.returnIds);
  const saleIds = ids.saleIds instanceof Set ? ids.saleIds : new Set(ids.saleIds);

  const totals = {
    returnDebit: new Decimal(0),
    returnCredit: new Decimal(0),
    voidDebit: new Decimal(0),
    voidCredit: new Decimal(0),
    unmatchedDebit: new Decimal(0),
    unmatchedCredit: new Decimal(0),
  };

  for (const entry of entries) {
    const debit = new Decimal(entry.debit.toString());
    const credit = new Decimal(entry.credit.toString());
    const sourceId = entry.sourceId ?? '';

    if (returnIds.has(sourceId) || sourceId.startsWith('return-cancel:')) {
      totals.returnDebit = totals.returnDebit.plus(debit);
      totals.returnCredit = totals.returnCredit.plus(credit);
    } else if (saleIds.has(sourceId)) {
      totals.voidDebit = totals.voidDebit.plus(debit);
      totals.voidCredit = totals.voidCredit.plus(credit);
    } else {
      totals.unmatchedDebit = totals.unmatchedDebit.plus(debit);
      totals.unmatchedCredit = totals.unmatchedCredit.plus(credit);
    }
  }

  return {
    returnDebit: totals.returnDebit.toDecimalPlaces(2).toNumber(),
    returnCredit: totals.returnCredit.toDecimalPlaces(2).toNumber(),
    voidDebit: totals.voidDebit.toDecimalPlaces(2).toNumber(),
    voidCredit: totals.voidCredit.toDecimalPlaces(2).toNumber(),
    unmatchedDebit: totals.unmatchedDebit.toDecimalPlaces(2).toNumber(),
    unmatchedCredit: totals.unmatchedCredit.toDecimalPlaces(2).toNumber(),
  };
}

export interface LedgerBreakdownLine {
  category: string;
  debit: number;
  credit: number;
  net: number;
  treatment: LedgerTreatment;
}

export interface AccountLedgerSummary {
  breakdown: LedgerBreakdownLine[];
  periodDebit: number;
  periodCredit: number;
  /** Every period movement, including opening balances and transfers. */
  periodMovement: number;
  /** Trading movement only; opening balances and internal transfers excluded. */
  operatingDebit: number;
  operatingCredit: number;
  operatingMovement: number;
  openingBalance: number;
  transfersNet: number;
  salesNet: number;
  returnRefundCredits: number;
  returnCancellationDebits: number;
  voidReversalCredits: number;
  voidReversalDebits: number;
  expensesNet: number;
  purchaseOrderPaymentsNet: number;
  adjustmentsNet: number;
  unclassifiedNet: number;
}

interface BreakdownAccumulator {
  category: string;
  treatment: LedgerTreatment;
  debit: Decimal;
  credit: Decimal;
}

/**
 * Classify a window's ledger rows into populations the income statement can be
 * reconciled against (sales, return refunds, void reversals, opening balances,
 * transfers, expenses, purchase-order payments and adjustments).
 *
 * Monetary decisions stay here rather than in the page so the UI can only
 * display what the server computed.
 */
export function summarizeAccountLedger(
  sources: LedgerSourceRow[],
  saleRefundSplit?: SaleRefundSplit,
): AccountLedgerSummary {
  const rows = new Map<string, BreakdownAccumulator>();

  const add = (
    category: string,
    treatment: LedgerTreatment,
    debit: Decimalish,
    credit: Decimalish,
  ) => {
    const existing = rows.get(category);
    const target =
      existing ??
      {
        category,
        treatment,
        debit: new Decimal(0),
        credit: new Decimal(0),
      };
    target.debit = target.debit.plus(debit.toString());
    target.credit = target.credit.plus(credit.toString());
    rows.set(category, target);
  };

  for (const row of sources) {
    const debit = new Decimal(row.debit.toString());
    const credit = new Decimal(row.credit.toString());
    const source = row.source;

    if (source === 'SALE_REFUND') {
      if (saleRefundSplit) {
        add('SALE_REFUND_RETURN', 'return_refund', 0, saleRefundSplit.returnCredit);
        if (saleRefundSplit.returnDebit !== 0) {
          add(
            'SALE_REFUND_CANCELLATION',
            'return_cancellation',
            saleRefundSplit.returnDebit,
            0,
          );
        }
        if (saleRefundSplit.voidCredit !== 0) {
          add('SALE_REFUND_VOID', 'void_reversal', 0, saleRefundSplit.voidCredit);
        }
        if (saleRefundSplit.voidDebit !== 0) {
          add('SALE_REFUND_VOID_DEBIT', 'void_reversal', saleRefundSplit.voidDebit, 0);
        }
        if (saleRefundSplit.unmatchedCredit !== 0 || saleRefundSplit.unmatchedDebit !== 0) {
          add(
            'SALE_REFUND_UNMATCHED',
            'unclassified',
            saleRefundSplit.unmatchedDebit,
            saleRefundSplit.unmatchedCredit,
          );
        }
      } else {
        add('SALE_REFUND', 'unclassified', debit, credit);
      }
      continue;
    }

    if (source === 'OPENING_BALANCE') {
      add(source, 'opening', debit, credit);
    } else if (source === 'SALE') {
      add(source, 'sale', debit, credit);
    } else if (source === 'EXPENSE') {
      add(source, 'expense', debit, credit);
    } else if (source === 'PURCHASE_ORDER_PAYMENT') {
      add(source, 'purchase_order', debit, credit);
    } else if (source === 'ADJUSTMENT') {
      add(source, 'adjustment', debit, credit);
    } else if (TRANSFER_ENTRY_SOURCES.has(source)) {
      add(source, 'transfer', debit, credit);
    } else {
      add(source, 'unclassified', debit, credit);
    }
  }

  const breakdown = Array.from(rows.values())
    .map((row) => ({
      category: row.category,
      debit: row.debit.toDecimalPlaces(2).toNumber(),
      credit: row.credit.toDecimalPlaces(2).toNumber(),
      net: row.debit.minus(row.credit).toDecimalPlaces(2).toNumber(),
      treatment: row.treatment,
    }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));

  const sumBy = (
    predicate: (line: LedgerBreakdownLine) => boolean,
    field: 'debit' | 'credit' | 'net',
  ) =>
    breakdown
      .filter(predicate)
      .reduce((total, line) => total.plus(line[field]), new Decimal(0))
      .toDecimalPlaces(2)
      .toNumber();

  const isOperating = (line: LedgerBreakdownLine) =>
    line.treatment !== 'opening' && line.treatment !== 'transfer';

  const periodDebit = sumBy(() => true, 'debit');
  const periodCredit = sumBy(() => true, 'credit');
  const operatingDebit = sumBy(isOperating, 'debit');
  const operatingCredit = sumBy(isOperating, 'credit');

  return {
    breakdown,
    periodDebit,
    periodCredit,
    periodMovement: new Decimal(periodDebit).minus(periodCredit).toDecimalPlaces(2).toNumber(),
    operatingDebit,
    operatingCredit,
    operatingMovement: new Decimal(operatingDebit)
      .minus(operatingCredit)
      .toDecimalPlaces(2)
      .toNumber(),
    openingBalance: sumBy((line) => line.treatment === 'opening', 'net'),
    transfersNet: sumBy((line) => line.treatment === 'transfer', 'net'),
    salesNet: sumBy((line) => line.treatment === 'sale', 'net'),
    returnRefundCredits: sumBy((line) => line.treatment === 'return_refund', 'credit'),
    returnCancellationDebits: sumBy(
      (line) => line.treatment === 'return_cancellation',
      'debit',
    ),
    voidReversalCredits: sumBy((line) => line.treatment === 'void_reversal', 'credit'),
    voidReversalDebits: sumBy((line) => line.treatment === 'void_reversal', 'debit'),
    expensesNet: sumBy((line) => line.treatment === 'expense', 'net'),
    purchaseOrderPaymentsNet: sumBy((line) => line.treatment === 'purchase_order', 'net'),
    adjustmentsNet: sumBy((line) => line.treatment === 'adjustment', 'net'),
    unclassifiedNet: sumBy((line) => line.treatment === 'unclassified', 'net'),
  };
}

export interface IncomeStatementBridgeInput {
  ledgerSales: Decimalish;
  statementGrossSales: Decimalish;
  ledgerReturnRefundCredits: Decimalish;
  ledgerReturnCancellationDebits: Decimalish;
  ledgerVoidReversalCredits: Decimalish;
  statementReturns: Decimalish;
  statementCashRefunds: Decimalish;
  openingBalancesExcluded: Decimalish;
}

export interface IncomeStatementBridge {
  sales: { ledger: number; statement: number; variance: number };
  refunds: {
    returnCredits: number;
    returnCancellations: number;
    voidReversals: number;
    statementReturns: number;
    statementCashRefunds: number;
    nonCashStatementRefunds: number;
    ledgerReturnNet: number;
    variance: number;
  };
  openingBalancesExcluded: number;
  exceptions: Array<{ code: 'SALES_VARIANCE' | 'RETURN_VARIANCE'; amount: number }>;
}

/**
 * Bridge the payment-account ledger to the period income statement. The two
 * describe different populations (ledger includes void reversals and opening
 * balances; the income statement includes non-cash refunds), so the report
 * needs explicit variances rather than pretending the totals are the same.
 */
export function buildIncomeStatementBridge(
  input: IncomeStatementBridgeInput,
): IncomeStatementBridge {
  const salesLedger = new Decimal(input.ledgerSales.toString());
  const salesStatement = new Decimal(input.statementGrossSales.toString());
  const salesVariance = salesLedger.minus(salesStatement);

  const returnCredits = new Decimal(input.ledgerReturnRefundCredits.toString());
  const returnCancellations = new Decimal(input.ledgerReturnCancellationDebits.toString());
  const voidReversals = new Decimal(input.ledgerVoidReversalCredits.toString());
  const statementReturns = new Decimal(input.statementReturns.toString());
  const statementCashRefunds = new Decimal(input.statementCashRefunds.toString());
  const ledgerReturnNet = returnCredits.minus(returnCancellations);
  const returnVariance = ledgerReturnNet.minus(statementCashRefunds);

  const exceptions: IncomeStatementBridge['exceptions'] = [];
  if (!salesVariance.toDecimalPlaces(2).equals(0)) {
    exceptions.push({
      code: 'SALES_VARIANCE',
      amount: salesVariance.toDecimalPlaces(2).toNumber(),
    });
  }
  if (!returnVariance.toDecimalPlaces(2).equals(0)) {
    exceptions.push({
      code: 'RETURN_VARIANCE',
      amount: returnVariance.toDecimalPlaces(2).toNumber(),
    });
  }

  return {
    sales: {
      ledger: salesLedger.toDecimalPlaces(2).toNumber(),
      statement: salesStatement.toDecimalPlaces(2).toNumber(),
      variance: salesVariance.toDecimalPlaces(2).toNumber(),
    },
    refunds: {
      returnCredits: returnCredits.toDecimalPlaces(2).toNumber(),
      returnCancellations: returnCancellations.toDecimalPlaces(2).toNumber(),
      voidReversals: voidReversals.toDecimalPlaces(2).toNumber(),
      statementReturns: statementReturns.toDecimalPlaces(2).toNumber(),
      statementCashRefunds: statementCashRefunds.toDecimalPlaces(2).toNumber(),
      nonCashStatementRefunds: statementReturns
        .minus(statementCashRefunds)
        .toDecimalPlaces(2)
        .toNumber(),
      ledgerReturnNet: ledgerReturnNet.toDecimalPlaces(2).toNumber(),
      variance: returnVariance.toDecimalPlaces(2).toNumber(),
    },
    openingBalancesExcluded: new Decimal(input.openingBalancesExcluded.toString())
      .toDecimalPlaces(2)
      .toNumber(),
    exceptions,
  };
}

// ── Shift cash movements (ARGUS #420) ───────────────────────────────────────

export interface ShiftCashMovementRow {
  type: string;
  count: number;
  total: Decimalish;
}

export interface ShiftCashSummary {
  openingFloat: number;
  manualIn: number;
  pettyCashOut: number;
  manualOut: number;
  /** As recorded on the shift: opening float + manual in - outflows. */
  recordedNet: number;
  /** Cash impact excluding the opening float, which is a transfer. */
  operatingNet: number;
  /** Opening float is cash moved into the drawer, not income. */
  openingFloatTransfer: number;
}

/**
 * Summarise shift cash movements so they can be reconciled to the ledger.
 *
 * The old page showed "Net Movement 165" (opening float 200 - petty cash out
 * 35) beside a ledger Net Cash Flow that did not include either, with no bridge
 * and no explanation that the 35 never reached expenses. Opening float is a
 * transfer from the safe: it is recorded on the shift but excluded from the
 * operating movement that bridges to the report (ARGUS #420).
 */
export function summarizeShiftCashMovements(
  rows: ShiftCashMovementRow[],
): ShiftCashSummary {
  const totals = {
    openingFloat: new Decimal(0),
    manualIn: new Decimal(0),
    pettyCashOut: new Decimal(0),
    manualOut: new Decimal(0),
  };

  for (const row of rows) {
    const amount = new Decimal(row.total.toString());
    if (row.type === 'OPENING_FLOAT') totals.openingFloat = totals.openingFloat.plus(amount);
    else if (row.type === 'MANUAL_IN') totals.manualIn = totals.manualIn.plus(amount);
    else if (row.type === 'PETTY_CASH_OUT') totals.pettyCashOut = totals.pettyCashOut.plus(amount);
    else if (row.type === 'MANUAL_OUT') totals.manualOut = totals.manualOut.plus(amount);
  }

  const openingFloat = totals.openingFloat.toDecimalPlaces(2);
  const manualIn = totals.manualIn.toDecimalPlaces(2);
  const pettyCashOut = totals.pettyCashOut.toDecimalPlaces(2);
  const manualOut = totals.manualOut.toDecimalPlaces(2);

  return {
    openingFloat: openingFloat.toNumber(),
    manualIn: manualIn.toNumber(),
    pettyCashOut: pettyCashOut.toNumber(),
    manualOut: manualOut.toNumber(),
    recordedNet: openingFloat
      .plus(manualIn)
      .minus(pettyCashOut)
      .minus(manualOut)
      .toDecimalPlaces(2)
      .toNumber(),
    operatingNet: manualIn.minus(pettyCashOut).minus(manualOut).toDecimalPlaces(2).toNumber(),
    openingFloatTransfer: openingFloat.toNumber(),
  };
}

// ── Payment-method allocation (ARGUS #419) ──────────────────────────────────

export type PaymentAllocationStatus = 'BALANCED' | 'UNALLOCATED' | 'OVERALLOCATED';

export interface PaymentMethodReconciliation {
  grossSales: number;
  allocated: number;
  /** Positive when completed sales have no payment rows. */
  unallocated: number;
  status: PaymentAllocationStatus;
  methods: Array<{ method: string; total: string }>;
}

/**
 * Reconcile the payment-method split to Gross Sales. A completed sale can have
 * no Payment rows (for example a cash sale recorded before payment capture was
 * wired up), and the old page silently showed method totals Rs 10,000 short of
 * Gross Sales. The gap is now an explicit unallocated line plus a status the
 * UI turns into a warning (ARGUS #419).
 */
export function reconcilePaymentMethods(
  grossSales: Decimalish,
  methods: RefundMethodTotal[],
): PaymentMethodReconciliation {
  const sales = new Decimal(grossSales.toString());
  let allocated = new Decimal(0);
  const byMethod = methods.map((row) => {
    const amount = new Decimal(row.total.toString());
    allocated = allocated.plus(amount);
    return { method: row.method, total: amount.toFixed(2) };
  });

  allocated = allocated.toDecimalPlaces(2);
  const unallocated = sales.minus(allocated).toDecimalPlaces(2);
  const status: PaymentAllocationStatus = unallocated.abs().lessThanOrEqualTo(0.005)
    ? 'BALANCED'
    : unallocated.greaterThan(0)
      ? 'UNALLOCATED'
      : 'OVERALLOCATED';

  return {
    grossSales: sales.toDecimalPlaces(2).toNumber(),
    allocated: allocated.toNumber(),
    unallocated: unallocated.toNumber(),
    status,
    methods: byMethod,
  };
}

/**
 * Split refunds into cash-impacting (CASH, CARD_REVERSAL) and non-cash
 * (STORE_CREDIT, EXCHANGE) so a cash-flow report never deducts credit refunds
 * that never left an account (ARGUS #417).
 */
export function splitCashRefunds(refunds: RefundMethodTotal[]): {
  total: number;
  cash: number;
  nonCash: number;
  byMethod: Array<{ method: string; total: string }>;
} {
  let total = new Decimal(0);
  let cash = new Decimal(0);
  const byMethod = refunds.map((row) => {
    const amount = new Decimal(row.total.toString());
    total = total.plus(amount);
    if (row.method === 'CASH' || row.method === 'CARD_REVERSAL') {
      cash = cash.plus(amount);
    }
    return { method: row.method, total: amount.toFixed(2) };
  });

  return {
    total: total.toDecimalPlaces(2).toNumber(),
    cash: cash.toDecimalPlaces(2).toNumber(),
    nonCash: total.minus(cash).toDecimalPlaces(2).toNumber(),
    byMethod,
  };
}

// ── Cash vs accrual sales (ARGUS #1252) ──────────────────────────────────────

/**
 * Tender methods that settle a sale without money entering a cash or bank
 * account. Store credit redeems a customer balance and exchange credit is the
 * value of a returned item; neither is cash income.
 */
export const NON_CASH_TENDER_METHODS = new Set([
  'STORE_CREDIT',
  'EXCHANGE_CREDIT',
  'NONE',
]);

export interface CashSalesSplit {
  grossSales: number;
  cashSales: number;
  nonCashSales: number;
  byMethod: Array<{ method: string; total: string }>;
}

/**
 * Split sales income into cash-settled and credit-settled portions.
 *
 * "Net Cash Income" used to be gross sales minus cash refunds, so a sale fully
 * paid with store credit was reported as cash income even though no money moved
 * (ARGUS #1252). Payment rows identify the credit-settled part; the remainder
 * (including sales with no payment rows) keeps its previous cash treatment, so
 * grossSales = cashSales + nonCashSales always reconciles.
 */
export function splitCashSales(
  grossSales: Decimalish,
  methods: RefundMethodTotal[],
): CashSalesSplit {
  const gross = new Decimal(grossSales.toString());
  let nonCash = new Decimal(0);
  const byMethod = methods.map((row) => {
    const amount = new Decimal(row.total.toString());
    if (NON_CASH_TENDER_METHODS.has(row.method)) {
      nonCash = nonCash.plus(amount);
    }
    return { method: row.method, total: amount.toFixed(2) };
  });

  nonCash = nonCash.toDecimalPlaces(2);
  return {
    grossSales: gross.toDecimalPlaces(2).toNumber(),
    cashSales: Decimal.max(gross.minus(nonCash), 0).toDecimalPlaces(2).toNumber(),
    nonCashSales: nonCash.toNumber(),
    byMethod,
  };
}
