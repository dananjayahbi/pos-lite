'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Search, UserPlus, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CUSTOMER_SEARCH_MIN_LENGTH } from '@/lib/api/customers';
import { CreateCustomerSchema } from '@/lib/validators/customer.validators';
import { useCustomerSearch } from '@/hooks/useCustomerSearch';

export interface PickedCustomer {
  id: string;
  name: string;
  phone: string;
  phone2?: string | null;
  address?: string | null;
  city?: string | null;
}

interface CustomerPickerProps {
  /** Currently linked customer, or `null` for a walk-in / guest sale. */
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
  label?: string;
  /** Shown under the field when nothing is selected. */
  guestHint?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Customer search for the back-office sales screens.
 *
 * Deliberately stateless with respect to the cart: the POS
 * `CustomerSearchDropdown` is coupled to the terminal's cart/store-credit
 * flow, so the management sheet uses this lean picker instead of duplicating
 * that logic. Selection is controlled — `null` means "guest / no customer",
 * which is what the create/update API persists as `customerId = null`.
 */
export function CustomerPicker({
  value,
  onChange,
  label = 'Customer',
  guestHint = 'No customer linked - the sale is recorded as a guest / walk-in.',
  disabled = false,
  className = '',
}: CustomerPickerProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const { customers: options, isFetching } = useCustomerSearch({ search: debouncedSearch });

  const looksLikePhone = (value: string) => /^[+0-9][0-9+\-\s()]*$/.test(value.trim());

  function openAddCustomer(prefill = '') {
    const typed = prefill.trim();
    setNewName(typed && !looksLikePhone(typed) ? typed : '');
    setNewPhone(typed && looksLikePhone(typed) ? typed : '');
    setNewEmail('');
    setCreateError('');
    setShowDropdown(false);
    setAddOpen(true);
  }

  async function handleCreateCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError('');

    const parsed = CreateCustomerSchema.safeParse({
      name: newName,
      phone: newPhone,
      email: newEmail,
    });
    if (!parsed.success) {
      setCreateError(parsed.error.issues[0]?.message ?? 'Check the customer details.');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/store/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: parsed.data.name,
          phone: parsed.data.phone,
          ...(parsed.data.email ? { email: parsed.data.email } : {}),
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: PickedCustomer;
        error?: { message?: string };
      };

      if (!res.ok || !json.success || !json.data) {
        setCreateError(json.error?.message ?? 'Could not add the customer.');
        return;
      }

      onChange({
        id: json.data.id,
        name: json.data.name,
        phone: json.data.phone,
        phone2: json.data.phone2 ?? null,
        address: json.data.address ?? null,
        city: json.data.city ?? null,
      });
      toast.success('Customer added and linked to the sale');
      setAddOpen(false);
      setNewName('');
      setNewPhone('');
      setNewEmail('');
    } catch {
      setCreateError('Network error. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <Label htmlFor="sale-customer-search" className="text-espresso mb-1.5 block text-xs font-semibold">
        {label}
      </Label>

      {value ? (
        <div className="border-mist bg-linen/40 flex flex-wrap items-center justify-between gap-2 gap-2 rounded-lg border px-3 py-2">
          <div className="min-w-0">
            <p className="text-espresso truncate text-sm font-medium">{value.name}</p>
            <p className="text-sand-ink font-mono text-xs">{value.phone}</p>
          </div>
          <button
            type="button"
            onClick={() => onChange(null)}
            disabled={disabled}
            className="text-sand-ink hover:text-terracotta shrink-0 transition-colors disabled:opacity-50"
            aria-label="Clear customer (record as guest)"
            title="Clear customer - record as guest"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <>
          <div className="relative">
            <Search className="text-sand-ink pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              id="sale-customer-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setShowDropdown(true);
              }}
              onFocus={() => setShowDropdown(true)}
              placeholder="Guest / walk-in - search to link a customer"
              className="pl-9"
              autoComplete="off"
              disabled={disabled}
            />
            {isFetching && (
              <Loader2 className="text-sand-ink absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin" />
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sand-ink flex items-start gap-1 text-xs leading-snug">
              <UserRound className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{guestHint}</span>
            </p>
            <button
              type="button"
              onClick={() => openAddCustomer(search)}
              disabled={disabled}
              className="text-espresso inline-flex shrink-0 items-center gap-1 text-xs font-semibold hover:underline disabled:opacity-50"
            >
              <UserPlus className="h-3 w-3" />
              Add new customer
            </button>
          </div>

          {showDropdown && debouncedSearch.trim().length >= CUSTOMER_SEARCH_MIN_LENGTH && (
            <div className="border-mist absolute top-full left-0 z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border bg-white shadow-lg">
              {options.length === 0 && !isFetching && (
                <p className="text-sand-ink px-3 py-2 text-xs">No customers found</p>
              )}
              {options.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => {
                    onChange({
                      id: customer.id,
                      name: customer.name,
                      phone: customer.phone,
                      phone2: customer.phone2 ?? null,
                      address: customer.address ?? null,
                      city: customer.city ?? null,
                    });
                    setSearch('');
                    setDebouncedSearch('');
                    setShowDropdown(false);
                  }}
                  className="hover:bg-linen flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors"
                >
                  <span className="text-espresso min-w-0 truncate font-medium">
                    {customer.name}
                  </span>
                  <span className="text-sand-ink shrink-0 font-mono text-xs">{customer.phone}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => openAddCustomer(debouncedSearch)}
                className="border-mist text-espresso hover:bg-linen flex w-full items-center gap-2 border-t px-3 py-2 text-left text-sm font-medium transition-colors"
              >
                <UserPlus className="h-4 w-4" />
                Add new customer
              </button>
            </div>
          )}
        </>
      )}

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          if (!open) setCreateError('');
          setAddOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleCreateCustomer} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="text-espresso font-display">Add new customer</DialogTitle>
              <DialogDescription className="text-mist-ink font-body">
                Create the customer and link them to this sale. Name and phone are required.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div>
                <Label
                  htmlFor="new-customer-name"
                  className="text-espresso mb-1.5 block text-xs font-semibold"
                >
                  Name
                </Label>
                <Input
                  id="new-customer-name"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  maxLength={100}
                  autoComplete="name"
                  disabled={creating}
                  autoFocus
                />
              </div>

              <div>
                <Label
                  htmlFor="new-customer-phone"
                  className="text-espresso mb-1.5 block text-xs font-semibold"
                >
                  Phone
                </Label>
                <Input
                  id="new-customer-phone"
                  value={newPhone}
                  onChange={(event) => setNewPhone(event.target.value)}
                  placeholder="0771234567"
                  inputMode="tel"
                  autoComplete="tel"
                  disabled={creating}
                />
              </div>

              <div>
                <Label
                  htmlFor="new-customer-email"
                  className="text-espresso mb-1.5 block text-xs font-semibold"
                >
                  Email <span className="text-sand-ink font-normal">(optional)</span>
                </Label>
                <Input
                  id="new-customer-email"
                  type="email"
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  maxLength={100}
                  autoComplete="email"
                  disabled={creating}
                />
              </div>

              {createError && (
                <p role="alert" className="text-sm text-red-600">
                  {createError}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creating}
                className="bg-espresso text-pearl hover:bg-espresso/90"
              >
                {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Add and link customer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
