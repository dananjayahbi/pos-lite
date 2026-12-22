'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ClientPaymentAccount } from '@/lib/payments/payment-method-client';

interface PosPaymentAccountFieldProps {
  accounts: ClientPaymentAccount[];
  value: string;
  onChange: (accountId: string) => void;
  disabled?: boolean;
}

/** Optional account switcher for POS tenders that have multiple accounts. */
export function PosPaymentAccountField({
  accounts,
  value,
  onChange,
  disabled = false,
}: PosPaymentAccountFieldProps) {
  if (accounts.length <= 1) return null;
  return (
    <div>
      <Label htmlFor="pos-payment-account" className="mb-1 block font-body text-sm text-espresso">
        Payment account
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id="pos-payment-account" className="w-full">
          <SelectValue placeholder="Select account" />
        </SelectTrigger>
        <SelectContent>
          {accounts.map((account) => (
            <SelectItem key={account.id} value={account.id}>
              {account.name}
              {account.isDefault ? ' · Default' : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
