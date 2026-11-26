import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { buildPettyCashExportData } from '@/lib/services/petty-cash.service';
import { toCsv, csvDownloadResponse, type CsvColumn } from '@/lib/export';
import { toErrorResponse } from '@/lib/api/error-envelope';
import {
  buildPettyCashCashInCsv,
  formatPettyCashExportDate,
} from '@/lib/petty-cash/export-cash-in';
import { formatExpenseDayYmd } from '@/lib/expenses/expense-date';

const CATEGORY_LABEL: Record<string, string> = {
  RENT: 'Rent',
  SALARIES: 'Salaries',
  UTILITIES: 'Utilities',
  ADVERTISING: 'Advertising',
  MAINTENANCE: 'Maintenance',
  MISCELLANEOUS: 'Miscellaneous',
  OTHER: 'Other',
  STAFF_MEALS: 'Staff Meals',
  TEA_SUGAR: 'Tea & Sugar',
  OFFICE_STATIONERY: 'Office Stationery',
  TRAVEL: 'Travel',
  STAFF_COMMISSIONS: 'Staff Commissions',
};

export async function GET(request: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }
    const tenantId = session.user.tenantId;
    if (!tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }
    if (!hasPermission(session.user, PERMISSIONS.PETTY_CASH.viewPettyCash)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const data = await buildPettyCashExportData(tenantId, {
      dateFrom: searchParams.get('dateFrom') ?? undefined,
      dateTo: searchParams.get('dateTo') ?? undefined,
      category: searchParams.get('category') ?? undefined,
    });

    if (!data) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'No petty cash fund found' } },
        { status: 404 },
      );
    }

    const statementColumns: CsvColumn<{ label: string; value: string }>[] = [
      { header: 'Item', value: (r) => r.label },
      { header: 'Amount', value: (r) => r.value },
    ];
    const statementRows = [
      {
        label: data.period.filtered
          ? 'Opening Balance (period start)'
          : 'Opening Balance (all time)',
        value: data.balance.openingBalance.toFixed(2),
      },
      {
        label: data.period.filtered ? 'Cash In (Top-ups) (period)' : 'Cash In (Top-ups)',
        value: data.balance.totalTopUps.toFixed(2),
      },
      {
        label: data.period.filtered ? 'Total Expenses (period)' : 'Total Expenses',
        value: data.balance.totalExpenses.toFixed(2),
      },
      {
        label: data.period.filtered
          ? 'Closing Balance (period end)'
          : 'Closing Balance (all time)',
        value: data.balance.closingBalance.toFixed(2),
      },
    ];
    const statementCsv = toCsv(statementColumns, statementRows);
    const basisLines = [
      `Basis: ${data.period.label}`,
      ...(data.period.categoryFiltered
        ? [
            'The balance statement and cash-in rows cover the whole fund; the category filter applies only to the expenses and category totals below.',
          ]
        : []),
    ];

    const expenseColumns: CsvColumn<(typeof data.expenses)[number]>[] = [
      { header: 'Date', value: (r) => formatPettyCashExportDate(r.expenseDate) },
      { header: 'Category', value: (r) => CATEGORY_LABEL[r.category] ?? r.category },
      { header: 'Description', value: (r) => r.description },
      { header: 'Amount', value: (r) => r.amount.toFixed(2) },
      { header: 'Receipt URL', value: (r) => r.receiptImageUrl ?? '' },
      { header: 'Recorded By', value: (r) => r.recordedByEmail },
    ];
    const expensesCsv = toCsv(expenseColumns, data.expenses);

    const categoryColumns: CsvColumn<(typeof data.byCategory)[number]>[] = [
      { header: 'Category', value: (r) => CATEGORY_LABEL[r.category] ?? r.category },
      { header: 'Count', value: (r) => r.count },
      { header: 'Total', value: (r) => r.total.toFixed(2) },
    ];
    const categoriesCsv = toCsv(categoryColumns, data.byCategory);
    const cashInCsv = buildPettyCashCashInCsv(data.topUps);

    const sections = [
      `${data.fund.name} - Petty Cash Audit Trail`,
      '',
      ...basisLines,
      '',
      'BALANCE STATEMENT',
      statementCsv,
      '',
      'CASH IN (TOP-UPS)',
      cashInCsv,
      '',
      'EXPENSES',
      expensesCsv,
      '',
      'CATEGORY TOTALS',
      categoriesCsv,
    ];
    const csv = sections.join('\r\n');

    const filename = `petty-cash-export-${formatExpenseDayYmd()}.csv`;
    return csvDownloadResponse(csv, filename);
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/petty-cash/export');
  }
}
