'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { addDays, formatPoDate } from './poDates';
import {
  resolvePaymentTerm,
  type PaymentTermUnit,
  type PaymentTermValue,
} from './paymentTerms';

/**
 * Payment terms for a purchase order.
 *
 * Enter a whole number and pick Days or Months; "Immediate" keeps the old
 * due-on-receipt option. The parent resolves the same `PaymentTermValue`
 * before submit/edit, so the due date preview and saved `paymentTermDays`
 * always agree.
 */

interface POPaymentTermsFieldProps {
  value: PaymentTermValue;
  onChange: (value: PaymentTermValue) => void;
  /** Local `yyyy-mm-dd` order date the due date is computed from. */
  orderDate: string;
  disabled?: boolean | undefined;
}

export function POPaymentTermsField({
  value,
  onChange,
  orderDate,
  disabled,
}: POPaymentTermsFieldProps) {
  const resolution = resolvePaymentTerm(value);
  const days = resolution.ok ? resolution.days : undefined;
  const dueDay = orderDate && days !== null && days !== undefined ? addDays(orderDate, days) : undefined;
  const unit: PaymentTermUnit = value.unit;
  const isMonths = unit === 'months';

  return (
    <div className="space-y-1.5">
      <Label htmlFor="po-payment-term-amount">Payment Terms</Label>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex items-center gap-2">
          <Input
            id="po-payment-term-amount"
            type="number"
            inputMode="numeric"
            min={isMonths ? 1 : 0}
            max={isMonths ? 12 : 365}
            step={1}
            aria-label="Payment term value"
            placeholder={isMonths ? 'e.g. 2' : 'e.g. 30'}
            value={value.immediate ? '' : value.amount}
            onChange={(event) =>
              onChange({ immediate: false, amount: event.target.value, unit })
            }
            disabled={disabled}
            className="h-9 w-24 border-sand bg-white"
          />

          <Select
            value={unit}
            onValueChange={(next) => {
              const nextUnit: PaymentTermUnit = next === 'months' ? 'months' : 'days';
              onChange({
                immediate: value.immediate,
                amount: value.immediate ? '' : value.amount,
                unit: nextUnit,
              });
            }}
            {...(disabled !== undefined ? { disabled } : {})}
          >
            <SelectTrigger
              id="po-payment-term-unit"
              aria-label="Payment term unit"
              className="h-9 w-28 border-sand bg-white"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="days">Days</SelectItem>
              <SelectItem value="months">Months</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          size="sm"
          variant={value.immediate ? 'default' : 'outline'}
          aria-pressed={value.immediate}
          className="h-9 border-sand px-2.5"
          onClick={() => onChange({ immediate: true, amount: '', unit })}
          disabled={disabled}
        >
          Immediate
        </Button>
      </div>

      {resolution.ok ? (
        <p className="text-xs text-mist-ink">
          {days === null
            ? 'Due immediately on receipt of goods.'
            : dueDay
              ? `Due ${formatPoDate(dueDay)} (${days} days after the order date).`
              : `Due ${days} days after the order date.`}
        </p>
      ) : (
        <p className="text-xs text-red-600" role="alert">
          {resolution.error}
        </p>
      )}
      {isMonths && !value.immediate ? (
        <p className="text-[11px] text-mist-ink">1 month = 30 days</p>
      ) : null}
    </div>
  );
}
