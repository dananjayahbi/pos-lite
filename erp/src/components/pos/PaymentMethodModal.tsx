'use client';

import { useMemo, useRef } from 'react';
import { Banknote, CreditCard, Landmark, Layers, QrCode, Truck, Wallet } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { ClientPaymentMethod } from '@/lib/payments/payment-method-client';

export type PaymentMethodMode = string;

interface PaymentMethodOption {
  mode: string;
  label: string;
  hint?: string | undefined;
  icon: typeof Banknote;
}

interface PaymentMethodModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (mode: string) => void;
  /** Active tenant payment methods with at least one assigned account. */
  methods: ClientPaymentMethod[];
  allowSplit: boolean;
  /** Formatted amount due, shown above the method list. */
  totalLabel: string;
}

const NUMERIC_SHORTCUTS: Record<string, number> = {
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
  '5': 4,
  '6': 5,
  '7': 6,
  '8': 7,
  '9': 8,
};

function iconForMethod(method: ClientPaymentMethod) {
  switch (method.behavior) {
    case 'CASH':
      return Banknote;
    case 'BANK_TRANSFER':
      return Landmark;
    case 'LANKAQR':
      return QrCode;
    case 'CARD':
      return CreditCard;
    case 'DIGITAL_GATEWAY':
      return Wallet;
    case 'COD':
      return Truck;
    default:
      return Wallet;
  }
}

/**
 * Payment-method chooser as a real modal.
 *
 * Options are loaded from the tenant's Payment Methods configuration, so
 * custom gateways such as KOKO/Helapay appear alongside the defaults.
 */
export function PaymentMethodModal({
  open,
  onClose,
  onSelect,
  methods,
  allowSplit,
  totalLabel,
}: PaymentMethodModalProps) {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);

  const options = useMemo<PaymentMethodOption[]>(() => {
    const list: PaymentMethodOption[] = methods.map((method) => ({
      mode: method.id,
      label: method.name,
      icon: iconForMethod(method),
      ...(method.accounts.length > 1
        ? { hint: method.accounts.find((a) => a.isDefault)?.name ?? method.accounts[0]?.name }
        : {}),
    }));
    if (allowSplit) {
      list.push({ mode: 'split', label: 'Split', icon: Layers });
    }
    return list;
  }, [methods, allowSplit]);

  const focusAt = (index: number) => {
    const count = options.length;
    if (count === 0) return;
    const next = ((index % count) + count) % count;
    buttonsRef.current[next]?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = options
      .map((_, index) => buttonsRef.current[index])
      .filter((button): button is HTMLButtonElement => button != null);
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      focusAt(current + 1);
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      focusAt(current <= 0 ? buttons.length - 1 : current - 1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusAt(buttons.length - 1);
      return;
    }
    const numericIndex = NUMERIC_SHORTCUTS[event.key];
    if (numericIndex !== undefined && numericIndex < options.length) {
      event.preventDefault();
      onSelect(options[numericIndex]!.mode);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          buttonsRef.current[0]?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-display">Charge / Pay</DialogTitle>
          <DialogDescription className="font-body text-sm text-mist-ink">
            Choose a payment method. Use <kbd className="font-mono">↑</kbd>/
            <kbd className="font-mono">↓</kbd> then <kbd className="font-mono">Enter</kbd>, or press
            the number shown.
          </DialogDescription>
        </DialogHeader>

        <p className="font-body text-sm text-espresso">
          Total due{' '}
          <span className="font-mono text-lg font-bold text-terracotta">{totalLabel}</span>
        </p>

        {options.length === 0 ? (
          <p className="font-body text-sm text-terracotta">
            No active payment methods with assigned accounts. Add or assign an account under Payment
            Accounts → Payment Methods.
          </p>
        ) : (
          <div
            role="group"
            aria-label="Payment methods"
            onKeyDown={handleKeyDown}
            className="space-y-1.5"
          >
            {options.map((option, index) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.mode}
                  ref={(element) => {
                    buttonsRef.current[index] = element;
                  }}
                  type="button"
                  data-payment-method={option.mode}
                  aria-label={option.label}
                  onClick={() => onSelect(option.mode)}
                  className="border-mist/50 bg-pearl hover:border-terracotta hover:bg-linen focus-visible:ring-terracotta flex min-h-12 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left font-body text-sm text-espresso transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                >
                  <Icon className="text-terracotta h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{option.label}</span>
                    {option.hint && (
                      <span className="text-mist-ink block truncate text-[11px]">
                        {option.hint}
                      </span>
                    )}
                  </span>
                  {index < 9 && (
                    <kbd className="border-mist bg-linen font-mono text-mist-ink rounded border px-1.5 py-0.5 text-[11px]">
                      {index + 1}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
