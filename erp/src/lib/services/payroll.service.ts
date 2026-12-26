import Decimal from 'decimal.js';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { resolveAttendanceMonth } from '@/lib/utils/attendance-period';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { getStaffAttendanceReport } from '@/lib/services/timeclock.service';
import { getCommissionSummaryForUser } from '@/lib/services/commission.service';
import { AUDIT_ACTIONS, createAuditLog } from '@/lib/services/audit.service';
import {
  PAYROLL_PENDING_ACCOUNT_PREFIX,
  payrollPendingMarker,
  planPayrollCommission,
} from '@/lib/services/payrollCommission.core';
import { buildPayrollPostingPlan } from '@/lib/services/payrollPosting.core';
import { assertSufficientFunds, postLedgerEntries } from '@/lib/services/paymentAccount.service';
import { PaymentEntrySource } from '@/generated/prisma/client';
import {
  PAYROLL_STATUTORY_RATES,
  calculatePayroll,
  countWeekdaysInMonth,
  deriveNoPayDays,
  moneyString,
} from '@/lib/payroll/calculations';
import {
  PAYROLL_SETTINGS_STORAGE_KEY,
  readPayrollSettingsFromTenantSettings,
  resolveWorkingDays,
  type PayrollSettings,
} from '@/lib/payroll/payroll-settings';
import {
  summarizeScheduledAttendance,
  parseAttendanceCalendar,
} from '@/lib/attendance/attendanceCalendar.core';
import { assessPayrollRunReadiness } from '@/lib/payroll/run-readiness';
import { validatePayrollAdvance } from '@/lib/payroll/advance-validation.core';
import {
  assessAttendanceCompleteness,
  summarizeAttendanceCompleteness,
} from '@/lib/payroll/attendance-completeness.core';
import type { PayrollRunPaymentInfo } from '@/lib/payroll/payroll-run-status';
import { validatePayrollMonth, payrollMonthRangeDates } from '@/lib/payroll/payroll-month.core';
import type {
  PayrollPreview,
  PayrollPreviewRow,
  PayrollRowOverride,
} from '@/lib/payroll/types';

export type { PayrollPreview, PayrollPreviewRow, PayrollRowOverride };

function roleLabel(role: string): string {
  return role.replace(/_/g, ' ');
}

function staffLabel(fullName: string | null, email: string): string {
  return fullName?.trim() || staffDisplayName(email);
}

/**
 * Build the month's payroll rows from live staff, attendance and commission
 * data. This is the single source of truth for both the preview and the
 * generated run; the client may only override no-pay days and advances.
 */
export async function buildPayrollPreview(
  tenantId: string,
  month: string | null | undefined,
  overrides: PayrollRowOverride[] = [],
): Promise<PayrollPreview> {
  // ARGUS #382: a payroll month is never in the future, whichever entry point
  // (preview, generate, service test) reached this function.
  const requestedMonth = validatePayrollMonth(month);
  if (!requestedMonth.ok) {
    throw new ApiError(400, 'VALIDATION_ERROR', requestedMonth.message);
  }
  const range = resolveAttendanceMonth(requestedMonth.month);

  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { settings: true },
  });
  const settings = readPayrollSettingsFromTenantSettings(tenant.settings);
  const workingDays = resolveWorkingDays(settings, countWeekdaysInMonth(range.month));
  // One calendar for the payroll preview's attendance: the same rule the daily
  // page and the attendance report use (ARGUS #348).
  const attendanceCalendar = parseAttendanceCalendar(tenant.settings);

  const [staff, existingRun] = await Promise.all([
    prisma.user.findMany({
      where: {
        tenantId,
        deletedAt: null,
        isActive: true,
        role: { not: 'SUPER_ADMIN' },
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        nic: true,
        basicSalary: true,
        allowances: true,
        bankName: true,
        bankBranch: true,
        bankAccountNumber: true,
        epfNumber: true,
        etfNumber: true,
      },
      orderBy: [{ fullName: 'asc' }, { email: 'asc' }],
    }),
    prisma.payrollRun.findUnique({
      where: { tenantId_periodMonth: { tenantId, periodMonth: range.month } },
      select: { id: true },
    }),
  ]);

  const overrideByUser = new Map(overrides.map((override) => [override.userId, override]));

  const rows: PayrollPreviewRow[] = await Promise.all(
    staff.map(async (member) => {
      const [attendance, commission] = await Promise.all([
        getStaffAttendanceReport(tenantId, member.id, range.from, range.to, {
          calendar: attendanceCalendar,
        }),
        getCommissionSummaryForUser(tenantId, member.id, range.periodStart, range.periodEnd),
      ]);

      const override = overrideByUser.get(member.id);
      // ARGUS #1242: only scheduled working days can be no-pay/expected. A
      // weekend or holiday punch/override (e.g. the owner's short Saturday
      // punch) is never a day the company could have docked, and a manual
      // weekday override counts as an attendance record.
      const scheduledAttendance = summarizeScheduledAttendance(
        attendance.rows,
        attendanceCalendar,
      );
      const derivedNoPayDays = deriveNoPayDays(
        scheduledAttendance.absentDays,
        scheduledAttendance.halfDays,
      );
      const noPayDays =
        override?.noPayDays !== undefined && Number.isFinite(override.noPayDays)
          ? new Decimal(Math.max(0, override.noPayDays)).toDecimalPlaces(1)
          : derivedNoPayDays;
      const advanceDeduction =
        override?.advanceDeduction !== undefined && Number.isFinite(override.advanceDeduction)
          ? new Decimal(Math.max(0, override.advanceDeduction))
          : new Decimal(0);

      const basicSalary = member.basicSalary ?? new Decimal(0);
      const allowances = member.allowances ?? new Decimal(0);

      // ARGUS #376: a scheduled working day without a punch is ABSENT in the
      // shared calendar; this measures whether the month has any attendance
      // evidence at all, so an empty month is not silently treated as normal.
      const attendanceCompleteness = assessAttendanceCompleteness({
        expectedWorkingDays: scheduledAttendance.expectedWorkingDays,
        recordedDays: scheduledAttendance.recordedDays,
      });

      // ARGUS #379: there is no advance register, so the safe guard is to cap
      // the deduction at the employee's net pay before the advance.
      const baseComputed = calculatePayroll({
        basicSalary,
        allowances,
        overtimeMinutes: attendance.overtimeMinutes,
        overtimeMultiplier: settings.overtimeMultiplier,
        workingDays,
        commissionAmount: commission.unpaid,
        noPayDays,
        advanceDeduction: 0,
        employeeEpfRate: PAYROLL_STATUTORY_RATES.employeeEpf,
        employerEpfRate: PAYROLL_STATUTORY_RATES.employerEpf,
        employerEtfRate: PAYROLL_STATUTORY_RATES.employerEtf,
      });
      const advanceCheck = validatePayrollAdvance({
        requested: advanceDeduction,
        netBeforeAdvance: baseComputed.netSalary,
      });

      const computed = calculatePayroll({
        basicSalary,
        allowances,
        overtimeMinutes: attendance.overtimeMinutes,
        overtimeMultiplier: settings.overtimeMultiplier,
        workingDays,
        // Only unpaid commission is paid through payroll, so an earlier
        // standalone commission payout is never paid twice.
        commissionAmount: commission.unpaid,
        noPayDays,
        advanceDeduction: advanceCheck.allowed,
        employeeEpfRate: PAYROLL_STATUTORY_RATES.employeeEpf,
        employerEpfRate: PAYROLL_STATUTORY_RATES.employerEpf,
        employerEtfRate: PAYROLL_STATUTORY_RATES.employerEtf,
      });

      return {
        userId: member.id,
        staffName: staffLabel(member.fullName, member.email),
        staffEmail: member.email,
        role: roleLabel(member.role),
        nic: member.nic,
        bankName: member.bankName,
        bankBranch: member.bankBranch,
        bankAccountNumber: member.bankAccountNumber,
        epfNumber: member.epfNumber,
        etfNumber: member.etfNumber,
        ...computed,
        advanceLimit: advanceCheck.maxAdvance,
        advanceCapped: advanceCheck.capped,
        hasSalaryConfig:
          (member.basicSalary !== null && member.basicSalary.greaterThan(0)) ||
          (member.allowances !== null && member.allowances.greaterThan(0)),
        attendanceCompleteness,
      };
    }),
  );

  const totals = rows.reduce(
    (acc, row) => ({
      basic: acc.basic.add(row.basicSalary),
      allowances: acc.allowances.add(row.allowances),
      overtime: acc.overtime.add(row.overtimeAmount),
      commission: acc.commission.add(row.commissionAmount),
      gross: acc.gross.add(row.grossSalary),
      deductions: acc.deductions.add(row.totalDeductions),
      employeeEpf: acc.employeeEpf.add(row.employeeEpf),
      employerEpf: acc.employerEpf.add(row.employerEpf),
      employerEtf: acc.employerEtf.add(row.employerEtf),
      net: acc.net.add(row.netSalary),
      companyCost: acc.companyCost.add(row.totalCompanyCost),
    }),
    {
      basic: new Decimal(0),
      allowances: new Decimal(0),
      overtime: new Decimal(0),
      commission: new Decimal(0),
      gross: new Decimal(0),
      deductions: new Decimal(0),
      employeeEpf: new Decimal(0),
      employerEpf: new Decimal(0),
      employerEtf: new Decimal(0),
      net: new Decimal(0),
      companyCost: new Decimal(0),
    },
  );

  const attendanceSummary = summarizeAttendanceCompleteness(
    rows.map((row) => ({
      userId: row.userId,
      staffName: row.staffName,
      netSalary: row.netSalary,
      completeness: row.attendanceCompleteness,
    })),
  );

  return {
    month: range.month,
    label: range.label,
    periodStart: range.periodStart.toISOString(),
    periodEnd: range.periodEnd.toISOString(),
    workingDays,
    overtimeMultiplier: settings.overtimeMultiplier,
    rates: PAYROLL_STATUTORY_RATES,
    alreadyGenerated: Boolean(existingRun),
    runId: existingRun?.id ?? null,
    settings,
    rows,
    totals: {
      basic: moneyString(totals.basic),
      allowances: moneyString(totals.allowances),
      overtime: moneyString(totals.overtime),
      commission: moneyString(totals.commission),
      gross: moneyString(totals.gross),
      deductions: moneyString(totals.deductions),
      employeeEpf: moneyString(totals.employeeEpf),
      employerEpf: moneyString(totals.employerEpf),
      employerEtf: moneyString(totals.employerEtf),
      net: moneyString(totals.net),
      companyCost: moneyString(totals.companyCost),
    },
    attendanceSummary,
  };
}

export async function getPayrollPreview(
  tenantId: string,
  month: string | null | undefined,
  overrides: PayrollRowOverride[] = [],
): Promise<PayrollPreview> {
  return buildPayrollPreview(tenantId, month, overrides);
}

export interface GeneratePayrollInput {
  tenantId: string;
  month: string | null | undefined;
  generatedById: string;
  generatedByRole: string;
  overrides?: PayrollRowOverride[] | undefined;
  notes?: string | undefined;
  /** ARGUS #375: explicit acknowledgement of zero/unsalaried rows. */
  confirmZeroPayRun?: boolean | undefined;
  /** ARGUS #376: explicit acknowledgement of missing attendance records. */
  confirmIncompleteAttendance?: boolean | undefined;
}

export async function generatePayrollRun(input: GeneratePayrollInput) {
  const range = resolveAttendanceMonth(input.month);
  const preview = await buildPayrollPreview(input.tenantId, range.month, input.overrides ?? []);

  if (preview.alreadyGenerated) {
    throw ApiError.conflict(`Payroll for ${preview.label} has already been generated`);
  }

  // ARGUS #375: a zero/unconfigured preview must not silently consume the
  // tenant/month uniqueness lock. No staff is a hard refusal; zero pay or
  // unsalaried staff need an explicit acknowledgement.
  const readiness = assessPayrollRunReadiness(preview.rows);
  if (readiness.blocking) {
    throw ApiError.validation(readiness.blocking.message, {
      code: readiness.blocking.code,
    });
  }
  if (readiness.requiresConfirmation && !input.confirmZeroPayRun) {
    throw new ApiError(
      422,
      'PAYROLL_CONFIRMATION_REQUIRED',
      readiness.confirmationMessage ?? 'Confirm the payroll warnings before generating',
      { warnings: readiness.warnings },
    );
  }

  // ARGUS #376: an empty attendance month must be a deliberate choice.
  if (
    preview.attendanceSummary.requiresConfirmation &&
    !input.confirmIncompleteAttendance
  ) {
    throw new ApiError(
      422,
      'INCOMPLETE_ATTENDANCE',
      preview.attendanceSummary.message ??
        'Attendance is incomplete for this month; review it before generating payroll',
      {
        staffWithNoData: preview.attendanceSummary.staffWithNoData,
        staffNotScheduled: preview.attendanceSummary.staffNotScheduled,
        missingDays: preview.attendanceSummary.missingDays,
      },
    );
  }

  const costs = preview.rows.reduce(
    (acc, row) => ({
      basic: acc.basic.add(row.basicSalary),
      allowances: acc.allowances.add(row.allowances),
      overtime: acc.overtime.add(row.overtimeAmount),
      commission: acc.commission.add(row.commissionAmount),
      gross: acc.gross.add(row.grossSalary),
      deductions: acc.deductions.add(row.totalDeductions),
      employeeEpf: acc.employeeEpf.add(row.employeeEpf),
      employerEpf: acc.employerEpf.add(row.employerEpf),
      employerEtf: acc.employerEtf.add(row.employerEtf),
      net: acc.net.add(row.netSalary),
      companyCost: acc.companyCost.add(row.totalCompanyCost),
    }),
    {
      basic: new Decimal(0),
      allowances: new Decimal(0),
      overtime: new Decimal(0),
      commission: new Decimal(0),
      gross: new Decimal(0),
      deductions: new Decimal(0),
      employeeEpf: new Decimal(0),
      employerEpf: new Decimal(0),
      employerEtf: new Decimal(0),
      net: new Decimal(0),
      companyCost: new Decimal(0),
    },
  );

  const payrollDates = payrollMonthRangeDates(preview.month);
  const run = await prisma.$transaction(async (tx) => {
    const created = await tx.payrollRun.create({
      data: {
        tenantId: input.tenantId,
        periodMonth: preview.month,
        // @db.Date columns: plain UTC-midnight calendar dates, not local
        // midnight (which shifted periodStart to the previous day in IST).
        periodStart: payrollDates.periodStart,
        periodEnd: payrollDates.periodEnd,
        workingDays: preview.workingDays,
        overtimeMultiplier: new Decimal(preview.overtimeMultiplier),
        employeeEpfRate: new Decimal(PAYROLL_STATUTORY_RATES.employeeEpf),
        employerEpfRate: new Decimal(PAYROLL_STATUTORY_RATES.employerEpf),
        employerEtfRate: new Decimal(PAYROLL_STATUTORY_RATES.employerEtf),
        totalBasic: costs.basic,
        totalAllowances: costs.allowances,
        totalOvertime: costs.overtime,
        totalCommission: costs.commission,
        totalGross: costs.gross,
        totalDeductions: costs.deductions,
        totalEmployeeEpf: costs.employeeEpf,
        totalEmployerEpf: costs.employerEpf,
        totalEmployerEtf: costs.employerEtf,
        totalNet: costs.net,
        totalCompanyCost: costs.companyCost,
        generatedById: input.generatedById,
        notes: input.notes?.trim() || null,
        items: {
          create: preview.rows.map((row) => ({
            tenantId: input.tenantId,
            userId: row.userId,
            staffName: row.staffName,
            staffEmail: row.staffEmail,
            role: row.role,
            nic: row.nic,
            bankName: row.bankName,
            bankBranch: row.bankBranch,
            bankAccountNumber: row.bankAccountNumber,
            epfNumber: row.epfNumber,
            etfNumber: row.etfNumber,
            basicSalary: new Decimal(row.basicSalary),
            allowances: new Decimal(row.allowances),
            overtimeMinutes: row.overtimeMinutes,
            overtimeAmount: new Decimal(row.overtimeAmount),
            commissionAmount: new Decimal(row.commissionAmount),
            grossSalary: new Decimal(row.grossSalary),
            noPayDays: new Decimal(row.noPayDays),
            noPayDeduction: new Decimal(row.noPayDeduction),
            advanceDeduction: new Decimal(row.advanceDeduction),
            totalDeductions: new Decimal(row.totalDeductions),
            employeeEpf: new Decimal(row.employeeEpf),
            employerEpf: new Decimal(row.employerEpf),
            employerEtf: new Decimal(row.employerEtf),
            netSalary: new Decimal(row.netSalary),
          })),
        },
      },
      include: { items: true },
    });

    // ARGUS #372/#374: reserve the staff's current open commission against
    // this run without settling it. The records stay unpaid/paidAmount 0; the
    // linked payout is marked pending (hidden from payout history and from
    // standalone payouts) until the run is marked paid.
    for (const row of preview.rows) {
      if (new Decimal(row.commissionAmount).lte(0)) continue;

      const periodEnd = new Date(preview.periodEnd);
      // Same eligibility rule as getCommissionSummaryForUser: commission is
      // attributed by the sale accounting date (saleDate, else sale.createdAt),
      // not by when the record row was created. Without this match a backdated
      // sale paid on this run would not be reserved while a future-dated sale
      // created earlier would be.
      const records = await tx.commissionRecord.findMany({
        where: {
          tenantId: input.tenantId,
          userId: row.userId,
          sale: {
            status: { not: 'VOIDED' },
            OR: [
              { saleDate: { lte: periodEnd } },
              { saleDate: null, createdAt: { lte: periodEnd } },
            ],
          },
          OR: [
            { payoutId: null },
            { payout: { paymentAccountName: null } },
            {
              payout: {
                paymentAccountName: {
                  not: { startsWith: PAYROLL_PENDING_ACCOUNT_PREFIX },
                },
              },
            },
          ],
        },
        select: { id: true, earnedAmount: true, paidAmount: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });

      const plan = planPayrollCommission(records);
      if (plan.payable.lte(0)) continue;

      const payout = await tx.commissionPayout.create({
        data: {
          tenantId: input.tenantId,
          userId: row.userId,
          periodStart: new Date(preview.periodStart),
          periodEnd: new Date(preview.periodEnd),
          totalEarned: plan.payable,
          authorizedById: input.generatedById,
          // Pending marker: no account/expense yet and not a real payout.
          paymentAccountName: payrollPendingMarker(created.id),
          notes: JSON.stringify({
            note: `Pending settlement from ${preview.label} payroll`,
            payrollRunId: created.id,
          }),
        },
      });
      for (const record of plan.records) {
        await tx.commissionRecord.update({
          where: { id: record.id },
          data: { payoutId: payout.id },
        });
      }
    }

    return created;
  });

  await createAuditLog({
    tenantId: input.tenantId,
    actorId: input.generatedById,
    actorRole: input.generatedByRole,
    entityType: 'PayrollRun',
    entityId: run.id,
    action: AUDIT_ACTIONS.PAYROLL_RUN_GENERATED,
    after: {
      runId: run.id,
      periodMonth: run.periodMonth,
      itemCount: run.items.length,
      totalGross: run.totalGross.toString(),
      totalNet: run.totalNet.toString(),
      totalCompanyCost: run.totalCompanyCost.toString(),
    },
  });

  return getPayrollRun(input.tenantId, run.id);
}

export interface MarkPayrollPaidInput {
  tenantId: string;
  runId: string;
  actorId: string;
  actorRole: string;
  /** Account the salary is paid from; mandatory from ARGUS #373 onward. */
  paymentAccountId?: string | undefined;
  paidDate?: Date | undefined;
}

/**
 * ARGUS #372 — a generated run becomes PAID only through this action. It
 * settles the commission records reserved at generation (paidAmount/isPaid)
 * and moves the pending payroll payout onto its real payment date/account.
 */
export async function markPayrollRunPaid(input: MarkPayrollPaidInput) {
  const run = await prisma.payrollRun.findFirst({
    where: { id: input.runId, tenantId: input.tenantId },
    include: { items: true },
  });
  if (!run) throw ApiError.notFound('Payroll run not found');
  if (run.status === 'PAID') throw ApiError.conflict('Payroll run is already paid');
  if (run.status !== 'GENERATED') throw ApiError.conflict('Payroll run cannot be paid in its current state');

  if (!input.paymentAccountId) {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Select a payment account to pay payroll');
  }
  const paymentAccountId = input.paymentAccountId;

  const account = await prisma.paymentAccount.findFirst({
    where: { id: paymentAccountId, tenantId: input.tenantId },
    select: { id: true, name: true, status: true, pettyCashFund: { select: { id: true } } },
  });
  if (!account) throw ApiError.notFound('Payment account not found');
  if (account.status !== 'ACTIVE') throw ApiError.conflict(`Account "${account.name}" is closed`);
  if (account.pettyCashFund) {
    throw ApiError.conflict('Payroll must be paid from a bank/cash account, not a petty-cash fund');
  }

  const paidAt = input.paidDate ?? new Date();
  const marker = payrollPendingMarker(run.id);

  const expenseIds = await prisma.$transaction(async (tx) => {
    // Claim the GENERATED -> PAID transition atomically inside the same
    // transaction as the postings, so two concurrent "Mark paid" clicks cannot
    // both create salary expenses for the same run.
    const claimed = await tx.payrollRun.updateMany({
      where: { id: run.id, tenantId: input.tenantId, status: 'GENERATED' },
      data: { status: 'PAID' },
    });
    if (claimed.count === 0) {
      throw ApiError.conflict('Payroll run is already paid or no longer generated');
    }

    const payouts = await tx.commissionPayout.findMany({
      where: { tenantId: input.tenantId, paymentAccountName: marker },
      select: { id: true, userId: true, totalEarned: true },
    });

    const plan = buildPayrollPostingPlan({
      periodMonth: run.periodMonth,
      runId: run.id,
      totalCompanyCost: run.totalCompanyCost.toString(),
      commissionPayouts: payouts.map((payout) => ({
        id: payout.id,
        userId: payout.userId,
        amount: payout.totalEarned.toString(),
      })),
    });

    if (plan.legs.length > 0) {
      await assertSufficientFunds(
        tx,
        input.tenantId,
        paymentAccountId,
        plan.total,
      );
    }

    const createdExpenseIds: string[] = [];
    for (const leg of plan.legs) {
      const expense = await tx.expense.create({
        data: {
          tenantId: input.tenantId,
          category: leg.category,
          amount: new Decimal(leg.amount),
          description: leg.description,
          paymentAccountId,
          recordedById: input.actorId,
          expenseDate: paidAt,
        },
      });
      createdExpenseIds.push(expense.id);

      await postLedgerEntries(
        tx,
        input.tenantId,
        input.actorId,
        [
          {
            accountId: paymentAccountId,
            source: PaymentEntrySource.EXPENSE,
            sourceId: expense.id,
            description: leg.description.slice(0, 200),
            credit: leg.amount,
            entryDate: paidAt,
          },
        ],
        { allowPettyCashAccount: true },
      );

      if (leg.payoutId) {
        const records = await tx.commissionRecord.findMany({
          where: { tenantId: input.tenantId, payoutId: leg.payoutId },
          select: { id: true, earnedAmount: true },
        });
        for (const record of records) {
          await tx.commissionRecord.update({
            where: { id: record.id },
            data: { paidAmount: record.earnedAmount, isPaid: true },
          });
        }
        await tx.commissionPayout.update({
          where: { id: leg.payoutId },
          data: {
            paidAt,
            paymentAccountId: account.id,
            paymentAccountName: account.name,
            expenseId: expense.id,
          },
        });
      }
    }

    return createdExpenseIds;
  });

  await createAuditLog({
    tenantId: input.tenantId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    entityType: 'PayrollRun',
    entityId: run.id,
    action: AUDIT_ACTIONS.PAYROLL_RUN_PAID,
    after: {
      status: 'PAID',
      paidAt: paidAt.toISOString(),
      paymentAccountId: account.id,
      paymentAccountName: account.name,
      expenseIds,
      totalCompanyCost: run.totalCompanyCost.toString(),
      totalCommission: run.totalCommission.toString(),
    },
  });

  return getPayrollRun(input.tenantId, run.id);
}

/**
 * ARGUS #375 - undo a generated (but unpaid) run.
 *
 * Generation reserves the staff's open commission with a pending payout that
 * is not a real expense yet. Voiding releases those reservations and deletes
 * the run + item snapshots so the month can be generated again. A PAID run is
 * never touched because its expenses and ledger entries already exist.
 */
export async function voidPayrollRun(input: {
  tenantId: string;
  runId: string;
  actorId: string;
  actorRole: string;
}) {
  const run = await prisma.payrollRun.findFirst({
    where: { id: input.runId, tenantId: input.tenantId },
    select: { id: true, periodMonth: true, status: true, totalNet: true },
  });
  if (!run) throw ApiError.notFound('Payroll run not found');
  if (run.status === 'PAID') {
    throw ApiError.conflict(
      'A paid payroll run cannot be voided because its expenses are already posted',
    );
  }
  if (run.status !== 'GENERATED') {
    throw ApiError.conflict('Only a generated payroll run can be voided');
  }

  const marker = payrollPendingMarker(run.id);

  await prisma.$transaction(async (tx) => {
    // Claim the GENERATED run atomically so a concurrent "Mark paid" cannot
    // post expenses for a run that is being voided.
    const removed = await tx.payrollRun.deleteMany({
      where: { id: run.id, tenantId: input.tenantId, status: 'GENERATED' },
    });
    if (removed.count === 0) {
      throw ApiError.conflict('Only a generated payroll run can be voided');
    }

    const payouts = await tx.commissionPayout.findMany({
      where: { tenantId: input.tenantId, paymentAccountName: marker },
      select: { id: true },
    });

    if (payouts.length > 0) {
      const payoutIds = payouts.map((payout) => payout.id);
      await tx.commissionRecord.updateMany({
        where: { tenantId: input.tenantId, payoutId: { in: payoutIds } },
        data: { payoutId: null },
      });
      await tx.commissionPayout.deleteMany({
        where: { tenantId: input.tenantId, id: { in: payoutIds } },
      });
    }
  });

  await createAuditLog({
    tenantId: input.tenantId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    entityType: 'PayrollRun',
    entityId: run.id,
    action: AUDIT_ACTIONS.PAYROLL_RUN_VOIDED,
    before: {
      runId: run.id,
      periodMonth: run.periodMonth,
      status: run.status,
      totalNet: run.totalNet.toString(),
    },
  });

  return { id: run.id, periodMonth: run.periodMonth };
}

export async function getPayrollRun(tenantId: string, runId: string) {  const run = await prisma.payrollRun.findFirst({
    where: { id: runId, tenantId },
    include: {
      items: { orderBy: [{ staffName: 'asc' }] },
    },
  });
  if (!run) throw ApiError.notFound('Payroll run not found');
  return run;
}

/**
 * ARGUS #385: payment date/approver without new columns. The PAID audit entry
 * written by markPayrollRunPaid already carries paidAt and the actor, so read
 * the latest one instead of adding paidAt/paidById to the schema.
 */
export async function getPayrollRunPaymentInfo(
  tenantId: string,
  runId: string,
  status: string,
): Promise<PayrollRunPaymentInfo> {
  if (status !== 'PAID') {
    return { paidAt: null, approvedBy: null, approvedByRole: null, source: 'not-paid' };
  }

  const entry = await prisma.auditLog.findFirst({
    where: {
      tenantId,
      entityType: 'PayrollRun',
      entityId: runId,
      action: AUDIT_ACTIONS.PAYROLL_RUN_PAID,
    },
    orderBy: { createdAt: 'desc' },
    select: { actorId: true, actorRole: true, after: true },
  });

  if (!entry) {
    return { paidAt: null, approvedBy: null, approvedByRole: null, source: 'unavailable' };
  }

  const after =
    typeof entry.after === 'object' && entry.after !== null && !Array.isArray(entry.after)
      ? (entry.after as Record<string, unknown>)
      : {};
  const paidAt = typeof after.paidAt === 'string' ? after.paidAt : null;

  let approvedBy: string | null = null;
  if (entry.actorId) {
    const actor = await prisma.user.findFirst({
      where: { id: entry.actorId, tenantId },
      select: { fullName: true, email: true },
    });
    approvedBy = actor?.fullName?.trim() || actor?.email || null;
  }

  return {
    paidAt,
    approvedBy,
    approvedByRole: entry.actorRole ?? null,
    source: 'audit-log',
  };
}

/** Run detail for the Reports page, including derived payment metadata. */
export async function getPayrollRunDetail(tenantId: string, runId: string) {
  const run = await getPayrollRun(tenantId, runId);
  const payment = await getPayrollRunPaymentInfo(tenantId, run.id, run.status);
  return { ...run, payment };
}

export async function getPayrollRunForMonth(tenantId: string, month: string) {
  const range = resolveAttendanceMonth(month);
  return prisma.payrollRun.findUnique({
    where: { tenantId_periodMonth: { tenantId, periodMonth: range.month } },
    include: { items: { orderBy: [{ staffName: 'asc' }] } },
  });
}

export async function listPayrollRuns(tenantId: string, limit = 24) {
  return prisma.payrollRun.findMany({
    where: { tenantId },
    orderBy: [{ periodMonth: 'desc' }],
    take: Math.min(Math.max(limit, 1), 60),
    select: {
      id: true,
      periodMonth: true,
      status: true,
      totalGross: true,
      totalNet: true,
      totalCompanyCost: true,
      generatedAt: true,
      _count: { select: { items: true } },
    },
  });
}

/**
 * ARGUS #392: look up one month directly instead of scanning the latest N runs.
 * The Reports page previously requested `limit=60` and treated a month outside
 * that window as "no run exists", so an older run could not be downloaded.
 */
export async function getPayrollRunSummaryForMonth(tenantId: string, month: string) {
  const range = resolveAttendanceMonth(month);
  const run = await prisma.payrollRun.findUnique({
    where: { tenantId_periodMonth: { tenantId, periodMonth: range.month } },
    select: {
      id: true,
      periodMonth: true,
      status: true,
      totalGross: true,
      totalNet: true,
      totalCompanyCost: true,
      generatedAt: true,
      _count: { select: { items: true } },
    },
  });
  return run ? [run] : [];
}

export async function getPayrollSettings(tenantId: string): Promise<PayrollSettings> {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { settings: true },
  });
  return readPayrollSettingsFromTenantSettings(tenant.settings);
}

export async function updatePayrollSettings(input: {
  tenantId: string;
  actorId: string;
  actorRole: string;
  settings: PayrollSettings;
}): Promise<PayrollSettings> {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: input.tenantId },
    select: { settings: true },
  });
  const current =
    typeof tenant.settings === 'object' && tenant.settings !== null
      ? (tenant.settings as Record<string, unknown>)
      : {};

  const updated = await prisma.tenant.update({
    where: { id: input.tenantId },
    data: {
      settings: {
        ...current,
        [PAYROLL_SETTINGS_STORAGE_KEY]: input.settings,
      } as unknown as Prisma.InputJsonObject,
    },
    select: { settings: true },
  });

  await createAuditLog({
    tenantId: input.tenantId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    entityType: 'Tenant',
    entityId: input.tenantId,
    action: AUDIT_ACTIONS.PAYROLL_SETTINGS_UPDATED,
    after: input.settings as unknown as Prisma.InputJsonValue,
  });

  return readPayrollSettingsFromTenantSettings(updated.settings);
}

/** Update a payroll item's email delivery state after a payslip send. */
export async function markPayslipEmailed(
  tenantId: string,
  runId: string,
  userId: string,
  status: 'SENT' | 'NOT_CONFIGURED' | 'FAILED',
): Promise<void> {
  await prisma.payrollItem.updateMany({
    where: { tenantId, payrollRunId: runId, userId },
    data: {
      emailStatus: status,
      ...(status === 'SENT' ? { emailedAt: new Date() } : {}),
    },
  });
}

export type { PayrollSettings };
