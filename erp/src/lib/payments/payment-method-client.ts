export type ClientPaymentBehavior =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'LANKAQR'
  | 'DIGITAL_GATEWAY'
  | 'COD';

export type ClientLegacyMethod =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'LANKAQR'
  | 'COD';

export interface ClientPaymentAccount {
  id: string;
  name: string;
  type: 'CASH' | 'BANK' | 'PAYMENT_GATEWAY' | 'COURIER' | 'WALLET' | 'CREDIT_CARD';
  accountNumber: string | null;
  isDefault: boolean;
}

export interface ClientPaymentMethod {
  id: string;
  code: string;
  name: string;
  behavior: ClientPaymentBehavior;
  isSystem: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  sortOrder: number;
  legacyMethod: ClientLegacyMethod;
  accounts: ClientPaymentAccount[];
}

export function effectiveDefaultAccount(
  method: Pick<ClientPaymentMethod, 'accounts'> | null | undefined,
  selectedId?: string | null,
) {
  if (!method) return null;
  if (selectedId && method.accounts.some((account) => account.id === selectedId)) {
    return method.accounts.find((account) => account.id === selectedId) ?? null;
  }
  return method.accounts.find((account) => account.isDefault) ?? method.accounts[0] ?? null;
}
