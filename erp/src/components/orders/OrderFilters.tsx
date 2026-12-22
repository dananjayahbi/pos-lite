'use client';

import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DELIVERY_STATUSES } from '@/lib/validators/delivery.validators';
import type { DispatchStatusSelection } from './dispatchQueue';

interface OrderFiltersProps {
  search: string;
  /** `null` means "All statuses" in the All Deliveries dropdown. */
  selection: DispatchStatusSelection;
  /** Per-status workload counts for the current search. */
  counts?: Record<string, number> | undefined;
  onSearchChange: (value: string) => void;
  onSelectionChange: (value: DispatchStatusSelection) => void;
  /** The Dispatch Queue tab only searches; it has no status dropdown. */
  showStatusFilter?: boolean;
}

function withCount(label: string, count: number | undefined): string {
  return count === undefined ? label : `${label} (${count})`;
}

export function OrderFilters({
  search,
  selection,
  counts,
  onSearchChange,
  onSelectionChange,
  showStatusFilter = true,
}: OrderFiltersProps) {
  const selectValue =
    selection && selection !== 'queue' ? selection : '__all';

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Input
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search orders, customers, phone, waybills..."
        className="w-full sm:w-72"
      />
      {showStatusFilter && (
        <>
          <Select
            value={selectValue}
            onValueChange={(v) => {
              if (v === '__all') onSelectionChange(null);
              else onSelectionChange(v as Exclude<DispatchStatusSelection, 'queue' | null>);
            }}
          >
            <SelectTrigger className="w-full sm:w-56" aria-label="Filter by status">
              <SelectValue placeholder="All statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">All statuses</SelectItem>
              {DELIVERY_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {withCount(s.replace(/_/g, ' ').toLowerCase(), counts?.[s])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {counts && counts.DELIVERED !== undefined && (
            <span className="font-body text-xs text-espresso/60">
              {counts.DELIVERED} delivered · {counts.CANCELED ?? 0} canceled
            </span>
          )}
        </>
      )}
    </div>
  );
}
