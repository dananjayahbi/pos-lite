import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  existingLinks: 0,
  ensuredDefaultMethods: false,
}));

const mocks = vi.hoisted(() => ({
  paymentAccountFindFirst: vi.fn(),
  paymentAccountCount: vi.fn(),
  paymentAccountCreate: vi.fn(),
  paymentMethodOptionFindUnique: vi.fn(),
  paymentMethodAccountCount: vi.fn(),
  paymentMethodAccountCreate: vi.fn(),
  setupPettyCashFund: vi.fn(),
  ensureDefaultPaymentMethods: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findFirst: vi.fn() },
    paymentAccount: {
      findFirst: mocks.paymentAccountFindFirst,
      count: mocks.paymentAccountCount,
      create: mocks.paymentAccountCreate,
    },
    paymentMethodOption: { findUnique: mocks.paymentMethodOptionFindUnique },
    paymentMethodAccount: {
      count: mocks.paymentMethodAccountCount,
      create: mocks.paymentMethodAccountCreate,
    },
  },
}));

vi.mock('@/lib/services/petty-cash.service', () => ({
  setupPettyCashFund: mocks.setupPettyCashFund,
}));

vi.mock('@/lib/services/paymentMethod.service', () => ({
  ensureDefaultPaymentMethods: mocks.ensureDefaultPaymentMethods,
}));

import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';

describe('ensureDefaultPaymentSetup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.existingLinks = 0;
    state.ensuredDefaultMethods = false;
    mocks.paymentAccountFindFirst.mockResolvedValue(null);
    mocks.paymentAccountCount.mockResolvedValue(0);
    mocks.paymentAccountCreate.mockImplementation(async ({ data }: { data: { name: string; type: string; isDefault?: boolean } }) => ({
      id: `acct-${data.name}`,
      ...data,
    }));
    mocks.paymentMethodOptionFindUnique.mockImplementation(async ({ where }: { where: { tenantId_code: { code: string } } }) => ({
      id: `method-${where.tenantId_code.code}`,
    }));
    mocks.paymentMethodAccountCount.mockImplementation(async ({ where }: { where: { methodId: string } }) => {
      if (state.existingLinks > 0) return state.existingLinks;
      if (
        state.ensuredDefaultMethods &&
        (where.methodId === 'method-CASH' || where.methodId === 'method-BANK_TRANSFER')
      ) {
        return 1;
      }
      return 0;
    });
    mocks.paymentMethodAccountCreate.mockResolvedValue({ id: 'link-1' });
    mocks.setupPettyCashFund.mockResolvedValue({ created: true });
    mocks.ensureDefaultPaymentMethods.mockImplementation(async () => {
      state.ensuredDefaultMethods = true;
    });
  });

  it('seeds the required default accounts and Card/LankaQR -> Business Bank mappings for a fresh tenant', async () => {
    await ensureDefaultPaymentSetup('tenant-1', 'owner-1');

    expect(mocks.paymentAccountCreate).toHaveBeenCalledTimes(3);
    const createdAccounts = mocks.paymentAccountCreate.mock.calls.map(
      (call) =>
        (
          call[0] as {
            data: { name: string; type: string; isDefault?: boolean; balance: number };
          }
        ).data,
    );
    expect(createdAccounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Cash Drawer', type: 'CASH', isDefault: true, balance: 0 }),
        expect.objectContaining({ name: 'Business Bank Account', type: 'BANK', isDefault: true, balance: 0 }),
        expect.objectContaining({
          name: 'TransExpress COD Clearing Account',
          type: 'COURIER',
          isDefault: true,
          balance: 0,
        }),
      ]),
    );
    expect(mocks.setupPettyCashFund).toHaveBeenCalledWith('tenant-1', 'owner-1');

    const createdLinks = mocks.paymentMethodAccountCreate.mock.calls.map(
      (call) =>
        (
          call[0] as {
            data: { methodId: string; accountId: string; isDefault: boolean };
          }
        ).data,
    );
    expect(createdLinks).toEqual([
      expect.objectContaining({
        methodId: 'method-CARD',
        accountId: 'acct-Business Bank Account',
        isDefault: true,
      }),
      expect.objectContaining({
        methodId: 'method-LANKAQR',
        accountId: 'acct-Business Bank Account',
        isDefault: true,
      }),
    ]);
    expect(createdLinks.some((link) => link.methodId === 'method-BANK_TRANSFER')).toBe(false);
    expect(createdLinks.some((link) => link.accountId.startsWith('acct-TransExpress'))).toBe(false);
  });

  it('does not edit existing accounts or replace existing method mappings (live-safe)', async () => {
    mocks.paymentAccountFindFirst.mockImplementation(async ({ where }: { where: { name: string } }) => ({
      id: `existing-${where.name}`,
      name: where.name,
    }));
    state.existingLinks = 2;

    await ensureDefaultPaymentSetup('tenant-1', 'owner-1');

    expect(mocks.paymentAccountCreate).not.toHaveBeenCalled();
    expect(mocks.paymentMethodAccountCreate).not.toHaveBeenCalled();
    expect(mocks.setupPettyCashFund).toHaveBeenCalledWith('tenant-1', 'owner-1');
  });
});
