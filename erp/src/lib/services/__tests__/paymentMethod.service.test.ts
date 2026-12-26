import { describe, expect, it, vi } from 'vitest';

import {
  ensureDefaultPaymentMethods,
  legacyMethodForBehavior,
  resolveSaleMethodAccount,
  resolveSalePaymentMethod,
} from '@/lib/services/paymentMethod.service';
import {
  defaultDirectionForBehavior,
  isAccountTypeAllowedForBehavior,
  PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES,
} from '@/lib/payments/payment-method-rules';
import { CreatePaymentMethodOptionSchema } from '@/lib/validators/payment-method.validators';

function makeClient(overrides: Record<string, unknown> = {}) {
  return {
    paymentMethodOption: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    paymentMethodAccount: { findMany: vi.fn(), create: vi.fn(), upsert: vi.fn(), delete: vi.fn(), updateMany: vi.fn() },
    paymentAccount: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    ...overrides,
  };
}

describe('legacyMethodForBehavior', () => {
  it('maps custom digital gateways onto the digital legacy bucket', () => {
    expect(legacyMethodForBehavior('CASH')).toBe('CASH');
    expect(legacyMethodForBehavior('CARD')).toBe('CARD');
    expect(legacyMethodForBehavior('BANK_TRANSFER')).toBe('BANK_TRANSFER');
    expect(legacyMethodForBehavior('LANKAQR')).toBe('LANKAQR');
    expect(legacyMethodForBehavior('DIGITAL_GATEWAY')).toBe('CARD');
    expect(legacyMethodForBehavior('COD')).toBe('COD');
  });
});

describe('payment method account compatibility rules', () => {
  it('allows only matching account types per behaviour', () => {
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.CASH).toEqual(['CASH']);
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.CARD).toEqual([
      'CREDIT_CARD',
      'PAYMENT_GATEWAY',
      'BANK',
    ]);
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.BANK_TRANSFER).toEqual(['BANK']);
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.LANKAQR).toEqual([
      'PAYMENT_GATEWAY',
      'BANK',
    ]);
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.DIGITAL_GATEWAY).toEqual([
      'PAYMENT_GATEWAY',
      'BANK',
    ]);
    expect(PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES.COD).toEqual(['COURIER']);

    expect(isAccountTypeAllowedForBehavior('CASH', 'CASH')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('CASH', 'DIGITAL_GATEWAY')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('CREDIT_CARD', 'CARD')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('CASH', 'CARD')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('PAYMENT_GATEWAY', 'CARD')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('BANK', 'CARD')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('PAYMENT_GATEWAY', 'DIGITAL_GATEWAY')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('BANK', 'DIGITAL_GATEWAY')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('PAYMENT_GATEWAY', 'LANKAQR')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('BANK', 'LANKAQR')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('CREDIT_CARD', 'LANKAQR')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('PAYMENT_GATEWAY', 'CASH')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('COURIER', 'DIGITAL_GATEWAY')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('COURIER', 'CARD')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('COURIER', 'LANKAQR')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('COURIER', 'CASH')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('COURIER', 'COD')).toBe(true);
    expect(isAccountTypeAllowedForBehavior('BANK', 'COD')).toBe(false);
    expect(isAccountTypeAllowedForBehavior('CASH', 'COD')).toBe(false);
  });

  it('does not allow creating a custom Cash method', () => {
    const parsed = CreatePaymentMethodOptionSchema.safeParse({
      name: 'QA Cash Gateway',
      behavior: 'CASH',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts COD as a custom tender type', () => {
    const parsed = CreatePaymentMethodOptionSchema.safeParse({
      name: 'COD',
      behavior: 'COD',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('resolveSalePaymentMethod', () => {
  it('resolves an active custom method and rejects legacy mismatch', async () => {
    const client = makeClient();
    client.paymentMethodOption.findFirst.mockResolvedValue({
      id: 'm1',
      tenantId: 't1',
      code: 'custom_koko',
      name: 'KOKO',
      behavior: 'DIGITAL_GATEWAY',
      isSystem: false,
      isActive: true,
      requiresReference: true,
      allowSplit: true,
    });
    const method = await resolveSalePaymentMethod(client as never, 't1', 'm1', 'CARD');
    expect(method).toMatchObject({
      id: 'm1',
      name: 'KOKO',
      behavior: 'DIGITAL_GATEWAY',
      legacyMethod: 'CARD',
      requiresReference: true,
    });

    await expect(
      resolveSalePaymentMethod(client as never, 't1', 'm1', 'CASH'),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_METHOD_MISMATCH' });
  });

  it('rejects inactive or foreign methods', async () => {
    const client = makeClient();
    client.paymentMethodOption.findFirst.mockResolvedValue({
      id: 'm1',
      behavior: 'CARD',
      isActive: false,
    });
    await expect(
      resolveSalePaymentMethod(client as never, 't1', 'm1', 'CARD'),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_METHOD_UNAVAILABLE' });
  });

  it('rejects an outbound-only method for a sale', async () => {
    const client = makeClient();
    client.paymentMethodOption.findFirst.mockResolvedValue({
      id: 'm1',
      behavior: 'BANK_TRANSFER',
      direction: 'OUTBOUND',
      isActive: true,
    });
    await expect(
      resolveSalePaymentMethod(client as never, 't1', 'm1'),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_METHOD_UNAVAILABLE' });
  });
});

describe('payment method direction defaults', () => {
  it('defaults Cash + Bank Transfer to BOTH and the rest to INBOUND', () => {
    expect(defaultDirectionForBehavior('CASH')).toBe('BOTH');
    expect(defaultDirectionForBehavior('BANK_TRANSFER')).toBe('BOTH');
    expect(defaultDirectionForBehavior('CARD')).toBe('INBOUND');
    expect(defaultDirectionForBehavior('LANKAQR')).toBe('INBOUND');
    expect(defaultDirectionForBehavior('DIGITAL_GATEWAY')).toBe('INBOUND');
    expect(defaultDirectionForBehavior('COD')).toBe('INBOUND');
  });
});

describe('resolveSaleMethodAccount', () => {
  const method = {
    id: 'm1',
    code: 'custom_koko',
    name: 'KOKO',
    behavior: 'DIGITAL_GATEWAY' as const,
    isSystem: false,
    requiresReference: false,
    allowSplit: true,
    legacyMethod: 'CARD' as const,
  };

  it('returns the preferred account when it is actively assigned to the method', async () => {
    const client = makeClient();
    client.paymentMethodAccount.findMany.mockResolvedValue([
      {
        isDefault: false,
        account: { id: 'a1', name: 'KOKO Gateway', type: 'PAYMENT_GATEWAY', status: 'ACTIVE', isDefault: false, pettyCashFund: null },
      },
      {
        isDefault: true,
        account: { id: 'a2', name: 'KOKO Backup', type: 'PAYMENT_GATEWAY', status: 'ACTIVE', isDefault: false, pettyCashFund: null },
      },
    ]);

    await expect(
      resolveSaleMethodAccount(client as never, 't1', method, 'a1'),
    ).resolves.toEqual({ id: 'a1', name: 'KOKO Gateway', type: 'PAYMENT_GATEWAY' });
    await expect(
      resolveSaleMethodAccount(client as never, 't1', method),
    ).resolves.toEqual({ id: 'a2', name: 'KOKO Backup', type: 'PAYMENT_GATEWAY' });

    await expect(
      resolveSaleMethodAccount(client as never, 't1', method, 'other-account'),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_ACCOUNT_NOT_ASSIGNED' });
  });

  it('rejects a custom method with no active assigned account', async () => {
    const client = makeClient();
    client.paymentMethodAccount.findMany.mockResolvedValue([
      {
        isDefault: false,
        account: { id: 'a1', name: 'Closed Gateway', type: 'PAYMENT_GATEWAY', status: 'CLOSED', isDefault: false, pettyCashFund: null },
      },
    ]);
    await expect(
      resolveSaleMethodAccount(client as never, 't1', method),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_ACCOUNT_REQUIRED' });
  });

  it('allows a bank account assigned to a custom digital gateway', async () => {
    const client = makeClient();
    client.paymentMethodAccount.findMany.mockResolvedValue([
      {
        isDefault: true,
        account: { id: 'bank-1', name: 'Commercial Bank Account', type: 'BANK', status: 'ACTIVE', isDefault: true, pettyCashFund: null },
      },
    ]);
    await expect(
      resolveSaleMethodAccount(client as never, 't1', method),
    ).resolves.toEqual({
      id: 'bank-1',
      name: 'Commercial Bank Account',
      type: 'BANK',
    });
  });

  it('ignores a wrongly typed or courier account even if an old mapping exists', async () => {
    for (const invalid of [
      { id: 'cash-1', name: 'Cash Drawer', type: 'CASH', status: 'ACTIVE', isDefault: true, pettyCashFund: null },
      { id: 'courier-1', name: 'Courier COD', type: 'COURIER', status: 'ACTIVE', isDefault: true, pettyCashFund: null },
    ]) {
      const client = makeClient();
      client.paymentMethodAccount.findMany.mockResolvedValue([
        { isDefault: true, account: invalid },
      ]);
      await expect(
        resolveSaleMethodAccount(client as never, 't1', method),
      ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_ACCOUNT_REQUIRED' });
    }
  });

  it('falls back to the legacy account type only for system methods', async () => {
    const client = makeClient();
    client.paymentMethodAccount.findMany.mockResolvedValue([]);
    client.paymentAccount.findFirst.mockResolvedValue({
      id: 'cash-1',
      name: 'Cash',
      type: 'CASH',
      isDefault: true,
    });
    const cashMethod = {
      id: 'sys-cash',
      code: 'CASH',
      name: 'Cash',
      behavior: 'CASH' as const,
      isSystem: true,
      requiresReference: false,
      allowSplit: true,
      legacyMethod: 'CASH' as const,
    };
    const account = await resolveSaleMethodAccount(client as never, 't1', cashMethod);
    expect(account).toEqual({ id: 'cash-1', name: 'Cash', type: 'CASH' });
    expect(client.paymentMethodAccount.upsert).toHaveBeenCalled();
  });
});

describe('ensureDefaultPaymentMethods', () => {
  it('creates the built-in COD method and maps courier accounts to it', async () => {
    const client = makeClient();
    client.paymentMethodOption.findMany.mockResolvedValue([]);
    client.paymentMethodOption.create.mockImplementation(
      async (args: {
        data: {
          code: string;
          name: string;
          behavior: string;
          allowSplit: boolean;
          sortOrder: number;
        };
      }) => ({ ...args.data, id: `m-${args.data.code}` }),
    );
    client.paymentAccount.findMany.mockResolvedValue([
      { id: 'courier-1', type: 'COURIER', isDefault: true },
    ]);
    client.paymentMethodAccount.findMany.mockResolvedValue([]);
    client.paymentMethodAccount.upsert.mockResolvedValue({ id: 'link-1' });

    await ensureDefaultPaymentMethods('t1', client as never);

    const createdCod = client.paymentMethodOption.create.mock.calls.find(
      (call: unknown[]) => (call[0] as { data: { code: string } }).data.code === 'COD',
    );
    expect(createdCod).toBeDefined();
    expect((createdCod![0] as { data: Record<string, unknown> }).data).toMatchObject({
      code: 'COD',
      name: 'COD',
      behavior: 'COD',
      direction: 'INBOUND',
      isSystem: true,
      isActive: true,
      allowSplit: true,
      sortOrder: 5,
    });
    expect(client.paymentMethodAccount.upsert).toHaveBeenCalledWith({
      where: { methodId_accountId: { methodId: 'm-COD', accountId: 'courier-1' } },
      create: {
        id: expect.any(String),
        tenantId: 't1',
        methodId: 'm-COD',
        accountId: 'courier-1',
        isDefault: true,
      },
      update: {},
    });
  });
});
