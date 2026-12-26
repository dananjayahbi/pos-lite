'use client';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PODiscountType } from './poTypes';

/**
 * Percentage-or-fixed discount with a type toggle.
 *
 * The value is kept as a raw string so a half-typed "1." or "" doesn't collapse
 * to `0` mid-edit; the caller parses it for the live summary.
 */
interface PODiscountFieldProps {
  type: PODiscountType | null;
  value: string;
  onTypeChange: (type: PODiscountType | null) => void;
  onValueChange: (value: string) => void;
  error?: string | undefined;
  disabled?: boolean | undefined;
}

const TYPE_OPTIONS: Array<{ value: PODiscountType; label: string }> = [
  { value: 'PERCENTAGE', label: '% off' },
  { value: 'FIXED', label: 'Fixed amount' },
];

export function PODiscountField({
  type,
  value,
  onTypeChange,
  onValueChange,
  error,
  disabled,
}: PODiscountFieldProps) {
  // The checkbox owns the on/off state; the type buttons only switch between
  // percentage and fixed once a discount is enabled.
  const handleToggle = (checked: boolean) => {
    if (checked) {
      onTypeChange(type ?? 'PERCENTAGE');
    } else {
      onTypeChange(null);
      onValueChange('');
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Checkbox
          id="po-discount-enabled"
          checked={type !== null}
          onCheckedChange={(checked) => handleToggle(checked === true)}
          disabled={disabled}
        />
        <Label htmlFor="po-discount-enabled" className="cursor-pointer">
          Discount
        </Label>
      </div>
      {type !== null ? (
        <>
          <div className="flex gap-2">
            <div className="flex gap-1" role="group" aria-label="Discount type">
              {TYPE_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={type === option.value ? 'default' : 'outline'}
                  aria-pressed={type === option.value}
                  onClick={() => onTypeChange(option.value)}
                  disabled={disabled}
                >
                  {option.label}
                </Button>
              ))}
            </div>
            <Input
              id="po-discount-value"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              max={type === 'PERCENTAGE' ? 100 : undefined}
              value={value}
              onChange={(event) => onValueChange(event.target.value)}
              placeholder={type === 'PERCENTAGE' ? '0' : '0.00'}
              className="w-28 font-mono"
              disabled={disabled}
            />
            <span className="self-center text-sm text-mist-ink">
              {type === 'PERCENTAGE' ? '%' : 'Rs.'}
            </span>
          </div>
          <p className="text-xs text-mist-ink">
            {type === 'PERCENTAGE'
              ? 'Applied to the subtotal, capped at 100%.'
              : 'Capped so the payable never goes below zero.'}
          </p>
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
        </>
      ) : (
        <p className="text-xs text-mist-ink">
          Tick Discount to apply a percentage or fixed-amount discount.
        </p>
      )}
    </div>
  );
}
