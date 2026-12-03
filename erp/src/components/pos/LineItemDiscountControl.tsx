'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import type { UserRole } from '@/generated/prisma/client';
import { useCartStore } from '@/stores/cartStore';
import type { CartItem } from '@/stores/cartStore';
import { POS_DISCOUNT_THRESHOLDS } from '@/config/pos.config';
import { formatRupee } from '@/lib/format';

interface LineItemDiscountControlProps {
  item: CartItem;
}

const PRIVILEGED_ROLES: UserRole[] = ['MANAGER', 'OWNER', 'SUPER_ADMIN'];

export function LineItemDiscountControl({ item }: LineItemDiscountControlProps) {
  const { data: session } = useSession();
  const setLineDiscount = useCartStore((s) => s.setLineDiscount);
  const setActiveLine = useCartStore((s) => s.setActiveLine);

  const [mode, setMode] = useState<'percent' | 'fixed'>('percent');
  const [inputValue, setInputValue] = useState('');
  const [overrideBlocked, setOverrideBlocked] = useState(false);

  const role = session?.user?.role;
  const isPrivileged = role != null && PRIVILEGED_ROLES.includes(role);

  const lineTotal = item.unitPrice * item.quantity;
  const parsedInput = parseFloat(inputValue) || 0;
  const hasActiveDiscount = item.discountPercent > 0;
  const appliedDiscountAmount = (lineTotal * item.discountPercent) / 100;

  const effectivePercent =
    mode === 'percent'
      ? parsedInput
      : lineTotal > 0
        ? (parsedInput / lineTotal) * 100
        : 0;

  const discountAmount = (lineTotal * effectivePercent) / 100;
  const newLineTotal = lineTotal - discountAmount;
  const exceedsTotal = newLineTotal < 0;
  const needsOverride = !isPrivileged && effectivePercent > POS_DISCOUNT_THRESHOLDS.lineItemMaxPercent;

  const handleApply = () => {
    if (exceedsTotal) return;
    if (needsOverride) {
      setOverrideBlocked(true);
      return;
    }
    setLineDiscount(item.variantId, effectivePercent);
    setActiveLine(null);
  };

  /** Explicit removal — typing 0 cannot clear because Apply needs a positive value. */
  const handleRemove = () => {
    setLineDiscount(item.variantId, 0);
    setInputValue('');
    setOverrideBlocked(false);
    setActiveLine(null);
  };

  return (
    <div className="px-4 py-2 bg-linen/50 border-t border-mist/20">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <span className="font-body text-[11px] text-mist-ink">
          Line discount{hasActiveDiscount ? ` - applied ${item.discountPercent}% off` : ''}
        </span>
        {hasActiveDiscount && (
          <button
            type="button"
            onClick={handleRemove}
            className="font-body text-[11px] text-[#9B2226] hover:text-[#9B2226]/80 transition-colors"
            aria-label={`Remove discount from ${item.productName}`}
          >
            Remove discount
          </button>
        )}
      </div>

      {hasActiveDiscount && (
        <p className="mb-1.5 font-body text-[11px] text-[#2D6A4F]">
          Applied: {item.discountPercent}% off ({formatRupee(appliedDiscountAmount)})
        </p>
      )}

      <div className="flex items-center gap-2">
        {/* Mode toggle */}
        <div className="flex shrink-0">
          <button
            type="button"
            onClick={() => { setMode('percent'); setInputValue(''); }}
            className={`px-2.5 py-1 text-xs font-body rounded-l-md transition-colors ${
              mode === 'percent'
                ? 'bg-sand text-espresso'
                : 'bg-transparent border border-mist text-mist-ink'
            }`}
          >
            %
          </button>
          <button
            type="button"
            onClick={() => { setMode('fixed'); setInputValue(''); }}
            className={`px-2.5 py-1 text-xs font-body rounded-r-md transition-colors ${
              mode === 'fixed'
                ? 'bg-sand text-espresso'
                : 'bg-transparent border border-mist text-mist-ink'
            }`}
          >
            Rs.
          </button>
        </div>

        {/* Input */}
        <input
          type="number"
          min="0"
          step="any"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder={mode === 'percent' ? '0' : '0.00'}
          className={`max-w-[100px] px-2 py-1 text-sm font-body text-espresso bg-pearl border rounded-md outline-none transition-colors ${
            needsOverride ? 'border-[#B7791F]' : 'border-mist'
          }`}
        />

        {/* Apply button */}
        <button
          type="button"
          onClick={handleApply}
          disabled={exceedsTotal || parsedInput <= 0}
          className={`px-3 py-1 text-xs font-body rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
            needsOverride
              ? 'text-[#B7791F] border border-[#B7791F] bg-transparent hover:bg-[#B7791F]/10'
              : 'text-pearl bg-espresso hover:bg-espresso/90'
          }`}
        >
          Apply
        </button>
      </div>

      {/* Live preview */}
      {parsedInput > 0 && (
        <p className={`font-body text-xs mt-1 ${exceedsTotal ? 'text-[#9B2226]' : 'text-mist-ink'}`}>
          {exceedsTotal
            ? 'Discount exceeds line total'
            : `New line total: ${formatRupee(Math.max(0, newLineTotal))}`}
        </p>
      )}

      {overrideBlocked && needsOverride && (
        <p className="font-body text-xs mt-1 text-[#B7791F]">
          Discounts above {POS_DISCOUNT_THRESHOLDS.lineItemMaxPercent}% require a Manager or Owner to apply.
        </p>
      )}
    </div>
  );
}
