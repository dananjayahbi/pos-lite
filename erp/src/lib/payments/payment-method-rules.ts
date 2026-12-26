/**
 * Client/server-safe rules matching a tenant payment method behaviour to the
 * PaymentAccount types it may settle into.
 *
 * Courier accounts may only back COD methods (they hold COD cash before
 * remittance) and are never assignable to other customer payment methods.
 */

export type PaymentBehaviorRule =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'LANKAQR'
  | 'DIGITAL_GATEWAY'
  | 'COD';

export type PaymentAccountTypeKey =
  | 'CASH'
  | 'BANK'
  | 'PAYMENT_GATEWAY'
  | 'COURIER'
  | 'WALLET'
  | 'CREDIT_CARD';

export const PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES: Readonly<
  Record<PaymentBehaviorRule, readonly PaymentAccountTypeKey[]>
> = {
  CASH: ['CASH'],
  CARD: ['CREDIT_CARD', 'PAYMENT_GATEWAY', 'BANK'],
  BANK_TRANSFER: ['BANK'],
  LANKAQR: ['PAYMENT_GATEWAY', 'BANK'],
  DIGITAL_GATEWAY: ['PAYMENT_GATEWAY', 'BANK'],
  COD: ['COURIER'],
};

export const PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL: Readonly<
  Record<PaymentBehaviorRule, string>
> = {
  CASH: 'Cash accounts',
  CARD: 'Credit Card, Payment Gateway or Bank accounts',
  BANK_TRANSFER: 'Bank accounts',
  LANKAQR: 'Payment Gateway or Bank accounts',
  DIGITAL_GATEWAY: 'Payment Gateway or Bank accounts',
  COD: 'Courier COD accounts',
};

export function allowedAccountTypesForBehavior(
  behavior: PaymentBehaviorRule,
): readonly PaymentAccountTypeKey[] {
  return PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES[behavior];
}

export function isAccountTypeAllowedForBehavior(
  accountType: PaymentAccountTypeKey,
  behavior: PaymentBehaviorRule,
): boolean {
  if (accountType === 'COURIER') return behavior === 'COD';
  return PAYMENT_METHOD_ALLOWED_ACCOUNT_TYPES[behavior].includes(accountType);
}

export type PaymentMethodDirectionKey = 'INBOUND' | 'OUTBOUND' | 'BOTH';

export const PAYMENT_METHOD_DIRECTION_LABELS: Readonly<
  Record<PaymentMethodDirectionKey, string>
> = {
  INBOUND: 'Incoming (sales)',
  OUTBOUND: 'Outgoing (supplier payments)',
  BOTH: 'Both (sales + supplier payments)',
};

/**
 * Default usage direction for a method type. Cash and Bank Transfer can both
 * receive customer payments and settle supplier purchase orders; Card, QR,
 * gateway and COD are inbound-only unless explicitly configured otherwise.
 */
export function defaultDirectionForBehavior(
  behavior: PaymentBehaviorRule,
): PaymentMethodDirectionKey {
  return behavior === 'CASH' || behavior === 'BANK_TRANSFER' ? 'BOTH' : 'INBOUND';
}

/** Behavior labels for status/error copy. */
export const PAYMENT_METHOD_BEHAVIOR_LABELS: Readonly<
  Record<PaymentBehaviorRule, string>
> = {
  CASH: 'Cash',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank Transfer',
  LANKAQR: 'LankaQR',
  DIGITAL_GATEWAY: 'Digital Gateway',
  COD: 'COD (Cash on Delivery)',
};
