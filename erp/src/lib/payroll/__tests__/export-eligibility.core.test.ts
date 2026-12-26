import { describe, expect, it } from 'vitest';
import {
  filterPayrollExportItems,
  isBankPayable,
  isStatutoryReportable,
  statutoryEarningsBase,
  summarizePayrollHeadcount,
  type PayrollEligibilityItem,
} from '@/lib/payroll/export-eligibility.core';

function item(patch: Partial<PayrollEligibilityItem> = {}): PayrollEligibilityItem {
  return {
    staffName: 'Amara',
    grossSalary: '50000.00',
    netSalary: '44000.00',
    employeeEpf: '4000.00',
    employerEpf: '6000.00',
    employerEtf: '1500.00',
    ...patch,
  };
}

const zero = item({
  staffName: 'Zero',
  grossSalary: '0.00',
  netSalary: '0.00',
  employeeEpf: '0.00',
  employerEpf: '0.00',
  employerEtf: '0.00',
});

describe('payroll export eligibility', () => {
  it('excludes zero-earnings rows from the bank worksheet', () => {
    const rows = filterPayrollExportItems([item(), zero], 'bank-sheet');
    expect(rows.map((row) => row.staffName)).toEqual(['Amara']);
  });

  it('keeps a zero-net row on the statutory return when contributions exist', () => {
    const advanceSettled = item({
      staffName: 'Advance',
      netSalary: '0.00',
      employeeEpf: '4000.00',
    });
    expect(isBankPayable(advanceSettled)).toBe(false);
    expect(isStatutoryReportable(advanceSettled)).toBe(true);
    expect(
      filterPayrollExportItems([advanceSettled, zero], 'statutory').map(
        (row) => row.staffName,
      ),
    ).toEqual(['Advance']);
  });

  it('never filters the summary scope', () => {
    expect(filterPayrollExportItems([item(), zero], 'summary')).toHaveLength(2);
  });

  it('reports paid, statutory and zero-earnings headcount separately', () => {
    const advanceSettled = item({
      staffName: 'Advance',
      netSalary: '0.00',
      employeeEpf: '4000.00',
    });
    expect(summarizePayrollHeadcount([item(), advanceSettled, zero])).toEqual({
      total: 3,
      paid: 1,
      zeroEarnings: 1,
      statutory: 2,
    });
  });

  it('reports statutory earnings after the no-pay deduction, never the pre-no-pay gross', () => {
    expect(statutoryEarningsBase('26000.00', '2000.00')).toBe('24000.00');
    expect(statutoryEarningsBase('425.09', '0.00')).toBe('425.09');
    expect(statutoryEarningsBase('100.00', '250.00')).toBe('0.00');
  });
});
