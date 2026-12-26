"use client";

/**
 * Reusable +/− quantity stepper used inside the cart drawer, the cart page
 * and the product detail page. Purely controlled — the parent owns the
 * quantity value. Decimal units (kg, L) get an editable number input so the
 * visitor can order fractional amounts up to the available stock.
 */

import React, { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatQuantity,
  isValidQuantityForUnit,
  roundQuantity,
} from '@/lib/quantity';

interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  size?: 'sm' | 'md';
  className?: string;
  ariaLabel?: string;
  allowDecimal?: boolean;
  unitShortLabel?: string | undefined;
}

export function QuantityStepper({
  value,
  min = 1,
  max = 999,
  onChange,
  size = 'md',
  className,
  ariaLabel = 'Quantity',
  allowDecimal = false,
  unitShortLabel,
}: QuantityStepperProps) {
  const atMin = value <= min;
  const atMax = value >= max;
  const [draft, setDraft] = useState(formatQuantity(value));
  const [editing, setEditing] = useState(false);

  const dims =
    size === 'sm'
      ? 'h-7 w-7 text-xs'
      : 'h-9 w-9 text-sm';

  const commitDraft = (raw: string) => {
    const parsed = Number(raw);
    if (
      raw.trim() === '' ||
      !isValidQuantityForUnit(parsed, allowDecimal, { positive: true })
    ) {
      setDraft(formatQuantity(value));
      return;
    }
    const next = Math.min(roundQuantity(parsed), max);
    if (next < min) {
      setDraft(formatQuantity(value));
      return;
    }
    onChange(next);
    setDraft(formatQuantity(next));
  };

  const stepBy = (delta: number) => {
    const next = allowDecimal
      ? Math.min(max, Math.max(min, roundQuantity(value + delta)))
      : Math.min(max, Math.max(min, value + delta));
    setDraft(formatQuantity(next));
    onChange(next);
  };

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border border-white/15 bg-[#082017]',
        className,
      )}
      role="group"
      aria-label={ariaLabel}
    >
      <button
        type="button"
        onClick={() => stepBy(-1)}
        disabled={atMin}
        aria-label="Decrease quantity"
        className={cn(
          dims,
          'flex items-center justify-center text-[#cbd5e1] transition-colors hover:bg-[#97c93e] hover:text-[#051610] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#cbd5e1]',
          'rounded-l',
        )}
      >
        <Minus size={size === 'sm' ? 12 : 14} />
      </button>
      {allowDecimal ? (
        <span className="flex items-center border-x border-white/15">
          <input
            type="number"
            inputMode="decimal"
            min={min}
            max={max}
            step="any"
            value={editing ? draft : formatQuantity(value)}
            onFocus={() => {
              setDraft(formatQuantity(value));
              setEditing(true);
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              const parsed = Number(raw);
              if (
                raw.trim() !== '' &&
                isValidQuantityForUnit(parsed, true, { positive: true }) &&
                parsed >= min &&
                parsed <= max
              ) {
                onChange(roundQuantity(parsed));
              }
            }}
            onBlur={(e) => {
              commitDraft(e.target.value);
              setEditing(false);
            }}
            aria-label={ariaLabel}
            className={cn(
              'w-16 bg-transparent px-2 text-center font-medium tabular-nums text-white outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
              size === 'sm' ? 'text-xs' : 'text-sm',
            )}
          />
          {unitShortLabel ? (
            <span className="pr-2 text-xs text-[#94a3b8]">{unitShortLabel}</span>
          ) : null}
        </span>
      ) : (
        <span
          className={cn(
            'min-w-[2.25rem] border-x border-white/15 px-2 text-center font-medium tabular-nums text-white',
            size === 'sm' ? 'text-xs' : 'text-sm',
          )}
          aria-live="polite"
        >
          {value}
        </span>
      )}
      <button
        type="button"
        onClick={() => stepBy(1)}
        disabled={atMax}
        aria-label="Increase quantity"
        className={cn(
          dims,
          'flex items-center justify-center text-[#cbd5e1] transition-colors hover:bg-[#97c93e] hover:text-[#051610] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#cbd5e1]',
          'rounded-r',
        )}
      >
        <Plus size={size === 'sm' ? 12 : 14} />
      </button>
    </div>
  );
}
